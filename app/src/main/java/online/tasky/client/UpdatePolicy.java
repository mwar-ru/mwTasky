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
        return ("https://github.com/mwar-ru/mwTasky/releases/download/"+tag+"/"+asset).equals(url) && ("mwTasky.apk".equals(asset) || "update.json".equals(asset));
    }
    static boolean validMetadata(int schema, String appId, String expectedId, long code, String tag, String version, String apk, long size, String hash, String cert, String currentCert) {
        return schema == 1 && expectedId.equals(appId) && code > 0 && validVersion(tag,version) && apkName(apk) && size > 0 && size <= MAX_APK && digest(hash) && sameDigest(cert,currentCert);
    }
    static boolean validRange(long offset,long size,String header) {
        return offset>0 && offset<size && ("bytes "+offset+"-"+(size-1)+"/"+size).equals(header);
    }
    /** Time-based progress window, independent of transport and wall clock. */
    static final class TransferMeter {
        private final long total;
        private long last;
        private final java.util.ArrayDeque<long[]> samples=new java.util.ArrayDeque<>();
        TransferMeter(long total,long now){this(total,now,0);}
        TransferMeter(long total,long now,long offset){this.total=total;last=now;samples.add(new long[]{now,offset});}
        Long sample(long bytes,long now){
            if(bytes<total&&now-last<500)return null;
            last=now;
            while(samples.size()>1){java.util.Iterator<long[]> i=samples.iterator();i.next();if(i.next()[0]>now-5000)break;samples.removeFirst();}
            long[] first=samples.getFirst();long elapsed=now-first[0];
            long speed=elapsed>=500?Math.max(0,Math.round((bytes-first[1])*1000.0/elapsed)):0;
            samples.add(new long[]{now,bytes});return speed;
        }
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
