package online.tasky.client;

import java.util.Locale;
import java.util.Set;
import java.util.HashSet;
import java.util.Arrays;

/** Pure release policy, independently covered by the CI unit suite. */
final class UpdatePolicy {
    static final long MAX_APK = 200L * 1024 * 1024;
    static final Set<String> HOSTS = new HashSet<>(Arrays.asList("api.github.com", "github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com", "github-releases.githubusercontent.com"));
    static boolean trustedUrl(String scheme, String host, int port, String username, String password) {
        return "https".equals(scheme) && host != null && HOSTS.contains(host.toLowerCase(Locale.ROOT)) && port == 443 && username.isEmpty() && password.isEmpty();
    }
    static boolean digest(String s) { return s != null && s.matches("[a-fA-F0-9]{64}"); }
    static boolean sameDigest(String a, String b) { return digest(a) && digest(b) && a.equalsIgnoreCase(b); }
    static boolean validVersion(String tag, String version) { return version != null && version.matches("[0-9]+\\.[0-9]+\\.[0-9]+") && ("v"+version).equals(tag); }
    static boolean apkName(String apk) { return "mwTaskyAndroid.apk".equals(apk) || "mwTasky.apk".equals(apk); }
    static boolean releaseAssetUrl(String url, String tag, String asset, String configuredRepo) {
        if (tag == null || !tag.matches("v[0-9]+\\.[0-9]+\\.[0-9]+") || !(apkName(asset) || "update.json".equals(asset))) return false;
        for (String repo : new String[]{"mwar-ru/mwTasky", "mwar-ru/mwTaskyAndroid", configuredRepo}) {
            if (("https://github.com/"+repo+"/releases/download/"+tag+"/"+asset).equals(url)) return true;
        }
        return false;
    }
    static boolean validMetadata(int schema, String appId, String expectedId, long code, String tag, String version, String apk, long size, String hash, String cert, String currentCert) {
        return schema == 1 && expectedId.equals(appId) && code > 0 && validVersion(tag,version) && apkName(apk) && size > 0 && size <= MAX_APK && digest(hash) && sameDigest(cert,currentCert);
    }
    /** Treat GitHub release notes as plain text, never executable HTML. */
    static String releaseNotes(String notes) {
        if (notes == null || notes.trim().isEmpty()) return "В описании релиза нет списка изменений.";
        return notes.replace("\r\n", "\n").replace('\r', '\n').trim();
    }
    static String noUpdateMessage(String installed, String latest, String notes) {
        return "Установлена версия: " + installed + "\nПоследний стабильный релиз: " + latest
            + "\n\nЧто нового\n\n" + releaseNotes(notes);
    }
    static final long DAILY_CHECK_INTERVAL = 24L * 60 * 60 * 1000;
    /** One first-foreground decision per process; all callers are on the UI thread. */
    static final class CheckSchedule {
        private boolean coldStartPending = true;
        boolean shouldCheck(boolean enabled, boolean ready, long now, long lastAttempt) {
            boolean coldStart = coldStartPending;
            handled();
            return enabled && !ready && (coldStart || now < lastAttempt || now - lastAttempt >= DAILY_CHECK_INTERVAL);
        }
        void handled() { coldStartPending = false; }
    }
    // A cold start retries only packages whose installer has not yet been opened.
    static boolean installOnDownload(boolean manual, boolean autoInstall) { return manual || autoInstall; }
    static boolean installOnStartup(boolean firstLaunch, boolean installerStarted) { return firstLaunch && !installerStarted; }
    static boolean newer(long installed, long candidate) { return candidate > installed; }
    static boolean validArchive(String expectedId, String actualId, long expectedCode, long actualCode, long installed, String installedCert, String archiveCert) {
        return expectedId.equals(actualId) && expectedCode == actualCode && newer(installed,actualCode) && sameDigest(installedCert,archiveCert);
    }
    static String hex(byte[] b) { StringBuilder out=new StringBuilder();for(byte x:b)out.append(String.format(Locale.ROOT,"%02x",x&255));return out.toString(); }
}
