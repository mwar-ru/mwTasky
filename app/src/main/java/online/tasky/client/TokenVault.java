package online.tasky.client;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** A cached encrypted document. Every mutation copies current data and commits one fresh GCM envelope. */
final class TokenVault {
    private static final String LEGACY_ALIAS = "tasky_token_v1", ALIAS = "tasky_profiles_v2";
    private static final byte[] AAD = "mwTaskyAndroid/profiles/v2".getBytes(StandardCharsets.UTF_8);
    private final SharedPreferences prefs;
    private JSONObject document;
    private String legacyToken;
    private boolean legacyRead;

    static final class VaultException extends Exception {
        VaultException(String message) { super(message); }
        VaultException(String message, Exception cause) { super(message, cause); }
    }
    static final class Activation {
        final String id;
        final boolean migratedHistory;
        Activation(String id, boolean migratedHistory) { this.id = id; this.migratedHistory = migratedHistory; }
    }
    static final class Photo {
        final long userId;
        final long revision;
        final String source;
        Photo(long userId, String source, long revision) { this.userId = userId; this.source = source; this.revision = revision; }
    }

    private static TokenVault shared;
    static synchronized TokenVault shared(Context context) {
        if (shared == null) shared = new TokenVault(context.getApplicationContext());
        return shared;
    }
    TokenVault(Context context) { prefs = context.getSharedPreferences("vault", Context.MODE_PRIVATE); }
    private KeyStore store() throws Exception { KeyStore ks = KeyStore.getInstance("AndroidKeyStore"); ks.load(null); return ks; }
    private SecretKey key(String alias, boolean create) throws Exception {
        KeyStore ks = store();
        if (ks.containsAlias(alias)) return (SecretKey) ks.getKey(alias, null);
        if (!create) throw new IllegalStateException("Missing encryption key");
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }
    private JSONObject load() throws Exception {
        if (document != null) return document;
        String value = prefs.getString("profiles_value", null);
        if (value == null) {
            document = new JSONObject().put("version", 2).put("profiles", new JSONArray())
                .put("active", JSONObject.NULL).put("legacyActive", prefs.contains("value"));
            return document;
        }
        try {
            if (value.length() > 6 * 1024 * 1024) throw new JSONException("Vault limit");
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key(ALIAS, false),
                new GCMParameterSpec(128, Base64.decode(prefs.getString("profiles_iv", ""), Base64.NO_WRAP)));
            cipher.updateAAD(AAD);
            byte[] plain = cipher.doFinal(Base64.decode(value, Base64.NO_WRAP));
            if (plain.length > ProfilePolicy.MAX_VAULT_BYTES) throw new JSONException("Vault limit");
            JSONObject loaded = new JSONObject(new String(plain, StandardCharsets.UTF_8));
            JSONArray entries = loaded.getJSONArray("profiles");
            if (loaded.getInt("version") != 2 || entries.length() > ProfilePolicy.MAX_PROFILES) throw new JSONException("Vault schema");
            List<String> seen = new ArrayList<>();
            for (int i = 0; i < entries.length(); i++) {
                JSONObject entry = entries.getJSONObject(i);
                String id = entry.getString("id");
                if (!ProfilePolicy.profileId(id) || seen.contains(id) || !ProfilePolicy.token(entry.getString("token")) ||
                    NativeDataPolicy.positiveId(entry.opt("accountId")) == 0 || NativeDataPolicy.positiveId(entry.opt("userId")) == 0) throw new JSONException("Vault profile");
                seen.add(id);
            }
            String active = nullableString(loaded, "active");
            if (active != null && !seen.contains(active)) throw new JSONException("Vault active profile");
            document = loaded;
            return document;
        } catch (Exception error) {
            // Never replace an unreadable vault with an empty one.
            throw new VaultException("Не удалось открыть хранилище подключений. Сохранённые данные не удалены.", error);
        }
    }
    private String legacy() throws Exception {
        if (legacyRead) return legacyToken;
        String value = prefs.getString("value", null);
        if (value == null) { legacyRead = true; legacyToken = ""; return ""; }
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key(LEGACY_ALIAS, false),
                new GCMParameterSpec(128, Base64.decode(prefs.getString("iv", ""), Base64.NO_WRAP)));
            String result = new String(cipher.doFinal(Base64.decode(value, Base64.NO_WRAP)), StandardCharsets.UTF_8);
            if (!ProfilePolicy.token(result)) throw new IllegalArgumentException();
            legacyToken = result; legacyRead = true;
            return result;
        } catch (Exception error) {
            throw new VaultException("Не удалось открыть прежний ключ. Сохранённые данные не удалены.", error);
        }
    }
    private void commit(JSONObject next, boolean removeLegacy) throws Exception {
        byte[] plain = next.toString().getBytes(StandardCharsets.UTF_8);
        if (plain.length > ProfilePolicy.MAX_VAULT_BYTES) throw new VaultException("Хранилище подключений заполнено. Удалите ненужные черновики или подключение.");
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key(ALIAS, true));
            cipher.updateAAD(AAD);
            SharedPreferences.Editor editor = prefs.edit()
                .putString("profiles_iv", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP))
                .putString("profiles_value", Base64.encodeToString(cipher.doFinal(plain), Base64.NO_WRAP));
            if (removeLegacy) editor.remove("iv").remove("value");
            if (!editor.commit()) throw new IllegalStateException("Commit failed");
            document = next;
            if (removeLegacy) {
                legacyToken = ""; legacyRead = true;
                try { store().deleteEntry(LEGACY_ALIAS); } catch (Exception ignored) { }
            }
        } catch (Exception error) { throw new VaultException("Не удалось сохранить подключения. Повторите попытку.", error); }
    }
    private JSONObject copy() throws Exception { return new JSONObject(load().toString()); }
    private static String nullableString(JSONObject object, String key) { return object.isNull(key) ? null : object.optString(key, null); }
    private static JSONObject find(JSONObject data, String id) throws JSONException {
        if (!ProfilePolicy.profileId(id)) return null;
        JSONArray list = data.getJSONArray("profiles");
        for (int i = 0; i < list.length(); i++) if (id.equals(list.getJSONObject(i).getString("id"))) return list.getJSONObject(i);
        return null;
    }
    private static JSONObject required(JSONObject data, String id) throws Exception {
        JSONObject profile = find(data, id);
        if (profile == null) throw new VaultException("Подключение больше не сохранено на устройстве.");
        return profile;
    }
    synchronized String activeId() throws Exception { return nullableString(load(), "active"); }
    synchronized String get() throws Exception {
        String active = activeId();
        return active == null ? load().optBoolean("legacyActive") ? legacy() : "" : required(load(), active).getString("token");
    }
    synchronized String tokenFor(String id) throws Exception { return required(load(), id).getString("token"); }
    synchronized String legacyTokenForRetry() throws Exception {
        if (!prefs.contains("value")) throw new VaultException("Прежний ключ больше не сохранён на устройстве.");
        return legacy();
    }
    synchronized long userId(String id) throws Exception { return required(load(), id).getLong("userId"); }
    synchronized String accountDomain(String id) throws Exception { return required(load(),id).optString("accountDomain",""); }
    synchronized boolean timerWriteAllowed(String id) throws Exception {
        JSONArray scopes=required(load(),id).optJSONArray("scopes");if(scopes==null)return false;
        for(int i=0;i<scopes.length();i++)if("tasks:write".equals(scopes.optString(i)))return true;return false;
    }
    synchronized boolean has() throws Exception {
        return activeId() != null || load().optBoolean("legacyActive") && prefs.contains("value");
    }
    synchronized boolean identityMatches(String id, JSONObject me) throws Exception {
        JSONObject profile = required(load(), id);
        return ProfilePolicy.sameIdentity(profile.getLong("accountId"), profile.getLong("userId"),
            NativeDataPolicy.positiveId(me.getJSONObject("account").opt("id")),
            NativeDataPolicy.positiveId(me.getJSONObject("user").opt("id")));
    }

    synchronized String noticeUrl(String value) throws Exception {
        if(value==null)return load().optString("noticeUrl","");
        JSONObject next=copy();
        if(value.isEmpty())next.remove("noticeUrl");else next.put("noticeUrl",value);
        commit(next,false);
        return value;
    }
    synchronized boolean matchesNotice(String id,JSONObject report,String body) throws Exception {
        JSONArray list=load().getJSONArray("profiles");
        boolean matched=false;
        for(int i=0;i<list.length();i++){
            JSONObject item=list.getJSONObject(i);
            String profile=item.getString("id"),secret=item.getString("token");
            if(secret!=null&&!secret.isEmpty()&&body.contains(secret))return false;
            if(id.equals(profile)&&item.getLong("accountId")==report.getLong("workspace_id")
                &&item.getLong("userId")==report.getLong("user_id"))matched=true;
        }
        return matched;
    }
    synchronized JSONObject snapshot() throws Exception {
        List<JSONObject> ordered = new ArrayList<>();
        JSONArray list = load().getJSONArray("profiles");
        for (int i = 0; i < list.length(); i++) ordered.add(list.getJSONObject(i));
        ordered.sort(Comparator.comparingLong((JSONObject profile) -> profile.optLong("lastUsedAt")).reversed());
        JSONArray summaries = new JSONArray();
        for (JSONObject profile : ordered) {
            JSONObject summary = new JSONObject();
            for (String key : new String[]{"id", "accountId", "accountName", "accountDomain", "userId", "userName", "keyId", "lastUsedAt"}) summary.put(key, profile.opt(key));
            summary.put("avatarDataUrl", profile.opt("avatarDataUrl") == null ? JSONObject.NULL : profile.opt("avatarDataUrl"));
            summaries.put(summary);
        }
        String active = activeId();
        return new JSONObject().put("hasToken", has()).put("profiles", summaries).put("legacyPending", prefs.contains("value"))
            .put("activeProfileId", active == null ? JSONObject.NULL : active);
    }
    private static void metadata(JSONObject profile, JSONObject me) throws JSONException {
        JSONObject account = me.getJSONObject("account"), user = me.getJSONObject("user"), apikey = me.getJSONObject("apikey");
        long accountId = NativeDataPolicy.positiveId(account.opt("id")), userId = NativeDataPolicy.positiveId(user.opt("id"));
        if (accountId == 0 || userId == 0) throw new JSONException("Invalid me identity");
        if (profile.has("accountId") && (profile.optLong("accountId") != accountId || profile.optLong("userId") != userId)) {
            profile.remove("uiState"); profile.remove("deviceFeed"); profile.remove("timerNotice"); profile.remove("localExtras"); profile.remove("lastTimerTaskId"); profile.remove("photoSource"); profile.remove("avatarDataUrl"); profile.remove("photoRevision");
        }
        profile.put("accountId", accountId).put("userId", userId)
            .put("accountName", ProfilePolicy.label(account.opt("name"), 512, "Рабочее пространство #" + accountId))
            .put("accountDomain", ProfilePolicy.label(account.opt("domain"), 253, ""))
            .put("userName", ProfilePolicy.label(user.opt("name"), 512, "Сотрудник #" + userId))
            .put("keyId", ProfilePolicy.label(apikey.opt("id"), 128, ""));
        profile.put("scopes",apikey.optJSONArray("scopes")==null?new JSONArray():apikey.optJSONArray("scopes"));
        updateUser(profile, user, false);
    }
    synchronized Activation acceptValidated(String token, JSONObject me, String expectedProfile, Long legacyHistory) throws Exception {
        if (!ProfilePolicy.token(token)) throw new IllegalArgumentException();
        JSONObject next = copy(), profile = null;
        JSONArray list = next.getJSONArray("profiles");
        for (int i = 0; i < list.length(); i++) if (ProfilePolicy.sameToken(list.getJSONObject(i).getString("token"), token)) { profile = list.getJSONObject(i); break; }
        if (expectedProfile != null && (profile == null || !expectedProfile.equals(profile.getString("id")))) throw new VaultException("Подключение было изменено. Откройте список заново.");
        boolean legacyMatch = false;
        if (prefs.contains("value")) { try { legacyMatch = ProfilePolicy.sameToken(legacy(), token); } catch (VaultException ignored) { } }
        boolean first = list.length() == 0, created = profile == null;
        if (created) {
            if (list.length() >= ProfilePolicy.MAX_PROFILES) throw new VaultException("Можно сохранить не больше 12 подключений. Удалите ненужное подключение.");
            profile = new JSONObject().put("id", UUID.randomUUID().toString()).put("token", token);
            list.put(profile);
        }
        metadata(profile, me);
        boolean eligible = (first && !next.optBoolean("historyMigrationDone")) || legacyMatch;
        boolean migrated = eligible && legacyHistory != null && !profile.has("lastTimerTaskId");
        if (migrated) profile.put("lastTimerTaskId", legacyHistory);
        if (first || legacyMatch) next.put("historyMigrationDone", true);
        profile.put("lastUsedAt", System.currentTimeMillis());
        String id = profile.getString("id");
        next.put("active", id).put("legacyActive", false);
        commit(next, legacyMatch);
        return new Activation(id, migrated);
    }
    synchronized void refreshMe(String id, JSONObject me) throws Exception {
        JSONObject next = copy(), profile = required(next, id);
        String before = profile.toString(); metadata(profile, me);
        if (!before.equals(profile.toString())) commit(next, false);
    }
    private static boolean updateUser(JSONObject profile, JSONObject user, boolean invalidate) throws JSONException {
        if (NativeDataPolicy.positiveId(user.opt("id")) != profile.optLong("userId")) return false;
        if (user.has("name")) profile.put("userName", ProfilePolicy.label(user.opt("name"), 512, profile.optString("userName")));
        if (!user.has("photo")) return false;
        Object photo = user.opt("photo");
        okhttp3.HttpUrl url = NativeDataPolicy.avatarUrl(photo instanceof String ? (String) photo : null);
        String source = url == null ? null : url.toString();
        boolean changed = invalidate || !java.util.Objects.equals(nullableString(profile, "photoSource"), source);
        profile.put("photoSource", source == null ? JSONObject.NULL : source);
        if (changed) profile.put("avatarDataUrl", JSONObject.NULL).put("photoRevision", profile.optLong("photoRevision") + 1);
        return source != null && (changed || profile.isNull("avatarDataUrl"));
    }
    synchronized Photo observeUser(String profileId, JSONObject user, boolean invalidate) throws Exception {
        JSONObject next = copy(), profile = required(next, profileId);
        String before = profile.toString();
        boolean fetch = updateUser(profile, user, invalidate);
        if (!before.equals(profile.toString())) commit(next, false);
        return fetch ? new Photo(profile.getLong("userId"), nullableString(profile, "photoSource"), profile.optLong("photoRevision")) : null;
    }
    synchronized void thumbnail(String id, long userId, String expectedSource, long expectedRevision, String png) throws Exception {
        if (!ProfilePolicy.thumbnail(png)) throw new IllegalArgumentException();
        if (png == null) return; // A failed fetch keeps initials and never breaks a login.
        JSONObject next = copy(), profile = required(next, id);
        if (profile.optLong("userId") != userId || profile.optLong("photoRevision") != expectedRevision ||
            !java.util.Objects.equals(expectedSource, nullableString(profile, "photoSource"))) return;
        if (png.equals(nullableString(profile, "avatarDataUrl"))) return;
        profile.put("avatarDataUrl", png); commit(next, false);
    }
    synchronized Photo photo(String id) throws Exception {
        JSONObject profile = required(load(), id);
        String source = nullableString(profile, "photoSource");
        return source == null ? null : new Photo(profile.getLong("userId"), source, profile.optLong("photoRevision"));
    }
    synchronized void deactivate() throws Exception {
        JSONObject next = copy();
        next.put("active", JSONObject.NULL).put("legacyActive", false);
        commit(next, false);
    }
    synchronized boolean remove(String id) throws Exception {
        JSONObject next = copy(); required(next, id);
        boolean active = id.equals(nullableString(next, "active"));
        JSONArray previous = next.getJSONArray("profiles"), retained = new JSONArray();
        for (int i = 0; i < previous.length(); i++) if (!id.equals(previous.getJSONObject(i).getString("id"))) retained.put(previous.getJSONObject(i));
        next.put("profiles", retained);
        if (active) next.put("active", JSONObject.NULL).put("legacyActive", false);
        commit(next, false); return active;
    }
    synchronized boolean removeLegacy() throws Exception {
        JSONObject next = copy();
        boolean active = nullableString(next, "active") == null && next.optBoolean("legacyActive") && prefs.contains("value");
        next.put("legacyActive", false);
        commit(next, true);
        return active;
    }
    synchronized String aiSecret(String id,String endpoint,String value)throws Exception {
        JSONObject next=copy(),profile=required(next,id),secrets=profile.optJSONObject("aiSecrets");
        if(secrets==null)secrets=new JSONObject();
        if(value!=null){if(value.isEmpty())secrets.remove(endpoint);else secrets.put(endpoint,value);profile.put("aiSecrets",secrets);commit(next,false);}
        return secrets.optString(endpoint,"");
    }
    synchronized JSONObject uiState(String id) throws Exception {
        JSONObject value = required(load(), id).optJSONObject("uiState");
        return value == null ? new JSONObject() : new JSONObject(value.toString());
    }
    synchronized void uiState(String id, JSONObject state) throws Exception {
        if (state.toString().getBytes(StandardCharsets.UTF_8).length > ProfilePolicy.MAX_STATE_BYTES) throw new IllegalArgumentException();
        @SuppressWarnings("unchecked") Map<String, Object> input = (Map<String, Object>) plainValue(state);
        JSONObject clean = new JSONObject(UiStatePolicy.sanitize(input));
        if (clean.toString().getBytes(StandardCharsets.UTF_8).length > ProfilePolicy.MAX_STATE_BYTES) throw new IllegalArgumentException();
        JSONObject next = copy(), profile = required(next, id);
        JSONObject old = profile.optJSONObject("uiState");
        if (old != null && old.toString().equals(clean.toString())) return;
        profile.put("uiState", clean); commit(next, false);
    }
    private static Object plainValue(Object value) throws JSONException {
        if (value == JSONObject.NULL) return null;
        if (value instanceof JSONObject) {
            JSONObject object = (JSONObject) value;
            Map<String, Object> out = new LinkedHashMap<>();
            Iterator<String> keys = object.keys();
            while (keys.hasNext()) { String key = keys.next(); out.put(key, plainValue(object.get(key))); }
            return out;
        }
        if (value instanceof JSONArray) {
            JSONArray array = (JSONArray) value; List<Object> out = new ArrayList<>();
            for (int i = 0; i < array.length(); i++) out.add(plainValue(array.get(i)));
            return out;
        }
        return value;
    }
    synchronized Long timer(String id) throws Exception {
        long value = NativeDataPolicy.positiveId(required(load(), id).opt("lastTimerTaskId"));
        return value == 0 ? null : value;
    }
    synchronized void timer(String id, Long taskId) throws Exception {
        if (taskId != null && taskId <= 0) throw new IllegalArgumentException();
        JSONObject next = copy(), profile = required(next, id);
        if (java.util.Objects.equals(timer(id), taskId)) return;
        profile.put("lastTimerTaskId", taskId == null ? JSONObject.NULL : taskId); commit(next, false);
    }
    synchronized JSONObject extra(String id,String key) throws Exception {
        if(!Arrays.asList("deviceFeed","localExtras","timerNotice").contains(key))throw new IllegalArgumentException();
        JSONObject value=required(load(),id).optJSONObject(key);
        return value==null?new JSONObject():new JSONObject(value.toString());
    }
    synchronized void extra(String id,String key,JSONObject value) throws Exception {
        if(!Arrays.asList("deviceFeed","localExtras","timerNotice").contains(key)||value.toString().getBytes(StandardCharsets.UTF_8).length>192*1024)throw new IllegalArgumentException();
        JSONObject next=copy(),profile=required(next,id);JSONObject old=profile.optJSONObject(key);
        if(old!=null&&old.toString().equals(value.toString()))return;
        profile.put(key,value);commit(next,false);
    }

}
