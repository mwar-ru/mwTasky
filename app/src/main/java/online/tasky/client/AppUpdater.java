package online.tasky.client;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.ProgressDialog;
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
    private static final String APK="mwTaskyAndroid.apk", META="update.json", REPO=BuildConfig.UPDATE_REPOSITORY;
    private static final long DAILY=24L*60*60*1000;
    private final Activity activity;
    private final SharedPreferences prefs;
    private final ExecutorService worker=Executors.newSingleThreadExecutor();
    private final OkHttpClient github=new OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
        .connectTimeout(12,TimeUnit.SECONDS).readTimeout(40,TimeUnit.SECONDS).callTimeout(5,TimeUnit.MINUTES).build();
    private final File folder;
    private volatile boolean closed=false;
    private boolean resumed, busy;
    private File pendingInstall;
    private ProgressDialog progress;
    private AlertDialog prompt;

    AppUpdater(Activity activity){
        this.activity=activity;
        prefs=activity.getSharedPreferences("release_updates",Activity.MODE_PRIVATE);
        folder=new File(activity.getCacheDir(),"updates");
    }
    void onPause(){resumed=false;}
    void onResume(){
        resumed=true;
        if(pendingInstall!=null){
            File file=pendingInstall;pendingInstall=null;
            if(activity.getPackageManager().canRequestPackageInstalls())openInstaller(file);
            else {file.delete();message("Установка не разрешена. Откройте проверку обновлений повторно.");}
            return;
        }
        long now=System.currentTimeMillis(), last=prefs.getLong("lastAttempt",0L);
        if(now<last||now-last>=DAILY)check(false);
    }
    void close(){closed=true;github.dispatcher().cancelAll();worker.shutdownNow();if(progress!=null)progress.dismiss();if(prompt!=null)prompt.dismiss();}
    private boolean visible(){return !closed&&resumed&&!activity.isFinishing()&&!activity.isDestroyed();}
    private void message(String text){if(visible())Toast.makeText(activity,text,Toast.LENGTH_LONG).show();}
    private void ui(Runnable r){activity.runOnUiThread(()->{if(!closed)r.run();});}
    private void alert(String title,String body){if(visible())prompt=new AlertDialog.Builder(activity).setTitle(title).setMessage(body).setPositiveButton("OK",null).show();}
    void check(boolean manual){
        if(closed)return;
        if(busy||(prompt!=null&&prompt.isShowing())){if(manual)message("Проверка обновлений уже открыта");return;}
        busy=true;
        prefs.edit().putLong("lastAttempt",System.currentTimeMillis()).apply();
        if(manual)message("Проверяем GitHub Releases…");
        worker.execute(()->{
            try {
                PackageInfo installed=installedInfo();
                String cert=certificate(installed);
                JSONObject release=json("https://api.github.com/repos/"+REPO+"/releases/latest",1024*1024,"application/vnd.github+json");
                String tag=release.getString("tag_name");
                if(release.optBoolean("draft")||release.optBoolean("prerelease")||!tag.matches("v[0-9]+\\.[0-9]+\\.[0-9]+"))throw new IOException("Нет стабильного релиза.");
                String root="https://github.com/"+REPO+"/releases/download/"+tag+"/";
                JSONObject apkAsset=asset(release,APK);asset(release,META);
                JSONObject meta=json(root+META,32768,"application/octet-stream");
                Candidate next=new Candidate(tag,root+APK,meta,release.optString("body",""));
                if(!UpdatePolicy.validMetadata(meta.getInt("schemaVersion"),meta.getString("applicationId"),activity.getPackageName(),next.code,tag,next.version,meta.getString("apk"),next.size,next.sha,meta.getString("signingCertificateSha256"),cert)||!tag.equals(meta.getString("tag"))||apkAsset.getLong("size")!=next.size)throw new IOException("Метаданные релиза или сертификат не совпадают.");
                if(!UpdatePolicy.newer(versionCode(installed),next.code)){
                    ui(()->{busy=false;if(manual)alert("Обновлений нет","Установлена версия "+installed.versionName+".");});return;
                }
                ui(()->{busy=false;if(visible())offer(installed.versionName,next);});
            }catch(Exception e){
                String msg=e instanceof IOException&&e.getMessage()!=null?e.getMessage():"Не удалось проверить релиз.";
                ui(()->{busy=false;if(manual)alert("Обновление недоступно",msg+"\nРепозиторий: "+REPO);});
            }
        });
    }
    private static JSONObject asset(JSONObject release,String name)throws Exception{
        JSONArray assets=release.getJSONArray("assets");for(int i=0;i<assets.length();i++){JSONObject a=assets.getJSONObject(i);if(name.equals(a.optString("name"))&&"uploaded".equals(a.optString("state")))return a;}throw new IOException("В релизе отсутствует "+name+".");
    }
    private static final class Candidate{
        final long code,size;final String version,sha,url,notes;
        Candidate(String tag,String url,JSONObject meta,String notes)throws JSONException{this.url=url;code=meta.getLong("versionCode");size=meta.getLong("size");version=meta.getString("versionName");sha=meta.getString("sha256");this.notes=notes.length()>1600?notes.substring(0,1600)+"…":notes;}
    }
    private void offer(String current,Candidate c){
        prompt=new AlertDialog.Builder(activity).setTitle("Доступно обновление")
            .setMessage("Установлена: "+current+"\nНовая версия: "+c.version+"\nРазмер: "+String.format(java.util.Locale.ROOT,"%.1f МБ",c.size/1048576.0)+"\n\n"+(c.notes.isEmpty()?"Подписанный релиз GitHub.":c.notes))
            .setNegativeButton("Позже",null).setPositiveButton("Скачать и установить",(d,w)->download(c)).show();
    }
    private void download(Candidate next){
        if(busy||closed)return;busy=true;
        progress=new ProgressDialog(activity);progress.setTitle("Скачиваем обновление");progress.setMessage("Проверка подписи и контрольной суммы…");progress.setProgressStyle(ProgressDialog.STYLE_HORIZONTAL);progress.setMax(100);progress.setCancelable(false);
        progress.setButton(ProgressDialog.BUTTON_NEGATIVE,"Отмена",(d,w)->github.dispatcher().cancelAll());progress.show();
        worker.execute(()->{
            File tmp=new File(folder,"pending.part"),dest=new File(folder,APK);
            try {
                if(!folder.isDirectory()&&!folder.mkdirs())throw new IOException("Не удалось создать временную папку.");
                tmp.delete();dest.delete();
                MessageDigest hash=MessageDigest.getInstance("SHA-256");long count=0;int lastProgress=-1;
                try(Response r=get(next.url,"application/octet-stream");InputStream in=r.body().byteStream();OutputStream out=new FileOutputStream(tmp)){
                    byte[] buf=new byte[65536];int n;
                    while((n=in.read(buf))!=-1){count+=n;if(count>next.size||count>UpdatePolicy.MAX_APK)throw new IOException("Неверный размер APK.");out.write(buf,0,n);hash.update(buf,0,n);int value=(int)(count*100/next.size);if(value!=lastProgress){lastProgress=value;final int p=value;ui(()->{if(progress!=null)progress.setProgress(p);});}}
                }
                if(count!=next.size||!UpdatePolicy.sameDigest(UpdatePolicy.hex(hash.digest()),next.sha))throw new IOException("SHA-256 или размер APK не совпадает.");
                // The package parser must receive an .apk extension.
                if(!tmp.renameTo(dest))throw new IOException("Не удалось сохранить APK.");
                PackageInfo current=installedInfo(), archive=activity.getPackageManager().getPackageArchiveInfo(dest.getAbsolutePath(),signatureFlags());
                if(archive==null||!next.version.equals(archive.versionName)||!UpdatePolicy.validArchive(activity.getPackageName(),archive.packageName,next.code,versionCode(archive),versionCode(current),certificate(current),certificate(archive)))throw new IOException("APK имеет другую подпись, пакет или версию.");
                ui(()->{finishProgress();if(visible())requestInstall(dest);else dest.delete();});
            }catch(Exception e){tmp.delete();dest.delete();String msg=e instanceof IOException&&e.getMessage()!=null?e.getMessage():"Не удалось проверить скачанный APK.";ui(()->{finishProgress();alert("Установка отменена",msg);});}
        });
    }
    private void finishProgress(){busy=false;if(progress!=null){progress.dismiss();progress=null;}}
    private void requestInstall(File file){
        if(activity.getPackageManager().canRequestPackageInstalls()){openInstaller(file);return;}
        prompt=new AlertDialog.Builder(activity).setTitle("Разрешение Android")
            .setMessage("Разрешите mwTaskyAndroid устанавливать обновления. Затем вернитесь в приложение, чтобы подтвердить установку.")
            .setNegativeButton("Отмена",(d,w)->file.delete()).setPositiveButton("Открыть настройки",(d,w)->{
                pendingInstall=file;
                try{activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+activity.getPackageName())));}catch(Exception e){pendingInstall=null;file.delete();alert("Установка недоступна","Не удалось открыть настройки Android.");}
            }).setOnCancelListener(d->file.delete()).show();
    }
    private void openInstaller(File file){
        try{
            Uri uri=FileProvider.getUriForFile(activity,activity.getPackageName()+".updates",file);
            Intent intent=new Intent(Intent.ACTION_VIEW).setDataAndType(uri,"application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            activity.startActivity(intent);
        }catch(Exception e){file.delete();alert("Установка недоступна","Не удалось запустить системный установщик APK.");}
    }
    private PackageInfo installedInfo()throws PackageManager.NameNotFoundException{return activity.getPackageManager().getPackageInfo(activity.getPackageName(),signatureFlags());}
    @SuppressWarnings("deprecation") private static int signatureFlags(){return Build.VERSION.SDK_INT>=28?PackageManager.GET_SIGNING_CERTIFICATES:PackageManager.GET_SIGNATURES;}
    @SuppressWarnings("deprecation") private static long versionCode(PackageInfo p){return Build.VERSION.SDK_INT>=28?p.getLongVersionCode():p.versionCode;}
    @SuppressWarnings("deprecation") private static String certificate(PackageInfo p)throws Exception{
        Signature[] sig=Build.VERSION.SDK_INT>=28?(p.signingInfo==null?null:p.signingInfo.getApkContentsSigners()):p.signatures;
        if(sig==null||sig.length!=1)throw new IOException("Нужен APK с одним сертификатом подписи.");
        return UpdatePolicy.hex(MessageDigest.getInstance("SHA-256").digest(sig[0].toByteArray()));
    }
    private JSONObject json(String url,int limit,String accept)throws Exception{
        try(Response r=get(url,accept);InputStream in=r.body().byteStream();ByteArrayOutputStream out=new ByteArrayOutputStream()){
            byte[] buf=new byte[8192];int n;while((n=in.read(buf))!=-1){if(out.size()+n>limit)throw new IOException("Слишком большой ответ GitHub.");out.write(buf,0,n);}return new JSONObject(new String(out.toByteArray(),StandardCharsets.UTF_8));
        }
    }
    private Response get(String raw,String accept)throws IOException{
        HttpUrl url=HttpUrl.parse(raw);
        for(int hops=0;hops<6;hops++){
            if(url==null||url.fragment()!=null||!UpdatePolicy.trustedUrl(url.scheme(),url.host(),url.port(),url.username(),url.password()))throw new IOException("Недопустимый адрес загрузки обновления.");
            Request req=new Request.Builder().url(url).header("Accept",accept).header("User-Agent","mwTaskyAndroid-updater").get().build();
            Response r;
            try{r=github.newCall(req).execute();}catch(IOException e){throw new IOException("Не удалось соединиться с GitHub.");}
            if(r.isRedirect()){String location=r.header("Location");r.close();url=location==null?null:url.resolve(location);continue;}
            if(!r.isSuccessful()||r.body()==null){int status=r.code();r.close();throw new IOException(status==404?"Нет доступного публичного релиза. Если репозиторий приватный, нужен публичный канал APK.":"GitHub вернул HTTP "+status+".");}
            return r;
        }
        throw new IOException("Слишком много перенаправлений GitHub.");
    }
}
