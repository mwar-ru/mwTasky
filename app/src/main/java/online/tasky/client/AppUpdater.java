package online.tasky.client;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.widget.Toast;
import androidx.core.content.FileProvider;
import okhttp3.*;
import org.json.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.concurrent.*;

/** Public GitHub Releases only. Never receives, reads or transmits a Tasky key. */
final class AppUpdater {
    private static final Object DOWNLOAD_LOCK=new Object();
    private static final String APK="mwTaskyAndroid.apk", META="update.json", REPO=BuildConfig.UPDATE_REPOSITORY;
    private static final String CHANNEL="app_updates";
    private static final int NOTICE=9412;
    // Process-wide: Activity recreation and returning from the background are not cold starts.
    private static final UpdatePolicy.CheckSchedule CHECK_SCHEDULE=new UpdatePolicy.CheckSchedule();
    private final Activity activity;
    private final SharedPreferences prefs;
    private final ExecutorService worker=Executors.newSingleThreadExecutor();
    private final OkHttpClient github=new OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
        .connectTimeout(12,TimeUnit.SECONDS).readTimeout(40,TimeUnit.SECONDS).callTimeout(5,TimeUnit.MINUTES).build();
    private final File folder;
    private volatile boolean closed=false;
    private boolean resumed, busy;
    private File pendingInstall;
    private String phase="idle", statusVersion="", statusError="";
    private int percent=0;
    private long receivedBytes,totalBytes,bytesPerSecond,lastDataAt;
    private Candidate ready,available;
    private boolean restored, installWhenVisible;
    private AlertDialog prompt;

    AppUpdater(Activity activity){
        this.activity=activity;
        prefs=activity.getSharedPreferences("release_updates",Activity.MODE_PRIVATE);
        folder=new File(activity.getFilesDir(),"updates");
        long opened=prefs.getLong("openedVersionCode",0);
        if(opened>0&&opened<BuildConfig.VERSION_CODE)
            prefs.edit().putLong("pendingHistoryVersion",BuildConfig.VERSION_CODE)
                .putString("historyFrom",prefs.getString("historyFrom",prefs.getString("openedVersionName",legacyName(opened)))).apply();
        discardInstalledUpdate(activity);
    }
    // A replaced APK is no longer an available update. Preserve any newer record.
    static void discardInstalledUpdate(android.content.Context context){
        SharedPreferences state=context.getSharedPreferences("release_updates",android.content.Context.MODE_PRIVATE);
        String record=state.getString("ready",null);
        if(record==null)return;
        try{
            long code=new JSONObject(record).getJSONObject("meta").getLong("versionCode");
            if(code<=0||code>BuildConfig.VERSION_CODE)return;
            if(!state.edit().remove("ready").remove("installerStarted").commit())return;
            File dir=new File(context.getFilesDir(),"updates");
            new File(dir,APK).delete();new File(dir,"pending.part").delete();
            new File(new File(context.getCacheDir(),"updates"),APK).delete();
            context.getSystemService(NotificationManager.class).cancel(NOTICE);
        }catch(Exception ignored){ /* The existing verified restore path handles malformed records. */ }
    }
    // Versions before 0.8.22 persisted only the Android version code.
    private static String legacyName(long code){
        switch((int)code){
            case 5: return "0.4.1";
            case 6: return "0.4.2";
            case 7: return "0.4.3";
            case 8: return "0.5.0";
            case 9: return "0.5.1";
            case 10: return "0.5.2";
            case 11: return "0.5.3";
            case 12: return "0.6.0";
            case 13: return "0.6.1";
            case 14: return "0.6.2";
            case 15: return "0.6.3";
            case 16: return "0.6.4";
            case 17: return "0.6.5";
            case 18: return "0.6.6";
            case 19: return "0.6.7";
            case 20: return "0.6.8";
            case 21: return "0.6.9";
            case 22: return "0.6.10";
            case 23: return "0.6.11";
            case 24: return "0.6.12";
            case 25: return "0.6.13";
            case 26: return "0.6.14";
            case 27: return "0.6.15";
            case 28: return "0.6.16";
            case 29: return "0.6.17";
            case 30: return "0.6.18";
            case 31: return "0.6.19";
            case 32: return "0.6.20";
            case 33: return "0.6.21";
            case 34: return "0.6.22";
            case 35: return "0.6.23";
            case 36: return "0.6.24";
            case 37: return "0.6.25";
            case 38: return "0.7.0";
            case 39: return "0.7.1";
            case 40: return "0.7.2";
            case 41: return "0.7.3";
            case 42: return "0.7.4";
            case 43: return "0.7.5";
            case 44: return "0.7.6";
            case 46: return "0.8.0";
            case 47: return "0.8.1";
            case 48: return "0.8.2";
            case 49: return "0.8.3";
            case 50: return "0.8.4";
            case 51: return "0.8.5";
            case 52: return "0.8.6";
            case 53: return "0.8.7";
            case 54: return "0.8.8";
            case 55: return "0.8.9";
            case 56: return "0.8.10";
            case 57: return "0.8.11";
            case 58: return "0.8.12";
            case 59: return "0.8.13";
            case 60: return "0.8.14";
            case 61: return "0.8.15";
            case 62: return "0.8.16";
            case 63: return "0.8.17";
            case 64: return "0.8.18";
            case 65: return "0.8.19";
            case 66: return "0.8.20";
            case 67: return "0.8.21";
            default: return "";
        }
    }
    String historyFrom(){return prefs.getString("historyFrom","");}
    boolean openHistoryAfterUpdate(){return prefs.getLong("pendingHistoryVersion",0)==BuildConfig.VERSION_CODE;}
    void markHistorySeen(){prefs.edit().remove("pendingHistoryVersion").remove("historyFrom").apply();}
    JSONObject status(){JSONObject result=new JSONObject();try{result.put("phase",phase).put("version",statusVersion).put("percent",percent).put("error",statusError);if(available!=null&&("available".equals(phase)||"error".equals(phase)))result.put("resumable",receivedBytes>0).put("retryDownload",true);if("downloading".equals(phase))result.put("receivedBytes",receivedBytes).put("totalBytes",totalBytes).put("bytesPerSecond",bytesPerSecond).put("lastDataAt",lastDataAt);}catch(JSONException ignored){}return result;}
    private void state(String value,String version,int progress,String error){phase=value;statusVersion=version==null?"":version;percent=progress;statusError=error==null?"":error;}
    JSONObject settings(){JSONObject result=new JSONObject();try{result.put("autoCheckUpdates",prefs.getBoolean("autoCheckUpdates",true)).put("autoDownloadUpdates",prefs.getBoolean("autoDownloadUpdates",false)).put("autoInstallUpdates",prefs.getBoolean("autoInstallUpdates",false));}catch(JSONException ignored){}return result;}
    JSONObject configure(JSONObject values){boolean check=values.optBoolean("autoCheckUpdates",prefs.getBoolean("autoCheckUpdates",true));boolean download=check&&values.optBoolean("autoDownloadUpdates",prefs.getBoolean("autoDownloadUpdates",false));boolean install=download&&values.optBoolean("autoInstallUpdates",prefs.getBoolean("autoInstallUpdates",false));prefs.edit().putBoolean("autoCheckUpdates",check).putBoolean("autoDownloadUpdates",download).putBoolean("autoInstallUpdates",install).apply();return settings();}
    private boolean autoDownload(){return prefs.getBoolean("autoDownloadUpdates",false);}
    private boolean autoInstall(){return autoDownload()&&prefs.getBoolean("autoInstallUpdates",false);}
    private String recordKey(Candidate c){return c.tag+":"+c.sha;}
    private boolean installerStarted(Candidate c){return recordKey(c).equals(prefs.getString("installerStarted", ""));}
    private void cancelNotice(){try{activity.getSystemService(NotificationManager.class).cancel(NOTICE);}catch(Exception ignored){}}
    private void notifyUpdate(Candidate c,boolean downloaded){
        if(downloaded)message("Обновление скачано. Откройте «Настройки обновлений» и нажмите «Установить обновление».");
        else message("Доступно обновление "+c.version+". Откройте «Настройки обновлений» для скачивания.");
        try{
            NotificationManager manager=activity.getSystemService(NotificationManager.class);
            manager.createNotificationChannel(new NotificationChannel(CHANNEL,"Обновления приложения",NotificationManager.IMPORTANCE_DEFAULT));
            if(Build.VERSION.SDK_INT>=33&&activity.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)return;
            if(!manager.areNotificationsEnabled())return;
            Intent launch=new Intent(activity,MainActivity.class).setAction(Intent.ACTION_MAIN).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP);
            PendingIntent tap=PendingIntent.getActivity(activity,NOTICE,launch,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
            String body=downloaded?"Скачано. Откройте «Настройки обновлений», чтобы установить.":"Доступна новая версия. Откройте приложение, чтобы скачать.";
            manager.notify(NOTICE,new Notification.Builder(activity,CHANNEL).setSmallIcon(R.drawable.ic_notification).setContentTitle("mwTasky "+c.version).setContentText(body).setStyle(new Notification.BigTextStyle().bigText(body)).setContentIntent(tap).setAutoCancel(true).build());
        }catch(Exception ignored){}
    }
    private void installOrDefer(){if(visible()){installWhenVisible=false;installReady();}else installWhenVisible=true;}
    private void idle(){if(ready!=null)state("ready",ready.version,100,null);else state("idle",null,0,null);}
    void onPause(){resumed=false;}
    void onResume(){
        resumed=true;
        if(pendingInstall!=null){
            pendingInstall=null;
            if(activity.getPackageManager().canRequestPackageInstalls()){prompt=null;installReady();}
            else {message("Установка не разрешена. Готовый файл сохранён.");}
            return;
        }
        if(!restored){restored=true;String record=prefs.getString("ready",null);if(record!=null){restore(record,true);return;}cancelNotice();}
        if(installWhenVisible&&!busy){installWhenVisible=false;installReady();return;}
        if("installing".equals(phase))idle();
        automaticCheck();
    }
    private void automaticCheck(){
        if(!visible()||busy||(prompt!=null&&prompt.isShowing()))return;
        long now=System.currentTimeMillis(), last=prefs.getLong("lastAttempt",0L);
        if(CHECK_SCHEDULE.shouldCheck(prefs.getBoolean("autoCheckUpdates",true),ready!=null,now,last))check(false);
    }
    void close(){closed=true;github.dispatcher().cancelAll();worker.shutdownNow();if(prompt!=null)prompt.dismiss();}
    private boolean visible(){return !closed&&resumed&&!activity.isFinishing()&&!activity.isDestroyed();}
    private void message(String text){if(visible())Toast.makeText(activity,text,Toast.LENGTH_LONG).show();}
    private void ui(Runnable r){activity.runOnUiThread(()->{if(!closed)r.run();});}
    private void alert(String title,String body){if(visible())prompt=new AlertDialog.Builder(activity).setTitle(title).setMessage(body).setPositiveButton("OK",null).show();}
    private JSONObject latestRelease() throws Exception {
        try {
            JSONObject data=json("https://github.com/"+REPO+"/releases/latest/download/release.json",1024*1024,"application/octet-stream");
            JSONObject meta=data.getJSONObject("android");
            String tag=data.getString("tag_name");
            if(tag.equals(meta.getString("tag")) && UpdatePolicy.releaseAssetUrl(asset(data,meta.getString("apk")).getString("browser_download_url"),tag,meta.getString("apk"),REPO))return data;
        }catch(Exception unavailable){
            if(closed)throw unavailable;
        }
        return json("https://api.github.com/repos/"+REPO+"/releases/latest",1024*1024,"application/vnd.github+json");
    }
    void check(boolean manual){
        if(closed)return;
        if(busy||(prompt!=null&&prompt.isShowing())){if(manual)message("Проверка обновлений уже открыта");return;}
        if(ready!=null){idle();return;}
        CHECK_SCHEDULE.handled(); // A manual network check also satisfies this process launch.
        available=null;busy=true;state("checking",null,0,null);
        prefs.edit().putLong("lastAttempt",System.currentTimeMillis()).apply();
        worker.execute(()->{
            try {
                PackageInfo installed=installedInfo();
                String cert=certificate(installed);
                JSONObject release=latestRelease();
                String tag=release.getString("tag_name");
                if(release.optBoolean("draft")||release.optBoolean("prerelease")||!tag.matches("v[0-9]+\\.[0-9]+\\.[0-9]+"))throw new IOException("Нет стабильного релиза.");
                JSONObject metaAsset=asset(release,META);
                String metaUrl=metaAsset.getString("browser_download_url");
                if(!UpdatePolicy.releaseAssetUrl(metaUrl,tag,META,REPO))throw new IOException("Недопустимый адрес метаданных обновления.");
                JSONObject meta=release.has("android")?release.getJSONObject("android"):json(metaUrl,32768,"application/octet-stream");
                String name=meta.getString("apk");
                if(!UpdatePolicy.apkName(name))throw new IOException("Недопустимое имя APK.");
                JSONObject apkAsset=asset(release,name);String apkUrl=apkAsset.getString("browser_download_url");
                if(!UpdatePolicy.releaseAssetUrl(apkUrl,tag,name,REPO))throw new IOException("Недопустимый адрес APK.");
                Candidate next=new Candidate(tag,apkUrl,meta,release.isNull("body")?"":release.optString("body",""));
                if(!UpdatePolicy.validMetadata(meta.getInt("schemaVersion"),meta.getString("applicationId"),activity.getPackageName(),next.code,tag,next.version,meta.getString("apk"),next.size,next.sha,meta.getString("signingCertificateSha256"),cert)||!tag.equals(meta.getString("tag"))||apkAsset.getLong("size")!=next.size)throw new IOException("Метаданные релиза или сертификат не совпадают.");
                if(!UpdatePolicy.newer(versionCode(installed),next.code)){
                    ui(()->{busy=false;state("current",installed.versionName,0,null);});return;
                }
                long partial=partialSize(next);
                ui(()->{
                    busy=false;available=next;receivedBytes=partial;state("available",next.version,(int)(100*partial/next.size),null);
                    if(!manual){
                        if(autoDownload())download(next,false);
                        else notifyUpdate(next,false);
                    }
                });
            }catch(Exception e){
                String msg=e instanceof IOException&&e.getMessage()!=null?e.getMessage():"Не удалось проверить релиз.";
                ui(()->{busy=false;state("error",null,0,msg);});
            }
        });
    }
    private static JSONObject asset(JSONObject release,String name)throws Exception{
        JSONArray assets=release.getJSONArray("assets");for(int i=0;i<assets.length();i++){JSONObject a=assets.getJSONObject(i);if(name.equals(a.optString("name"))&&"uploaded".equals(a.optString("state")))return a;}throw new IOException("В релизе отсутствует "+name+".");
    }
    private static final class Candidate{
        final long code,size;final String version,sha,url,notes,tag;final JSONObject meta;
        Candidate(String tag,String url,JSONObject meta,String notes)throws JSONException{this.tag=tag;this.url=url;this.meta=meta;code=meta.getLong("versionCode");size=meta.getLong("size");version=meta.getString("versionName");sha=meta.getString("sha256");this.notes=notes;}
    }
    private void validateCandidate(Candidate next,PackageInfo current)throws Exception{
        JSONObject m=next.meta;
        if(!UpdatePolicy.validMetadata(m.getInt("schemaVersion"),m.getString("applicationId"),activity.getPackageName(),next.code,next.tag,next.version,m.getString("apk"),next.size,next.sha,m.getString("signingCertificateSha256"),certificate(current))||!next.tag.equals(m.getString("tag"))||!UpdatePolicy.newer(versionCode(current),next.code))throw new IOException("Метаданные обновления недействительны.");
    }
    private void validateFile(File dest,Candidate next)throws Exception{
        PackageInfo current=installedInfo();validateCandidate(next,current);
        if(!dest.isFile()||dest.length()!=next.size)throw new IOException("Неверный размер APK.");
        MessageDigest hash=MessageDigest.getInstance("SHA-256");long count=0;
        try(InputStream in=new FileInputStream(dest)){byte[] buf=new byte[65536];int n;while((n=in.read(buf))!=-1){count+=n;if(count>next.size)throw new IOException("Неверный размер APK.");hash.update(buf,0,n);}}
        if(count!=next.size||!UpdatePolicy.sameDigest(UpdatePolicy.hex(hash.digest()),next.sha))throw new IOException("SHA-256 или размер APK не совпадает.");
        PackageInfo archive=activity.getPackageManager().getPackageArchiveInfo(dest.getAbsolutePath(),signatureFlags());
        if(archive==null||!next.version.equals(archive.versionName)||!UpdatePolicy.validArchive(activity.getPackageName(),archive.packageName,next.code,versionCode(archive),versionCode(current),certificate(current),certificate(archive)))throw new IOException("APK имеет другую подпись, пакет или версию.");
    }
    private void restore(String record,boolean firstLaunch){
        if(busy||closed)return;busy=true;state("verifying",null,100,null);
        worker.execute(()->{File dest=new File(folder,APK);try{
            JSONObject saved=new JSONObject(record),meta=saved.getJSONObject("meta");String tag=meta.getString("tag");Candidate c=new Candidate(tag,"https://github.com/"+REPO+"/releases/download/"+tag+"/"+meta.getString("apk"),meta,saved.optString("notes"));
            // Migrate the previously verified cache to private persistent storage.
            File legacy=new File(new File(activity.getCacheDir(),"updates"),APK);
            if(!dest.isFile()&&legacy.isFile()){validateFile(legacy,c);if(!folder.isDirectory()&&!folder.mkdirs())throw new IOException("Не удалось создать папку обновлений.");if(!legacy.renameTo(dest))throw new IOException("Не удалось перенести APK.");}
            validateFile(dest,c);
            ui(()->{ready=c;busy=false;idle();CHECK_SCHEDULE.handled();if(UpdatePolicy.installOnStartup(firstLaunch,installerStarted(c)))installOrDefer();});
        }catch(Exception e){dest.delete();prefs.edit().remove("ready").remove("installerStarted").apply();ui(()->{ready=null;busy=false;idle();cancelNotice();automaticCheck();});}});
    }
    private File partialFile(Candidate next){
        return new File(folder,"download-"+next.sha.toLowerCase(java.util.Locale.ROOT)+".part");
    }
    private long partialSize(Candidate next){
        long length=partialFile(next).length();
        return length<=next.size?length:0;
    }
    private void progress(Candidate next,long loaded,long speed){
        final long stamp=System.currentTimeMillis();
        ui(()->{
            receivedBytes=loaded;bytesPerSecond=speed;lastDataAt=stamp;
            state("downloading",next.version,(int)(loaded*100/next.size),null);
        });
    }
    private static class InterruptedTransfer extends IOException {
        InterruptedTransfer(String reason){super(reason);}
    }
    private void transfer(Candidate next,File tmp)throws Exception{
        int failures=0;
        while(!closed){
            long offset=tmp.length();
            if(offset==next.size)return;
            if(offset>next.size){if(!tmp.delete())throw new IOException("Не удалось очистить загрузку.");continue;}
            progress(next,offset,0);
            try(Response r=get(next.url,"application/octet-stream",offset)){
                if(offset>0&&(r.code()==416||r.code()==206&&!UpdatePolicy.validRange(offset,next.size,r.header("Content-Range")))){
                    if(!tmp.delete())throw new IOException("Не удалось сбросить неверный диапазон.");
                    continue;
                }
                if(r.code()!=200&&!(offset>0&&r.code()==206))throw new IOException("Неожиданный ответ GitHub.");
                long start=r.code()==206?offset:0;
                long length=r.body().contentLength();
                if((length>=0&&length!=next.size-start)||!"identity".equalsIgnoreCase(r.header("Content-Encoding","identity")))
                    throw new IOException("Неверный размер ответа GitHub.");
                if(closed)return;
                if(start!=offset)progress(next,0,0);
                try(InputStream in=r.body().byteStream();FileOutputStream out=new FileOutputStream(tmp,start>0)){
                    byte[] buf=new byte[65536];
                    long count=start;
                    UpdatePolicy.TransferMeter meter=new UpdatePolicy.TransferMeter(next.size,android.os.SystemClock.elapsedRealtime(),start);
                    while(!closed&&count<next.size){
                        int n;
                        try{n=in.read(buf);}catch(IOException e){throw new InterruptedTransfer("Загрузка APK прервана.");}
                        if(n<0)throw new InterruptedTransfer("GitHub передал не весь APK.");
                        if(count+n>next.size)throw new IOException("Неверный размер APK.");
                        out.write(buf,0,n);count+=n;
                        Long rate=meter.sample(count,android.os.SystemClock.elapsedRealtime());
                        if(rate!=null)progress(next,count,rate);
                    }
                    out.getFD().sync();
                }
            }catch(InterruptedTransfer e){
                if(closed||failures>=2)throw e;
                Thread.sleep(1500L<<failures++);
            }
        }
    }
    private void download(Candidate next,boolean manual){
        if(busy||closed)return;
        busy=true;totalBytes=next.size;progress(next,partialSize(next),0);
        worker.execute(()->{
            synchronized(DOWNLOAD_LOCK){
                if(closed)return;
                File tmp=partialFile(next),dest=new File(folder,APK);
                try {
                    validateCandidate(next,installedInfo());
                    if(!folder.isDirectory()&&!folder.mkdirs())throw new IOException("Не удалось создать временную папку.");
                    File[] stale=folder.listFiles((dir,name)->name.matches("download-[a-f0-9]{64}[.]part")||name.equals("pending.part"));
                    if(stale!=null)for(File file:stale)if(!file.equals(tmp))file.delete();
                    dest.delete();prefs.edit().remove("ready").remove("installerStarted").apply();
                    transfer(next,tmp);
                    if(closed)return;
                    ui(()->state("verifying",next.version,100,null));
                    if(!tmp.renameTo(dest))throw new IOException("Не удалось сохранить APK.");
                    validateFile(dest,next);
                    JSONObject record=new JSONObject().put("meta",next.meta).put("notes",next.notes==null?"":next.notes.substring(0,Math.min(next.notes.length(),32000)));
                    if(!prefs.edit().putString("ready",record.toString()).remove("installerStarted").commit())throw new IOException("Не удалось сохранить состояние обновления.");
                    ui(()->{ready=next;busy=false;idle();if(UpdatePolicy.installOnDownload(manual,autoInstall())){if(!visible())notifyUpdate(next,true);installOrDefer();}else notifyUpdate(next,true);});
                }catch(Exception e){
                    dest.delete();prefs.edit().remove("ready").apply();
                    long saved=partialSize(next);
                    String msg=e instanceof IOException&&e.getMessage()!=null?e.getMessage():"Не удалось проверить скачанный APK.";
                    ui(()->{ready=null;busy=false;receivedBytes=saved;state("error",next.version,(int)(saved*100/next.size),msg);message(msg);});
                }
            }
        });
    }
    void installReady(){
        if(closed||busy||pendingInstall!=null||"installing".equals(phase)||(prompt!=null&&prompt.isShowing()))return;if(ready==null){if(available!=null)download(available,true);return;}final Candidate candidate=ready;File dest=new File(folder,APK);busy=true;state("verifying",candidate.version,100,null);
        worker.execute(()->{try{validateFile(dest,candidate);ui(()->{busy=false;idle();if(visible())requestInstall(dest);else installWhenVisible=true;});}catch(Exception e){dest.delete();prefs.edit().remove("ready").remove("installerStarted").apply();ui(()->{ready=null;busy=false;cancelNotice();state("error",candidate.version,0,"Файл обновления повреждён или устарел. Скачайте его снова.");message(statusError);});}});
    }
    private void requestInstall(File file){
        if(activity.getPackageManager().canRequestPackageInstalls()){openInstaller(file);return;}
        prompt=new AlertDialog.Builder(activity).setTitle("Разрешение Android")
            .setMessage("Разрешите mwTasky устанавливать обновления. Затем вернитесь в приложение, чтобы подтвердить установку.")
            .setNegativeButton("Отмена",null).setPositiveButton("Открыть настройки",(d,w)->{
                pendingInstall=file;
                try{activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+activity.getPackageName())));}catch(Exception e){pendingInstall=null;alert("Установка недоступна","Не удалось открыть настройки Android.");}
            }).show();
    }
    private void openInstaller(File file){
        try{
            Uri uri=FileProvider.getUriForFile(activity,activity.getPackageName()+".updates",file);
            Intent intent=new Intent(Intent.ACTION_VIEW).setDataAndType(uri,"application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            activity.startActivity(intent);
            if(ready!=null){prefs.edit().putString("installerStarted",recordKey(ready)).commit();state("installing",ready.version,100,null);}
            cancelNotice();
        }catch(Exception e){idle();alert("Установка недоступна","Не удалось запустить системный установщик APK.");}
    }
    private PackageInfo installedInfo()throws PackageManager.NameNotFoundException{return activity.getPackageManager().getPackageInfo(activity.getPackageName(),signatureFlags());}
    @SuppressWarnings("deprecation") private static int signatureFlags(){return Build.VERSION.SDK_INT>=28?PackageManager.GET_SIGNING_CERTIFICATES:PackageManager.GET_SIGNATURES;}
    @SuppressWarnings("deprecation") private static long versionCode(PackageInfo p){return Build.VERSION.SDK_INT>=28?p.getLongVersionCode():p.versionCode;}
    @SuppressWarnings("deprecation") private static String certificate(PackageInfo p)throws Exception{
        Signature[] sig=Build.VERSION.SDK_INT>=28?(p.signingInfo==null?null:p.signingInfo.getApkContentsSigners()):p.signatures;
        if(sig==null||sig.length!=1)throw new IOException("Нужен APK с одним сертификатом подписи.");
        return UpdatePolicy.hex(MessageDigest.getInstance("SHA-256").digest(sig[0].toByteArray()));
    }
    JSONObject releaseDates(int page)throws Exception{
        if(page<1||page>6)throw new IllegalArgumentException();
        String url="https://api.github.com/repos/"+REPO+"/releases?per_page=50&page="+page;
        JSONArray releases=new JSONArray(githubText(url,8*1024*1024,"application/vnd.github+json"));
        JSONObject dates=new JSONObject();
        for(int i=0;i<releases.length();i++){
            JSONObject row=releases.getJSONObject(i);
            String tag=row.optString("tag_name","");
            if(tag.matches("v?[0-9]+[.][0-9]+[.][0-9]+")&&!row.optBoolean("draft")&&!row.optBoolean("prerelease")&&!row.isNull("published_at"))
                dates.put(tag.replaceFirst("^v",""),row.getString("published_at"));
        }
        return new JSONObject().put("dates",dates).put("more",releases.length()==50);
    }
    private JSONObject json(String url,int limit,String accept)throws Exception{
        return new JSONObject(githubText(url,limit,accept));
    }
    private String githubText(String url,int limit,String accept)throws Exception{
        try(Response r=get(url,accept);InputStream in=r.body().byteStream();ByteArrayOutputStream out=new ByteArrayOutputStream()){
            byte[] buf=new byte[8192];int n;while((n=in.read(buf))!=-1){if(out.size()+n>limit)throw new IOException("Слишком большой ответ GitHub.");out.write(buf,0,n);}return new String(out.toByteArray(),StandardCharsets.UTF_8);
        }
    }
    private Response get(String raw,String accept)throws IOException{return get(raw,accept,-1);}
    private Response get(String raw,String accept,long offset)throws IOException{
        HttpUrl url=HttpUrl.parse(raw);
        for(int hops=0;hops<6;hops++){
            if(url==null||url.fragment()!=null||!UpdatePolicy.trustedUrl(url.scheme(),url.host(),url.port(),url.username(),url.password()))throw new IOException("Недопустимый адрес загрузки обновления.");
            Request.Builder builder=new Request.Builder().url(url).header("Accept",accept).header("Cache-Control","no-cache").header("User-Agent","mwTasky-updater");
            if(offset>=0)builder.header("Accept-Encoding","identity");
            if(offset>0)builder.header("Range","bytes="+offset+"-");
            Request req=builder.get().build();
            Response r;
            try{r=github.newCall(req).execute();}catch(IOException e){throw new InterruptedTransfer("Не удалось соединиться с GitHub.");}
            if(r.isRedirect()){String location=r.header("Location");r.close();url=location==null?null:url.resolve(location);continue;}
            if(offset>0&&r.code()==416)return r;
            if(offset>=0&&(r.code()==408||r.code()>=500||(r.code()==403&&url.host().endsWith(".githubusercontent.com")))){r.close();throw new InterruptedTransfer("GitHub вернул HTTP "+r.code());}
            if(!r.isSuccessful()||r.body()==null){int status=r.code();r.close();throw new IOException(status==404?"Нет доступного публичного релиза. Если репозиторий приватный, нужен публичный канал APK.":"GitHub вернул HTTP "+status+".");}
            return r;
        }
        throw new IOException("Слишком много перенаправлений GitHub.");
    }
}
