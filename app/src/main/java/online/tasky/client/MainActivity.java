package online.tasky.client;

import android.app.Activity;
import android.content.*;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.*;
import androidx.webkit.WebViewAssetLoader;
import android.widget.FrameLayout;
import org.json.*;
import okhttp3.*;
import okio.BufferedSink;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;

/** Local, offline UI; the only network origin that receives the key is Tasky v2. */
public final class MainActivity extends Activity {
    private static final String HOME = "https://appassets.androidplatform.net/assets/index.html";
    private static final String HOST = "api.tasky.online";
    private static final int JSON_LIMIT = 16 * 1024 * 1024;
    private static final long FILE_LIMIT = 100L * 1024 * 1024, IMAGE_LIMIT = 15L * 1024 * 1024;
    private WebView web;
    private int interfacePercent;
    // Measure the viewport in logical pixels so layout, touch and IME insets
    // use the same scale, including after rotating or resizing the window.
    private final class InterfaceFrame extends FrameLayout {
        InterfaceFrame(){super(MainActivity.this);}
        @Override protected void onMeasure(int widthSpec,int heightSpec){
            super.onMeasure(widthSpec,heightSpec);
            int w=getMeasuredWidth()-getPaddingLeft()-getPaddingRight();
            int h=getMeasuredHeight()-getPaddingTop()-getPaddingBottom();
            if(w<=0||h<=0||web==null)return;
            float zoom=Math.min(interfacePercent/100f,Math.max(0.75f,w/(320f*getResources().getDisplayMetrics().density)));
            web.setPivotX(0);web.setPivotY(0);
            web.setScaleX(zoom);web.setScaleY(zoom);
            web.measure(MeasureSpec.makeMeasureSpec((int)Math.ceil(w/zoom),MeasureSpec.EXACTLY),
                        MeasureSpec.makeMeasureSpec((int)Math.ceil(h/zoom),MeasureSpec.EXACTLY));
        }
    }
    private final java.util.concurrent.atomic.AtomicReference<String> pendingTaskLink = new java.util.concurrent.atomic.AtomicReference<>();
    private TokenVault vault;
    private AppUpdater updater;
    private TimerHistoryStore timerHistory;
    private final AvatarLoader avatars = new AvatarLoader();
    private final ExecutorService avatarPool = new ThreadPoolExecutor(2, 2, 0, TimeUnit.MILLISECONDS,
        new ArrayBlockingQueue<>(64));
    private final ExecutorService pool = Executors.newFixedThreadPool(3);
    private final OkHttpClient http = new OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
        .connectTimeout(12, TimeUnit.SECONDS).readTimeout(60, TimeUnit.SECONDS).writeTimeout(60, TimeUnit.SECONDS)
        .callTimeout(5, TimeUnit.MINUTES).retryOnConnectionFailure(false).build();
    private final Object sessionLock = new Object();
    private volatile long session = 0;
    private final Set<Call> activeCalls = new HashSet<>();
    private final Map<String,Call> aiCalls = new HashMap<>();
    private final Map<String,Call> commentCalls = new HashMap<>();
    private final java.util.LinkedHashSet<String> stoppedComments = new java.util.LinkedHashSet<>();
    private final Set<String> stoppedAiJobs = new LinkedHashSet<>();
    private final Map<String,SelectedFile> files = new ConcurrentHashMap<>();
    private final Map<String,ImportFile> imports = new HashMap<>();
    private final Set<String> profilePhotoJobs = new HashSet<>();
    private volatile boolean soundPicker;
    private volatile String pickerId, exportId;
    private volatile long pickerEpoch, exportEpoch;
    private volatile File exportFile;
    private String exportName, exportMime, exportKey;
    private int requestSequence = 1000;
    private volatile int pickerRequest, exportRequest;
    private volatile boolean destroyed;
    private boolean foreground;
    private static final int TOKEN_AUTH_REQUEST = 701;
    private static final int NOTIFICATION_PERMISSION_REQUEST = 702;
    private TokenReveal pendingReveal;
    private android.app.AlertDialog revealDialog;
    private boolean pendingNotificationApply;
    private boolean notificationInboxRequested;
    private static final class SelectedFile {
        final Uri uri; final File local; final String name,mime; final long size;
        SelectedFile(Uri uri,String name,String mime,long size) { this(uri,null,name,mime,size); }
        SelectedFile(Uri uri,File local,String name,String mime,long size) { this.uri=uri;this.local=local;this.name=name;this.mime=mime;this.size=size; }
    }
    private static final class ImportFile {
        final File local; final String name,mime; final long size; long written;
        ImportFile(File local,String name,String mime,long size){this.local=local;this.name=name;this.mime=mime;this.size=size;}
    }
    private void releaseFile(String id){ImportFile pending=imports.remove(id);if(pending!=null)pending.local.delete();SelectedFile selected=files.remove(id);if(selected!=null&&selected.local!=null)selected.local.delete();}
    private void releaseFiles(){for(String id:new ArrayList<>(imports.keySet()))releaseFile(id);for(String id:new ArrayList<>(files.keySet()))releaseFile(id);}
    private JSONObject importFile(JSONObject p,Scope scope)throws Exception{
        if("taskImage".equals(p.optString("action"))){
            p.put("copyOriginal",true);
            return previewImage(p,scope);
        }
        synchronized(sessionLock){requireCurrent(scope,false);if(scope.profileId==null)throw new IllegalArgumentException();String action=p.getString("action");
            if(action.equals("begin")){String name=safeName(p.getString("name")),mime=p.optString("mime","application/octet-stream").toLowerCase(Locale.ROOT);if(mime.length()>120||!mime.matches("[a-z0-9][a-z0-9!#$&^_.+-]*/[a-z0-9][a-z0-9!#$&^_.+-]*"))mime="application/octet-stream";long size=p.getLong("size");if(size<0||size>(mime.startsWith("image/")?IMAGE_LIMIT:FILE_LIMIT)||files.size()+imports.size()>=50)throw new IOException("file_limit");String id=UUID.randomUUID().toString();File tmp=File.createTempFile("tasky-import-",".tmp",getCacheDir());imports.put(id,new ImportFile(tmp,name,mime,size));return obj("id",id);}
            String id=p.getString("id");ImportFile item=imports.get(id);if(item==null)throw new IllegalArgumentException();
            if(action.equals("append")){String encoded=p.getString("data");if(encoded.length()==0||encoded.length()>524288||p.getLong("offset")!=item.written)throw new IllegalArgumentException();byte[] bytes=android.util.Base64.decode(encoded,android.util.Base64.NO_WRAP);if(bytes.length==0||item.written+bytes.length>item.size)throw new IOException("file_limit");try(FileOutputStream out=new FileOutputStream(item.local,true)){out.write(bytes);}item.written+=bytes.length;return obj("written",item.written);}
            if(action.equals("finish")){if(item.size!=item.written||item.local.length()!=item.size)throw new IOException();imports.remove(id);files.put(id,new SelectedFile(null,item.local,item.name,item.mime,item.size));return obj("id",id).put("name",item.name).put("mime",item.mime).put("size",item.size);}
            throw new IllegalArgumentException();
        }
    }
    @Override public void onCreate(Bundle state) {
        super.onCreate(state); captureTaskLink(getIntent()); notificationInboxRequested=getIntent()!=null&&"online.tasky.client.SHOW_DEVICE_NOTIFICATIONS".equals(getIntent().getAction()); vault = TokenVault.shared(this); updater = new AppUpdater(this);
        timerHistory = new TimerHistoryStore(this, vault);
        File[] leftovers = getCacheDir().listFiles((dir,name)->name.startsWith("tasky-download-")||name.startsWith("tasky-import-"));
        if(leftovers!=null)for(File f:leftovers)f.delete();
        boolean dark=(getResources().getConfiguration().uiMode & android.content.res.Configuration.UI_MODE_NIGHT_MASK)==android.content.res.Configuration.UI_MODE_NIGHT_YES;
        int bg=dark?Color.rgb(18,21,30):Color.rgb(244,246,250);
        getWindow().setStatusBarColor(bg);getWindow().setNavigationBarColor(bg);
        getWindow().getDecorView().setSystemUiVisibility(dark?0:View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        interfacePercent=getSharedPreferences("appearance",MODE_PRIVATE).getInt("scale",100);
        FrameLayout root=new InterfaceFrame();root.setBackgroundColor(bg);web=new WebView(this);web.setBackgroundColor(bg);root.addView(web,new FrameLayout.LayoutParams(-1,-1));setContentView(root);
        if(android.os.Build.VERSION.SDK_INT>=35)root.setOnApplyWindowInsetsListener((v,insets)->{android.graphics.Insets i=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());v.setPadding(i.left,i.top,i.right,i.bottom);return WindowInsets.CONSUMED;});
        WebSettings s=web.getSettings();s.setJavaScriptEnabled(true);s.setMediaPlaybackRequiresUserGesture(false);s.setDomStorageEnabled(true);s.setAllowFileAccess(false);s.setAllowContentAccess(false);s.setAllowFileAccessFromFileURLs(false);s.setAllowUniversalAccessFromFileURLs(false);s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);s.setSupportMultipleWindows(false);s.setJavaScriptCanOpenWindowsAutomatically(false);WebView.setWebContentsDebuggingEnabled(false);
        WebViewAssetLoader loader=new WebViewAssetLoader.Builder().addPathHandler("/assets/",new WebViewAssetLoader.AssetsPathHandler(this)).build();
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){return !HOME.equals(r.getUrl().toString());}
            @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r){String url=r.getUrl().toString();if(url.startsWith("https://appassets.androidplatform.net/assets/")&&!url.contains("..")){WebResourceResponse a=loader.shouldInterceptRequest(r.getUrl());if(a!=null)return a;}return new WebResourceResponse("text/plain","UTF-8",new ByteArrayInputStream(new byte[0]));}
        });
        web.addJavascriptInterface(new Bridge(),"TaskyNative");web.loadUrl(HOME);
    }
    private void captureTaskLink(Intent intent) {
        if (intent == null) return;
        String value = Intent.ACTION_VIEW.equals(intent.getAction()) ? intent.getDataString() :
            Intent.ACTION_SEND.equals(intent.getAction()) && "text/plain".equals(intent.getType()) ? intent.getStringExtra(Intent.EXTRA_TEXT) : null;
        String url = TaskLinkPolicy.taskUrl(value);
        if (url != null) pendingTaskLink.set(url);
    }
    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent); setIntent(intent); captureTaskLink(intent); if("online.tasky.client.SHOW_DEVICE_NOTIFICATIONS".equals(intent.getAction()))notificationInboxRequested=true;
        if (web != null && !destroyed) web.evaluateJavascript("if(typeof window.taskyLinkAvailable==='function'){window.taskyLinkAvailable();}if(typeof window.taskyNotificationAvailable==='function'){window.taskyNotificationAvailable();}", null);
    }
    @Override protected void onResume(){super.onResume();foreground=true;UpdateInstalledReceiver.markOpened(this);DeviceNotifications.resume(this);TimerNotifications.resume(this);if(updater!=null)updater.onResume();if(web!=null&&!destroyed)web.evaluateJavascript("if(typeof window.taskyResume==='function'){window.taskyResume();}",null);}
    @Override protected void onPause(){foreground=false;if(revealDialog!=null)revealDialog.dismiss();if(web!=null&&!destroyed)web.evaluateJavascript("if(typeof window.taskyPause==='function'){window.taskyPause();}if(typeof window.taskyPersist==='function'){window.taskyPersist();}",null);if(updater!=null)updater.onPause();super.onPause();}
    @Override public void onBackPressed(){if(web!=null)web.evaluateJavascript("window.taskyBack && window.taskyBack()",v->{if(!"true".equals(v))super.onBackPressed();});else super.onBackPressed();}
    private void resetSession(){
        synchronized(sessionLock){
            session++;runOnUiThread(()->{if(revealDialog!=null)revealDialog.dismiss();if(pendingReveal!=null){reply(pendingReveal.requestId,false,"Подключение изменено");pendingReveal=null;}});for(Call call:activeCalls)call.cancel();aiCalls.clear();stoppedAiJobs.clear();releaseFiles();avatars.reset();profilePhotoJobs.clear();
            if(timerHistory!=null)timerHistory.deactivate();
            String oldPicker=pickerId,oldExport=exportId;int oldPickerRequest=pickerRequest,oldExportRequest=exportRequest;
            File oldFile=exportFile;pickerId=null;exportId=null;exportFile=null;
            runOnUiThread(()->{
                if(oldPicker!=null){try{finishActivity(oldPickerRequest);}catch(Exception ignored){}reply(oldPicker,false,"Подключение изменено");}
                if(oldExport!=null){try{finishActivity(oldExportRequest);}catch(Exception ignored){}reply(oldExport,false,"Подключение изменено");}
                if(oldFile!=null)oldFile.delete();
            });
        }
    }
    @Override protected void onDestroy(){destroyed=true;if(updater!=null)updater.close();resetSession();avatars.close();avatarPool.shutdownNow();http.dispatcher().cancelAll();pool.shutdownNow();if(exportFile!=null)exportFile.delete();if(web!=null){web.removeJavascriptInterface("TaskyNative");web.destroy();web=null;}super.onDestroy();}
    private static JSONObject obj(String key,Object val){try{return new JSONObject().put(key,val);}catch(JSONException e){throw new IllegalArgumentException(e);}}
    private void reply(String id,boolean ok,Object v){runOnUiThread(()->{if(web!=null&&!destroyed){String encoded=v instanceof JSONObject||v instanceof JSONArray?v.toString():JSONObject.quote(String.valueOf(v));web.evaluateJavascript("window.taskyReply("+JSONObject.quote(id)+","+ok+","+encoded+")",null);}});}
    private static final class Scope {
        final long epoch, historyVersion;
        final String profileId;
        Scope(long epoch, long historyVersion, String profileId) {
            this.epoch=epoch;this.historyVersion=historyVersion;this.profileId=profileId;
        }
    }
    private static final class ScopeChanged extends IOException { }
    private Scope captureScope() throws Exception {
        synchronized(sessionLock){return new Scope(session,timerHistory.generation(),vault.activeId());}
    }
    private void requireCurrent(Scope scope, boolean history) throws Exception {
        if(destroyed||scope.epoch!=session||!Objects.equals(scope.profileId,vault.activeId())||
            history&&scope.historyVersion!=timerHistory.generation())throw new ScopeChanged();
    }
    private void expectedProfile(String command, JSONObject payload, Scope scope) throws Exception {
        boolean exactMe="send".equals(command)&&"GET".equals(payload.optString("method"))&&
            "https://api.tasky.online/v2/me".equals(payload.optString("url"));
        Object expected=payload.opt("expectedProfileId");
        if(expected instanceof String && Objects.equals(expected,scope.profileId))return;
        boolean missing=expected==null||expected==JSONObject.NULL;
        if(missing&&exactMe)return; // Only the bootstrap handshake may lack a profile identifier.
        if(missing&&scope.profileId==null&&
            (("uiState".equals(command)||"timerHistory".equals(command))&&"read".equals(payload.optString("action"))||
             "logout".equals(command)||"release".equals(command)))return;
        throw new ScopeChanged();
    }
    private void replyForEpoch(String id, boolean ok, Object value, long epoch) {
        runOnUiThread(()->{synchronized(sessionLock){
            if(destroyed||web==null)return;
            if(epoch!=session)reply(id,false,"Подключение изменилось. Повторите действие.");else reply(id,ok,value);
        }});
    }
    private void replyForScope(String id, boolean ok, Object value, Scope scope) {
        runOnUiThread(()->{synchronized(sessionLock){
            if(destroyed||web==null)return;
            try{requireCurrent(scope,true);reply(id,ok,value);}catch(Exception error){reply(id,false,"Подключение изменилось. Повторите действие.");}
        }});
    }
    private void notifySessionInvalidated(String message, long epoch) {
        runOnUiThread(()->{synchronized(sessionLock){
            if(destroyed||web==null||epoch!=session)return;
            web.evaluateJavascript("if(typeof window.taskySessionInvalidated==='function'){window.taskySessionInvalidated("+JSONObject.quote(message)+");}",null);
        }});
    }
    private String bridgeError(Exception error) {
        if(error instanceof TokenVault.VaultException)return error.getMessage();
        if(error.getMessage()!=null && error.getMessage().matches("HTTP [0-9]{3}"))return "Провайдер вернул "+error.getMessage();
        if(error instanceof ScopeChanged)return "Подключение изменилось. Повторите действие.";
        if(error instanceof java.net.UnknownHostException)return "Нет связи с Tasky: ошибка DNS";
        if(error instanceof java.net.SocketTimeoutException||error instanceof InterruptedIOException)return "Сервер не ответил вовремя. Перед повтором изменения проверьте данные.";
        if(error instanceof javax.net.ssl.SSLException)return "Не удалось установить защищённое соединение";
        if(error instanceof IllegalArgumentException||error instanceof JSONException)return "Некорректный запрос или файл";
        if("file_limit".equals(error.getMessage()))return "Файл превышает допустимый размер";
        if("json_limit".equals(error.getMessage()))return "Ответ больше 16 МБ. Уменьшите размер страницы.";
        return "Операция не выполнена. Проверьте соединение и данные.";
    }
    private Intent browserIntent(Uri target) {
        // Resolve a generic site locally so a verified Tasky app link cannot loop back here.
        Intent probe = new Intent(Intent.ACTION_VIEW, Uri.parse("https://example.invalid/"))
                .addCategory(Intent.CATEGORY_BROWSABLE);
        android.content.pm.PackageManager pm = getPackageManager();
        ComponentName preferred = probe.resolveActivity(pm);
        Set<String> browsers = new LinkedHashSet<>();
        for (android.content.pm.ResolveInfo candidate : pm.queryIntentActivities(probe,
                android.content.pm.PackageManager.MATCH_DEFAULT_ONLY)) {
            if (candidate.activityInfo == null || !candidate.activityInfo.exported) continue;
            String name = candidate.activityInfo.packageName;
            if (!getPackageName().equals(name)) browsers.add(name);
        }
        Intent view = new Intent(Intent.ACTION_VIEW, target).addCategory(Intent.CATEGORY_BROWSABLE);
        if (preferred != null && browsers.contains(preferred.getPackageName()))
            return view.setPackage(preferred.getPackageName());
        if (browsers.isEmpty()) throw new ActivityNotFoundException();
        Iterator<String> packages = browsers.iterator();
        Intent first = new Intent(view).setPackage(packages.next());
        if (!packages.hasNext()) return first;
        Intent chooser = Intent.createChooser(first, "Открыть в браузере");
        List<Intent> alternatives = new ArrayList<>();
        while (packages.hasNext()) alternatives.add(new Intent(view).setPackage(packages.next()));
        chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS, alternatives.toArray(new Intent[0]));
        return chooser;
    }

    private final class Bridge {
        @JavascriptInterface public void call(String id,String command,String payload){
            if(id==null||!id.matches("[0-9]{1,12}")||payload==null||destroyed)return;
            if(payload.length()>2*1024*1024){reply(id,false,"Слишком большой запрос");return;}
            if("interfaceScale".equals(command)){
                runOnUiThread(()->{
                    try{
                        JSONObject data=new JSONObject(payload);
                        if(data.has("percent")){
                            int value=data.getInt("percent");
                            if(value<75||value>150)throw new IllegalArgumentException();
                            interfacePercent=value;
                            getSharedPreferences("appearance",MODE_PRIVATE).edit().putInt("scale",value).apply();
                            web.requestLayout();
                        }
                        int maxPercent=(int)Math.floor(web.getWidth()*web.getScaleX()/(320f*getResources().getDisplayMetrics().density)*100+0.5f);
                        reply(id,true,obj("percent",interfacePercent).put("maxPercent",Math.max(75,Math.min(150,maxPercent))));
                    }catch(Exception e){reply(id,false,"Не удалось изменить масштаб");}
                });
                return;
            }
            if("takeNotificationInbox".equals(command)){runOnUiThread(()->{boolean show=notificationInboxRequested;notificationInboxRequested=false;reply(id,true,obj("show",show));});return;}
            if("takeTaskLink".equals(command)){
                String url=pendingTaskLink.getAndSet(null);reply(id,true,obj("url",url==null?JSONObject.NULL:url));return;
            }
            if("linkSettings".equals(command)){
                runOnUiThread(()->{try{
                    Intent settings=new Intent(android.os.Build.VERSION.SDK_INT>=31 ? "android.settings.APP_OPEN_BY_DEFAULT_SETTINGS" : android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.parse("package:"+getPackageName()));
                    try{startActivity(settings);}catch(ActivityNotFoundException e){startActivity(new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.parse("package:"+getPackageName())));}reply(id,true,obj("done",true));
                }catch(Exception e){reply(id,false,"Откройте настройки приложения в Android.");}});return;
            }
            if("openWeb".equals(command)){
                try{
                    JSONObject params=new JSONObject(payload);
                    String url=params.getString("url");
                    if(!TaskLinkPolicy.webUrl(url))throw new IllegalArgumentException();
                    boolean browserOnly=params.optBoolean("browserOnly",false);
                    runOnUiThread(()->{
                        try{
                            Uri target=Uri.parse(url);
                            startActivity(browserOnly?browserIntent(target):new Intent(Intent.ACTION_VIEW,target));
                            reply(id,true,obj("done",true));
                        }catch(ActivityNotFoundException e){reply(id,false,"Нет приложения для открытия ссылки");}
                        catch(Exception e){reply(id,false,"Не удалось открыть ссылку");}
                    });
                }catch(Exception e){reply(id,false,"Недопустимая ссылка");}return;
            }
            if("updates".equals(command)){handleUpdates(id,payload);return;}
            final Scope scope;
            try{scope=captureScope();}catch(Exception error){reply(id,false,bridgeError(error));return;}
            if("commentStop".equals(command)){
                try{
                    JSONObject p=new JSONObject(payload);
                    String job=p.getString("job");
                    if(!job.matches("[a-f0-9]{32}"))throw new IllegalArgumentException();
                    synchronized(sessionLock){
                        requireCurrent(scope,false);
                        expectedProfile(command,p,scope);
                        Call running=commentCalls.get(job);
                        if(running!=null)running.cancel();
                        else{
                            if(stoppedComments.size()>=64)stoppedComments.remove(stoppedComments.iterator().next());
                            stoppedComments.add(job);
                        }
                    }
                    replyForScope(id,true,new JSONObject(),scope);
                }catch(Exception error){replyForScope(id,false,bridgeError(error),scope);}
                return;
            }
            if("aiStop".equals(command)){
                try{
                    JSONObject p=new JSONObject(payload);
                    String job=aiJob(p);
                    synchronized(sessionLock){
                        requireCurrent(scope,false);
                        expectedProfile(command,p,scope);
                        Call running=aiCalls.get(job);
                        if(running!=null)running.cancel();
                        else{
                            // Stop can arrive before the pool has registered the HTTP call.
                            stoppedAiJobs.add(job);
                            if(stoppedAiJobs.size()>64)stoppedAiJobs.remove(stoppedAiJobs.iterator().next());
                        }
                    }
                    replyForScope(id,true,new JSONObject(),scope);
                }catch(Exception error){replyForScope(id,false,bridgeError(error),scope);}
                return;
            }
            if("avatar".equals(command)){
                if(payload.length()>256){replyForScope(id,false,"Некорректный запрос фото",scope);return;}
                try{synchronized(sessionLock){requireCurrent(scope,true);expectedProfile("avatar",new JSONObject(payload),scope);}}
                catch(Exception error){replyForScope(id,false,bridgeError(error),scope);return;}
                try{avatarPool.execute(()->avatar(id,payload,scope));}
                catch(RejectedExecutionException error){replyForScope(id,true,obj("data_url",JSONObject.NULL),scope);}
                return;
            }
            try{pool.execute(()->{
                try{
                    JSONObject p=new JSONObject(payload);
                    if(Arrays.asList("send","timerHistory","uiState","pick","importFile","release","logout","copy","previewImage","deviceNotifications","projectIconImport","timerDock","aiProvider","soundFile","connectionNotice").contains(command)){
                        synchronized(sessionLock){requireCurrent(scope,false);expectedProfile(command,p,scope);}
                    }
                    switch(command){
                        case "boot":replyForEpoch(id,true,vault.snapshot().put("appVersion",BuildConfig.VERSION_NAME).put("openUpdateHistory",updater.openHistoryAfterUpdate()).put("historyFrom",updater.historyFrom()),scope.epoch);break;
                        case "login":authenticate(id,p.getString("token").trim(),null,scope);break;
                        case "connectionNotice":replyForScope(id,true,connectionNotice(p,scope),scope);break;
                        case "profiles":profiles(id,p,scope);break;
                        case "logout":{
                            long epoch;
                            synchronized(sessionLock){requireCurrent(scope,false);vault.deactivate();resetSession();epoch=session;DeviceNotifications.profileChanged(MainActivity.this);}
                            replyForEpoch(id,true,obj("done",true),epoch);break;
                        }
                        case "timerHistory":replyForScope(id,true,timerHistory(p,scope),scope);break;
                        case "aiProvider":
                            try{replyForScope(id,true,aiProvider(p,scope),scope);}
                            catch(IOException e){
                                String message=e instanceof java.net.UnknownHostException?"не удалось определить адрес провайдера":
                                    e instanceof java.net.ConnectException?"не удалось подключиться к провайдеру":
                                    e instanceof java.net.SocketTimeoutException?"истекло время ожидания ответа":
                                    e instanceof javax.net.ssl.SSLException?"ошибка TLS":
                                    e instanceof java.io.EOFException?"провайдер закрыл поток":"сбой соединения";
                                replyForScope(id,false,"Ошибка сети: "+message+" ("+e.getClass().getSimpleName()+")",scope);
                            }
                            break;
                        case "uiState":replyForScope(id,true,uiState(p,scope),scope);break;
                        case "previewImage":replyForScope(id,true,previewImage(p,scope),scope);break;
                        case "projectIconImport":{JSONObject out;synchronized(sessionLock){requireCurrent(scope,false);out=LocalExtras.icons(MainActivity.this,scope.profileId,p);}replyForScope(id,true,out,scope);break;}
                        case "timerDock":{JSONObject out;synchronized(sessionLock){requireCurrent(scope,false);out=LocalExtras.dock(MainActivity.this,scope.profileId,p);}replyForScope(id,true,out,scope);break;}
                        case "deviceNotifications":{
                            JSONObject out;synchronized(sessionLock){requireCurrent(scope,false);out=DeviceNotifications.command(MainActivity.this,scope.profileId,p);}
                            if("write".equals(p.optString("action"))) runOnUiThread(()->applyNotificationSettings());
                            replyForScope(id,true,out,scope);break;
                        }
                        case "send":{
                            JSONObject response=send(p,scope.epoch,id,null);
                            if(response!=null)replyForEpoch(id,true,response,scope.epoch);
                            break;
                        }
                        case "soundFile":
                            if(p.optBoolean("pick"))pick(id,obj("sound",true),scope.epoch);
                            else replyForEpoch(id,true,readSound(p.getString("path")),scope.epoch);
                            break;
                        case "pick":pick(id,p,scope.epoch);break;
                        case "importFile":replyForEpoch(id,true,importFile(p,scope),scope.epoch);break;
                        case "release":{
                            synchronized(sessionLock){requireCurrent(scope,false);JSONArray ids=p.optJSONArray("ids");if(ids!=null)for(int i=0;i<ids.length();i++)releaseFile(ids.getString(i));}
                            replyForEpoch(id,true,obj("done",true),scope.epoch);break;
                        }
                        case "copy":{
                            String value=p.getString("text");if(value.length()>500000)throw new IllegalArgumentException();
                            runOnUiThread(()->{synchronized(sessionLock){try{
                                requireCurrent(scope,false);
                                android.content.ClipboardManager cm=(android.content.ClipboardManager)getSystemService(Context.CLIPBOARD_SERVICE);
                                android.content.ClipData clip=android.content.ClipData.newPlainText("Tasky",value);
                                if(android.os.Build.VERSION.SDK_INT>=33){android.os.PersistableBundle extras=new android.os.PersistableBundle();extras.putBoolean("android.content.extra.IS_SENSITIVE",true);clip.getDescription().setExtras(extras);}
                                cm.setPrimaryClip(clip);reply(id,true,obj("copied",true));
                            }catch(Exception error){reply(id,false,bridgeError(error));}}});break;
                        }
                        default:throw new IllegalArgumentException();
                    }
                }catch(Exception error){reply(id,false,bridgeError(error));}
            });}catch(RejectedExecutionException error){reply(id,false,"Приложение завершает работу");}
        }
    }
    private JSONObject connectionNotice(JSONObject p, Scope scope) throws Exception {
        String saved=vault.noticeUrl(null);
        if("clear".equals(p.optString("action"))){vault.noticeUrl("");return obj("cleared",true);}
        if("device".equals(p.optString("action"))){
            return obj("os","Android").put("persistent",true).put("savedUrl",saved).put("version",android.os.Build.VERSION.RELEASE)
                .put("architecture",android.os.Build.SUPPORTED_ABIS[0]).put("model",android.os.Build.MODEL);
        }
        String url=p.getString("url"),body=p.getString("body");
        HttpUrl target=HttpUrl.parse(url);
        if(!p.optBoolean("confirmed")||body.getBytes(StandardCharsets.UTF_8).length>32768||
            url.length()>4096||target==null||!target.isHttps()||!target.username().isEmpty()||!target.password().isEmpty()||
            !url.matches("(?i)https://[^/?#].*")||url.matches(".*[\\s\\\\#].*"))return obj("status",0);
        JSONObject report=new JSONObject(body);
        synchronized(sessionLock){
            requireCurrent(scope,false);
            if(scope.profileId==null||!"mwTasky".equals(report.optString("app_name")))return obj("status",0);
            if(!vault.matchesNotice(scope.profileId,report,body))return obj("status",0);
            if(!url.equals(saved))vault.noticeUrl(url);
        }
        Request request=new Request.Builder().url(url).post(RequestBody.create(MediaType.parse("application/json; charset=utf-8"),body)).build();
        OkHttpClient isolated=new OkHttpClient.Builder().callTimeout(12,TimeUnit.SECONDS)
            .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false).build();
        try(Response response=isolated.newCall(request).execute()){return obj("status",response.code());}
        catch(IOException ignored){throw new IOException("Webhook delivery failed");}
    }
    private void profiles(String id, JSONObject request, Scope scope) throws Exception {
        String action=request.getString("action");
        if("list".equals(action)){replyForEpoch(id,true,vault.snapshot(),scope.epoch);return;}
        if("legacy".equals(action)){
            String token;synchronized(sessionLock){requireCurrent(scope,false);token=vault.legacyTokenForRetry();}
            authenticate(id,token,null,scope,true);return;
        }
        if("removeLegacy".equals(action)){
            JSONObject result;long epoch;
            synchronized(sessionLock){requireCurrent(scope,false);if(vault.removeLegacy())resetSession();result=vault.snapshot();epoch=session;}
            replyForEpoch(id,true,result,epoch);return;
        }
        String profileId=request.getString("id");
        if(!ProfilePolicy.profileId(profileId))throw new IllegalArgumentException();
        if("reveal".equals(action)){runOnUiThread(()->requestTokenReveal(id,profileId,scope));return;}
        if("switch".equals(action)){
            String token;synchronized(sessionLock){requireCurrent(scope,false);token=vault.tokenFor(profileId);}
            authenticate(id,token,profileId,scope);return;
        }
        if("remove".equals(action)){
            JSONObject result;long epoch;
            synchronized(sessionLock){requireCurrent(scope,false);if(vault.remove(profileId))resetSession();DeviceNotifications.remove(this,profileId);LocalExtras.remove(this,profileId);DeviceNotifications.profileChanged(this);result=vault.snapshot();epoch=session;}
            replyForEpoch(id,true,result,epoch);return;
        }
        throw new IllegalArgumentException();
    }
    private void authenticate(String id,String token,String requestedProfile,Scope scope)throws Exception{
        authenticate(id,token,requestedProfile,scope,false);
    }
    private void authenticate(String id,String token,String requestedProfile,Scope scope,boolean legacyAttempt)throws Exception{
        if(!ProfilePolicy.token(token))throw new IllegalArgumentException();
        synchronized(sessionLock){requireCurrent(scope,false);}
        JSONObject response=send(obj("method","GET").put("url","https://api.tasky.online/v2/me"),scope.epoch,id,token);
        long replyEpoch=scope.epoch;
        if(response.optInt("status")==200){
            JSONObject me=new JSONObject(response.getString("text"));if(!validMe(me))throw new JSONException("invalid me");
            synchronized(sessionLock){
                requireCurrent(scope,false);
                if(legacyAttempt&&!ProfilePolicy.sameToken(token,vault.legacyTokenForRetry()))throw new ScopeChanged();
                long accountId=NativeDataPolicy.positiveId(me.getJSONObject("account").opt("id"));
                long userId=NativeDataPolicy.positiveId(me.getJSONObject("user").opt("id"));
                TokenVault.Activation activation=vault.acceptValidated(token,me,requestedProfile,timerHistory.legacy(accountId,userId));
                resetSession();timerHistory.activate(activation.id);DeviceNotifications.profileChanged(this);
                if(activation.migratedHistory)timerHistory.forgetLegacy(accountId,userId);
                hydrateProfilePhoto(activation.id,session);
                registerPhoto(me.getJSONObject("user"),false,session);
                response.put("profileId",activation.id);replyEpoch=session;
            }
        }
        replyForEpoch(id,true,response,replyEpoch);
    }
    private void avatar(String id,String payload,Scope scope){
        try{
            JSONObject request=new JSONObject(payload);
            long userId=NativeDataPolicy.positiveId(request.opt("user_id"));if(userId==0)throw new IllegalArgumentException();
            synchronized(sessionLock){requireCurrent(scope,true);expectedProfile("avatar",request,scope);}
            String data=avatars.load(userId);
            replyForScope(id,true,obj("data_url",data==null?JSONObject.NULL:data),scope);
        }catch(Exception error){replyForScope(id,false,bridgeError(error),scope);}
    }
    private JSONObject timerHistory(JSONObject request,Scope scope)throws Exception{
        synchronized(sessionLock){
            requireCurrent(scope,true);
            switch(request.getString("action")){
                case "read":Long task=timerHistory.read();return obj("task_id",task==null?JSONObject.NULL:task);
                case "write":long taskId=NativeDataPolicy.positiveId(request.opt("task_id"));if(taskId==0||scope.profileId==null)throw new IllegalArgumentException();timerHistory.write(taskId);return obj("saved",true);
                case "clear":if(scope.profileId==null)throw new IllegalArgumentException();timerHistory.clear();return obj("saved",true);
                default:throw new IllegalArgumentException();
            }
        }
    }
    private void handleUpdates(String id,String payload){
        final JSONObject values;
        try{values=new JSONObject(payload);}catch(JSONException error){reply(id,false,"Некорректный запрос обновления");return;}
        String action=values.optString("action","check");
        if("releaseDates".equals(action)){
            try{pool.execute(()->{
                try{reply(id,true,updater.releaseDates(values.optInt("page",0)));}
                catch(Exception error){reply(id,false,"Даты публикации недоступны");}
            });}catch(RejectedExecutionException error){reply(id,false,"Даты публикации недоступны");}
            return;
        }
        if("history".equals(action)){
            try{pool.execute(()->{
                try(InputStream input=getAssets().open("CHANGELOG.md")){
                    reply(id,true,obj("markdown",new String(readLimited(input,JSON_LIMIT),StandardCharsets.UTF_8)));
                }catch(Exception error){reply(id,false,"Не удалось открыть историю обновлений");}
            });}catch(RejectedExecutionException error){reply(id,false,"История обновлений недоступна");}
            return;
        }
        runOnUiThread(()->{
            switch(action){
                case "status":reply(id,true,updater.status());break;
                case "settings":reply(id,true,updater.settings());break;
                case "historySeen":updater.markHistorySeen();reply(id,true,obj("done",true));break;
                case "configure":
                    boolean previously=updater.settings().optBoolean("autoDownloadUpdates");
                    JSONObject settings=updater.configure(values);
                    if(!previously&&settings.optBoolean("autoDownloadUpdates"))requestTimerPermission();
                    reply(id,true,settings);break;
                case "install":updater.installReady();reply(id,true,obj("done",true));break;
                case "check":updater.check(true);reply(id,true,obj("done",true));break;
                default:reply(id,false,"Некорректное действие обновления");
            }
        });
    }
    private static String aiJob(JSONObject p)throws JSONException{
        String job=p.getString("job");
        if(!job.matches("[a-f0-9-]{36}"))throw new IllegalArgumentException();
        return job;
    }
    private JSONObject aiProvider(JSONObject p,Scope scope)throws Exception{
        HttpUrl url=HttpUrl.parse(p.getString("url"));
        if(url==null||!url.username().isEmpty()||!url.password().isEmpty()||url.query()!=null||url.fragment()!=null)throw new IllegalArgumentException();
        String base=url.toString().replaceAll("/+$",""),v1=base.endsWith("/v1")?base:base+"/v1",root=v1.substring(0,v1.length()-3);
        String action=p.getString("action"),key=new JSONArray().put(p.getString("provider")).put(base).toString(),token;
        synchronized(sessionLock){
            requireCurrent(scope,false);
            token=vault.aiSecret(scope.profileId,key,action.equals("secret")?p.getString("token"):null);
        }
        if(action.equals("secret"))return new JSONObject();
        String target;
        switch(action){
            case "cloud":{
                String path=p.getString("path");
                if(!Arrays.asList("https://api.openai.com/v1","https://api.f5ai.ru/v2","https://generativelanguage.googleapis.com/v1beta").contains(base)
                    ||!path.matches("models(?:\\?[^#\\s]*)?|models/[\\w.-]+:streamGenerateContent\\?alt=sse|responses|conversations(?:/[\\w-]+)?"))throw new IllegalArgumentException();
                target=base+"/"+path;break;
            }
            case "models":target=v1+"/models";break;
            case "chat":target=v1+"/chat/completions";break;
            case "props":{
                HttpUrl.Builder props=HttpUrl.get(root+"/props").newBuilder();
                if(p.has("model"))props.addQueryParameter("model",p.getString("model"))
                    .addQueryParameter("autoload",p.optBoolean("autoload")?"true":"false");
                target=props.build().toString();break;
            }
            case "show":target=root+"/api/show";break;
            case "ollama":target=root+"/api/chat";break;
            default:throw new IllegalArgumentException();
        }
        Request.Builder request=new Request.Builder().url(target);
        if(!token.isEmpty()){
            if(action.equals("cloud")&&base.equals("https://api.f5ai.ru/v2"))request.header("X-Auth-Token",token);
            else if(action.equals("cloud")&&base.equals("https://generativelanguage.googleapis.com/v1beta"))request.header("x-goog-api-key",token);
            else request.header("Authorization","Bearer "+token);
        }
        if(action.equals("cloud")&&p.optBoolean("remove"))request.delete();
        else if(p.has("bodyText")||p.has("body"))request.post(RequestBody.create(MediaType.parse("application/json"),p.has("bodyText")?p.getString("bodyText"):p.getJSONObject("body").toString()));
        Call call=http.newBuilder().callTimeout(0,TimeUnit.SECONDS).readTimeout(5,TimeUnit.MINUTES).build().newCall(request.build());
        String job=p.optBoolean("stream")?aiJob(p):null;
        synchronized(sessionLock){
            requireCurrent(scope,false);
            if(job!=null){
                if(stoppedAiJobs.remove(job))throw new IOException("AI job cancelled");
                if(aiCalls.containsKey(job))throw new IllegalArgumentException();
                aiCalls.put(job,call);
            }
            activeCalls.add(call);
        }
        try(Response r=call.execute()){
            if(!p.optBoolean("capture")){
                if(!r.isSuccessful())throw new IOException("HTTP "+r.code());
                return new JSONObject(new String(readLimited(r.body().byteStream(),JSON_LIMIT),StandardCharsets.UTF_8));
            }
            JSONObject receipt=new JSONObject().put("status",r.code());
            if(!r.isSuccessful()||!p.optBoolean("stream"))return receipt.put("raw",r.body().string());
            Reader reader=r.body().charStream();
            char[] chars=new char[8193];
            int count;
            while((count=reader.read(chars,0,chars.length-1))!=-1){
                if(count>0&&Character.isHighSurrogate(chars[count-1])){
                    int next=reader.read();if(next!=-1)chars[count++]=(char)next;
                }
                String event=new JSONObject().put("job",job).put("chunk",new String(chars,0,count)).toString();
                runOnUiThread(()->{if(!destroyed&&!call.isCanceled()&&session==scope.epoch&&web!=null)web.evaluateJavascript("window.taskyAiChunk("+event+")",null);});
            }
            return receipt;
        }finally{synchronized(sessionLock){
            activeCalls.remove(call);
            if(job!=null&&aiCalls.get(job)==call)aiCalls.remove(job);
        }}
    }
    private JSONObject uiState(JSONObject request,Scope scope)throws Exception{
        synchronized(sessionLock){
            requireCurrent(scope,true);
            if("read".equals(request.getString("action")))return obj("state",scope.profileId==null?new JSONObject():vault.uiState(scope.profileId));
            if("write".equals(request.getString("action"))&&scope.profileId!=null){vault.uiState(scope.profileId,request.getJSONObject("state"));return obj("saved",true);}
            throw new IllegalArgumentException();
        }
    }
    private static boolean validMe(JSONObject data){
        JSONObject account=data.optJSONObject("account"),user=data.optJSONObject("user");
        return data.optJSONObject("apikey")!=null&&account!=null&&user!=null&&
            NativeDataPolicy.positiveId(account.opt("id"))>0&&NativeDataPolicy.positiveId(user.opt("id"))>0;
    }
    private void observeMe(JSONObject data,String token)throws Exception{
        long accountId=NativeDataPolicy.positiveId(data.getJSONObject("account").opt("id"));
        long userId=NativeDataPolicy.positiveId(data.getJSONObject("user").opt("id"));
        String profileId=vault.activeId();
        if(profileId==null){
            TokenVault.Activation activation=vault.acceptValidated(token,data,null,timerHistory.legacy(accountId,userId));
            profileId=activation.id;if(activation.migratedHistory)timerHistory.forgetLegacy(accountId,userId);TimerNotifications.profileChanged(this);
        }else{
            if(!vault.identityMatches(profileId,data)){
                vault.deactivate();resetSession();DeviceNotifications.profileChanged(this);
                notifySessionInvalidated("Пользователь или рабочее пространство ключа изменились. Выберите подключение снова.",session);
                throw new ScopeChanged();
            }
            vault.refreshMe(profileId,data);
        }
        if(timerHistory.activate(profileId))avatars.reset();
        hydrateProfilePhoto(profileId,session);
        registerPhoto(data.getJSONObject("user"),false,session);
    }
    private void hydrateProfilePhoto(String profileId,long epoch){
        try{
            TokenVault.Photo photo=vault.photo(profileId);
            if(photo!=null){avatars.register(photo.userId,photo.source,false);scheduleProfileAvatar(profileId,photo,epoch);}
        }catch(Exception ignored){ /* Optional thumbnail must not turn a verified login into failure. */ }
    }
    private void registerPhoto(JSONObject user,boolean invalidate,long epoch){
        if(user==null)return;
        long userId=NativeDataPolicy.positiveId(user.opt("id"));if(userId==0)return;
        if(user.has("photo")){Object photo=user.opt("photo");avatars.register(userId,photo instanceof String?(String)photo:null,invalidate);}
        try{
            String profileId=vault.activeId();
            if(profileId==null||vault.userId(profileId)!=userId)return;
            TokenVault.Photo photo=vault.observeUser(profileId,user,invalidate);
            if(photo!=null)scheduleProfileAvatar(profileId,photo,epoch);
        }catch(Exception ignored){ /* API operation remains successful if an optional profile photo cannot be saved. */ }
    }
    private void scheduleProfileAvatar(String profileId,TokenVault.Photo photo,long epoch){
        String key=epoch+":"+profileId+":"+photo.revision+":"+photo.source;
        if(!profilePhotoJobs.add(key))return;
        try{avatarPool.execute(()->{
            try{
                synchronized(sessionLock){if(destroyed||epoch!=session||!profileId.equals(vault.activeId()))return;}
                String thumbnail=AvatarLoader.thumbnail(avatars.load(photo.userId));
                synchronized(sessionLock){if(destroyed||epoch!=session||!profileId.equals(vault.activeId()))return;vault.thumbnail(profileId,photo.userId,photo.source,photo.revision,thumbnail);}
            }catch(Exception ignored){ }finally{synchronized(sessionLock){profilePhotoJobs.remove(key);}}
        });}catch(RejectedExecutionException ignored){profilePhotoJobs.remove(key);}
    }
    private void observeResponse(HttpUrl url,String method,String text,long epoch,String token,long started)throws Exception{
        String path=url.encodedPath();
        boolean me="GET".equals(method)&&"/v2/me".equals(path);
        boolean users="GET".equals(method)&&"/v2/account/users".equals(path);
        boolean photo=("PUT".equals(method)||"DELETE".equals(method))&&path.matches("/v2/account/users/[1-9][0-9]*/photo");
        if(!me&&!users&&!photo){
            if("GET".equals(method)&&"/v2/timer".equals(path)){
                JSONObject data=new JSONObject(text);String profileId;
                synchronized(sessionLock){if(epoch!=session||destroyed)throw new ScopeChanged();profileId=vault.activeId();TimerNotifications.observe(this,profileId,token,data,started); }
                if(data.optJSONObject("timer")!=null)runOnUiThread(()->requestTimerPermission());
            }else if(!"GET".equals(method)&&path.matches("/v2/tasks/[1-9][0-9]*(/timer)?"))TimerNotifications.refresh(this,true,null);
            return;
        }
        JSONObject data=null;try{data=new JSONObject(text);}catch(JSONException ignored){ }
        synchronized(sessionLock){
            if(epoch!=session||destroyed)throw new ScopeChanged();
            if(me&&data!=null&&validMe(data))observeMe(data,token);
            if(users&&data!=null){JSONArray list=data.optJSONArray("users");if(list!=null)for(int i=0;i<list.length();i++)registerPhoto(list.optJSONObject(i),false,epoch);}
            if(photo){
                long userId;try{userId=Long.parseLong(url.pathSegments().get(3));}catch(NumberFormatException ignored){return;}
                if("DELETE".equals(method))registerPhoto(obj("id",userId).put("photo",JSONObject.NULL),true,epoch);
                else if(data!=null){JSONObject user=data.optJSONObject("user");if(user!=null&&NativeDataPolicy.positiveId(user.opt("id"))==userId)registerPhoto(user,true,epoch);}
            }
        }
    }
    private static HttpUrl trusted(String raw){HttpUrl url=HttpUrl.get(raw);String path=url.encodedPath().toLowerCase(Locale.ROOT);if(!"https".equals(url.scheme())||!HOST.equals(url.host())||url.port()!=443||!url.username().isEmpty()||!url.password().isEmpty()||url.fragment()!=null||!path.startsWith("/v2/")||path.contains("%2f")||path.contains("%5c")||path.contains("%25")||path.contains("\\"))throw new IllegalArgumentException();return url;}
    private int nextRequestCode(){requestSequence++;if(requestSequence>60000)requestSequence=1000;return requestSequence;}
    private JSONObject readSound(String path)throws Exception{
        Uri uri=Uri.parse(path);
        if(!"content".equals(uri.getScheme()))throw new IOException();
        boolean granted=false;
        for(UriPermission permission:getContentResolver().getPersistedUriPermissions())
            if(permission.isReadPermission()&&uri.equals(permission.getUri())){granted=true;break;}
        if(!granted||!String.valueOf(getContentResolver().getType(uri)).startsWith("audio/"))throw new IOException();
        try(InputStream input=getContentResolver().openInputStream(uri);
            ByteArrayOutputStream data=new ByteArrayOutputStream()){
            if(input==null)throw new IOException();
            byte[] buf=new byte[16384];
            for(int n;(n=input.read(buf))!=-1;){
                if(data.size()+n>5242880)throw new IOException();
                data.write(buf,0,n);
            }
            return obj("audio",android.util.Base64.encodeToString(data.toByteArray(),android.util.Base64.NO_WRAP));
        }
    }
    private void pick(String id,JSONObject p,long epoch){
        final boolean multi=p.optBoolean("multiple"),photo=p.optBoolean("photo");
        runOnUiThread(()->{synchronized(sessionLock){
            if(pickerId!=null||epoch!=session||destroyed){reply(id,false,"Выбор файлов недоступен");return;}
            soundPicker=p.optBoolean("sound");pickerId=id;pickerEpoch=epoch;pickerRequest=nextRequestCode();
            Intent intent=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType(soundPicker?"audio/*":photo?"image/*":"*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE,multi).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            if(soundPicker)intent.addFlags(Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
            if(photo)intent.putExtra(Intent.EXTRA_MIME_TYPES,new String[]{"image/jpeg","image/png"});
            try{startActivityForResult(intent,pickerRequest);}catch(Exception error){pickerId=null;reply(id,false,"Не удалось открыть файлы");}
        }});
    }
    @Override protected void onActivityResult(int request,int result,Intent data){super.onActivityResult(request,result,data);
        if(request==TOKEN_AUTH_REQUEST){TokenReveal reveal=pendingReveal;pendingReveal=null;if(reveal!=null){if(result==RESULT_OK)new android.os.Handler(android.os.Looper.getMainLooper()).post(()->showToken(reveal));else reply(reveal.requestId,true,obj("revealed",false));}return;}
        synchronized(sessionLock){
        if(request==pickerRequest&&pickerId!=null&&soundPicker){
            String id=pickerId;pickerId=null;soundPicker=false;
            Uri uri=data==null?null:data.getData();
            if(result!=RESULT_OK||uri==null||pickerEpoch!=session){reply(id,true,new JSONObject());return;}
            try{
                if(!"content".equals(uri.getScheme()))throw new IOException();
                getContentResolver().takePersistableUriPermission(uri,Intent.FLAG_GRANT_READ_URI_PERMISSION);
                replyForEpoch(id,true,obj("path",uri.toString()),pickerEpoch);
            }catch(Exception e){reply(id,false,"Нет доступа к аудиофайлу");}
            return;
        }
        if(request==pickerRequest&&pickerId!=null){String id=pickerId;long epoch=pickerEpoch;pickerId=null;if(result!=RESULT_OK||data==null){reply(id,true,new JSONArray());return;}List<Uri> uris=new ArrayList<>();if(data.getClipData()!=null){for(int i=0;i<data.getClipData().getItemCount();i++)uris.add(data.getClipData().getItemAt(i).getUri());}else if(data.getData()!=null)uris.add(data.getData());pool.execute(()->{List<String> added=new ArrayList<>();try{if(uris.size()>10||epoch!=session||files.size()+uris.size()>50)throw new IOException();JSONArray out=new JSONArray();for(Uri u:uris){if(!"content".equals(u.getScheme()))throw new IOException();String name="file",mime=getContentResolver().getType(u);long size=-1;try(Cursor c=getContentResolver().query(u,new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE},null,null,null)){if(c!=null&&c.moveToFirst()){if(!c.isNull(0))name=c.getString(0);if(!c.isNull(1))size=c.getLong(1);}}if(mime==null)mime="application/octet-stream";name=safeName(name);if(size>limit(mime))throw new IOException();String handle=UUID.randomUUID().toString();synchronized(sessionLock){if(epoch!=session||files.size()+imports.size()>=50)throw new IOException();files.put(handle,new SelectedFile(u,name,mime,size));}added.add(handle);out.put(obj("id",handle).put("name",name).put("mime",mime).put("size",size));}replyForEpoch(id,true,out,epoch);}catch(Exception e){for(String handle:added)files.remove(handle);reply(id,false,"Не удалось выбрать файлы: максимум 10; изображения до 15 МБ, остальные до 100 МБ");}});}

    }}
    private static final class TokenReveal {
        final String requestId,profileId; final Scope scope;
        TokenReveal(String r,String p,Scope s){requestId=r;profileId=p;scope=s;}
    }
    private void requestTokenReveal(String id,String profile,Scope scope){
        try{
            synchronized(sessionLock){requireCurrent(scope,false);if(!foreground||pendingReveal!=null||revealDialog!=null)throw new IllegalStateException();vault.tokenFor(profile);}
            android.app.KeyguardManager km=(android.app.KeyguardManager)getSystemService(KEYGUARD_SERVICE);
            if(!km.isDeviceSecure()){reply(id,false,"Настройте PIN-код, пароль или графический ключ в Android.");return;}
            TokenReveal reveal=new TokenReveal(id,profile,scope);pendingReveal=reveal;
            if(android.os.Build.VERSION.SDK_INT>=30){
                android.hardware.biometrics.BiometricPrompt prompt=new android.hardware.biometrics.BiometricPrompt.Builder(this)
                    .setTitle("Подтверждение владельца устройства").setSubtitle("Просмотр сохранённого API-ключа")
                    .setAllowedAuthenticators(android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_STRONG|android.hardware.biometrics.BiometricManager.Authenticators.DEVICE_CREDENTIAL).build();
                prompt.authenticate(new android.os.CancellationSignal(),getMainExecutor(),new android.hardware.biometrics.BiometricPrompt.AuthenticationCallback(){
                    @Override public void onAuthenticationSucceeded(android.hardware.biometrics.BiometricPrompt.AuthenticationResult result){if(pendingReveal!=reveal)return;pendingReveal=null;showToken(reveal);}
                    @Override public void onAuthenticationError(int code,CharSequence text){if(pendingReveal!=reveal)return;pendingReveal=null;reply(id,true,obj("revealed",false));}
                });
            }else{
                Intent auth=km.createConfirmDeviceCredentialIntent("Подтверждение владельца устройства","Просмотр сохранённого API-ключа");
                if(auth==null)throw new IllegalStateException();startActivityForResult(auth,TOKEN_AUTH_REQUEST);
            }
        }catch(Exception e){pendingReveal=null;reply(id,false,"Не удалось подтвердить владельца устройства.");}
    }
    private void showToken(TokenReveal reveal){
        try{
            synchronized(sessionLock){requireCurrent(reveal.scope,false);if(!foreground||isFinishing()||destroyed){reply(reveal.requestId,true,obj("revealed",false));return;}String token=vault.tokenFor(reveal.profileId);
                android.widget.TextView value=new android.widget.TextView(this);value.setPadding(24,16,24,16);value.setTextIsSelectable(false);value.setText(token);value.setTypeface(android.graphics.Typeface.MONOSPACE);
                android.widget.ScrollView scroll=new android.widget.ScrollView(this);scroll.addView(value);
                boolean secureAlready=(getWindow().getAttributes().flags&android.view.WindowManager.LayoutParams.FLAG_SECURE)!=0;
                getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
                android.app.AlertDialog dialog=new android.app.AlertDialog.Builder(this).setTitle("API-ключ").setView(scroll)
                    .setPositiveButton("Копировать",(d,w)->{synchronized(sessionLock){try{requireCurrent(reveal.scope,false);String current=vault.tokenFor(reveal.profileId);if(!ProfilePolicy.sameToken(token,current))throw new ScopeChanged();
                        ClipboardManager cm=(ClipboardManager)getSystemService(CLIPBOARD_SERVICE);ClipData clip=ClipData.newPlainText("API-ключ Tasky",current);android.os.PersistableBundle extras=new android.os.PersistableBundle();extras.putBoolean("android.content.extra.IS_SENSITIVE",true);clip.getDescription().setExtras(extras);cm.setPrimaryClip(clip);
                        android.widget.Toast.makeText(this,"Ключ скопирован",android.widget.Toast.LENGTH_SHORT).show();}catch(Exception e){android.widget.Toast.makeText(this,"Подключение изменено",android.widget.Toast.LENGTH_SHORT).show();}}})
                    .setNegativeButton("Закрыть",null).create();
                revealDialog=dialog;dialog.setOnDismissListener(d->{value.setText("");if(revealDialog==dialog)revealDialog=null;if(!secureAlready)getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);});
                dialog.show();if(dialog.getWindow()!=null)dialog.getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
                new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(()->{if(revealDialog==dialog)dialog.dismiss();},60000);
                reply(reveal.requestId,true,obj("revealed",true));
            }
        }catch(Exception e){reply(reveal.requestId,false,"Подключение изменено или недоступно.");}
    }
    private void requestTimerPermission(){
        if(!foreground||destroyed||android.os.Build.VERSION.SDK_INT<33||checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)==android.content.pm.PackageManager.PERMISSION_GRANTED)return;
        android.content.SharedPreferences prefs=getSharedPreferences("timerNoticePermission",MODE_PRIVATE);
        if(pendingNotificationApply||prefs.getBoolean("asked",false))return;
        prefs.edit().putBoolean("asked",true).apply();pendingNotificationApply=true;
        requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},NOTIFICATION_PERMISSION_REQUEST);
    }
    private void applyNotificationSettings(){
        if(!foreground)return;
        if(DeviceNotifications.enabled(this)&&android.os.Build.VERSION.SDK_INT>=33&&checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=android.content.pm.PackageManager.PERMISSION_GRANTED){
            if(!pendingNotificationApply){pendingNotificationApply=true;requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},NOTIFICATION_PERMISSION_REQUEST);}return;
        }
        DeviceNotifications.resume(this);
    }
    @Override public void onRequestPermissionsResult(int request,String[] permissions,int[] results){super.onRequestPermissionsResult(request,permissions,results);if(exportId!=null&&request==exportRequest){finishLegacyDownload(results.length>0&&results[0]==android.content.pm.PackageManager.PERMISSION_GRANTED);return;}if(request==NOTIFICATION_PERMISSION_REQUEST){pendingNotificationApply=false;DeviceNotifications.resume(this);TimerNotifications.resume(this);}}
    // Preview only HTTPS images, without credentials on external hosts or redirects.
    // Reject local/private destinations for a link supplied by task content.
    private static boolean publicImageAddress(java.net.InetAddress a){
        if(a.isAnyLocalAddress()||a.isLoopbackAddress()||a.isLinkLocalAddress()||a.isSiteLocalAddress()||a.isMulticastAddress())return false;
        byte[] bytes=a.getAddress();int first=bytes[0]&255,second=bytes[1]&255;
        if(bytes.length==4&&(first==0||first==100&&second>=64&&second<=127||first>=224||first==169&&second==254))return false;
        if(bytes.length==16&&(first&0xfe)==0xfc)return false;
        return true;
    }
    private final OkHttpClient imageHttp=http.newBuilder().dns(host->{
        java.util.List<java.net.InetAddress> addresses=Dns.SYSTEM.lookup(host);
        for(java.net.InetAddress address:addresses)if(!publicImageAddress(address))throw new java.net.UnknownHostException("non-public image host");
        return addresses;
    }).build();
    private static boolean imageUrlAllowed(HttpUrl url){
        return url!=null&&"https".equals(url.scheme())&&url.port()==443&&url.username().isEmpty()&&url.password().isEmpty();
    }
    private static boolean taskyImageHost(HttpUrl url){return url.host().equals("tasky.online")||url.host().endsWith(".tasky.online");}
    private JSONObject previewImage(JSONObject p,Scope scope)throws Exception{
        if(p.has("local_file_id")){SelectedFile f;synchronized(sessionLock){requireCurrent(scope,false);f=files.get(p.getString("local_file_id"));}if(f==null||f.size>IMAGE_LIMIT)throw new IOException("file_limit");try(InputStream in=f.local!=null?new FileInputStream(f.local):getContentResolver().openInputStream(f.uri)){if(in==null)throw new IOException("image unavailable");return encodePreview(readLimited(in,(int)IMAGE_LIMIT),true,scope);}}
        final String token;HttpUrl url;final boolean attachment=p.has("task_id"),thumbnail=p.optBoolean("thumbnail");
        synchronized(sessionLock){requireCurrent(scope,false);token=vault.get();}
        if(attachment){long task=NativeDataPolicy.positiveId(p.opt("task_id")),file=NativeDataPolicy.positiveId(p.opt("file_id"));if(task==0||file==0||token.isEmpty())throw new IllegalArgumentException();url=trusted("https://api.tasky.online/v2/tasks/"+task+"/files/"+file);}
        else{url=HttpUrl.get(p.getString("url"));if(!imageUrlAllowed(url)||!taskyImageHost(url)&&!p.optBoolean("allowExternal"))throw new IllegalArgumentException();}
        byte[] bytes=null;
        for(int hop=0;hop<=3;hop++){
            if(!imageUrlAllowed(url))throw new IOException("invalid image URL");
            // Authentication is attached ONLY to the canonical first request.
            Request.Builder request=new Request.Builder().url(url).header("Accept","image/*, application/octet-stream").get();
            if(attachment&&hop==0)request.header("X-Api-Key",token);
            Call call=(taskyImageHost(url)?http:imageHttp).newCall(request.build());synchronized(sessionLock){requireCurrent(scope,false);activeCalls.add(call);}
            try(Response response=call.execute()){
                int code=response.code();
                if(code==301||code==302||code==303||code==307||code==308){
                    String location=response.header("Location");HttpUrl next=location==null?null:url.resolve(location);
                    if(hop==3||!imageUrlAllowed(next)||thumbnail&&!attachment&&!p.optBoolean("allowExternal")&&!taskyImageHost(next))throw new IOException("invalid image redirect");
                    url=next;continue;
                }
                if(!response.isSuccessful()||response.body()==null)throw new IOException("image unavailable");
                if(response.body().contentLength()>IMAGE_LIMIT)throw new IOException("file_limit");
                bytes=readLimited(response.body().byteStream(),(int)IMAGE_LIMIT);break;
            }finally{synchronized(sessionLock){activeCalls.remove(call);}}
        }
        if(bytes==null)throw new IOException("image unavailable");
        if(attachment&&p.optBoolean("copyOriginal")){
            synchronized(sessionLock){
                requireCurrent(scope,false);
                if(bytes.length==0||files.size()+imports.size()>=50)throw new IOException("file_limit");
                String id=UUID.randomUUID().toString(),name=safeName(p.getString("name")),mime=p.optString("mime","application/octet-stream");
                if(!mime.matches("image/[a-zA-Z0-9.+-]+"))mime="application/octet-stream";
                File tmp=File.createTempFile("tasky-import-",".tmp",getCacheDir());
                try(FileOutputStream out=new FileOutputStream(tmp)){out.write(bytes);}catch(IOException error){tmp.delete();throw error;}
                files.put(id,new SelectedFile(null,tmp,name,mime,bytes.length));
                return obj("id",id).put("name",name).put("mime",mime).put("size",bytes.length);
            }
        }
        JSONObject preview=encodePreview(bytes,thumbnail,scope);
        return p.optBoolean("resolveImage")?new JSONObject().put("image_url",url.toString()):preview;
    }
    private JSONObject encodePreview(byte[] bytes,boolean thumbnail,Scope scope)throws Exception{
        android.graphics.BitmapFactory.Options options=new android.graphics.BitmapFactory.Options();options.inJustDecodeBounds=true;android.graphics.BitmapFactory.decodeByteArray(bytes,0,bytes.length,options);
        if(options.outWidth<1||options.outHeight<1||options.outWidth>50000||options.outHeight>50000)throw new IOException("invalid image");
        int max=thumbnail?1600:3072;int sample=1;int edge=Math.max(options.outWidth,options.outHeight);
        while(edge/(sample*2)>=max || (long)(options.outWidth/sample)*(options.outHeight/sample)>16L*1024*1024)sample*=2;
        options.inSampleSize=sample;options.inJustDecodeBounds=false;android.graphics.Bitmap bitmap=android.graphics.BitmapFactory.decodeByteArray(bytes,0,bytes.length,options);if(bitmap==null)throw new IOException("invalid image");
        try(ByteArrayOutputStream out=new ByteArrayOutputStream()){
            int actual=Math.max(bitmap.getWidth(),bitmap.getHeight());
            if(actual>max){android.graphics.Bitmap resized=android.graphics.Bitmap.createScaledBitmap(bitmap,Math.max(1,Math.round(bitmap.getWidth()*(float)max/actual)),Math.max(1,Math.round(bitmap.getHeight()*(float)max/actual)),true);if(resized!=bitmap){bitmap.recycle();bitmap=resized;}}
            bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG,100,out);if(out.size()>6*1024*1024){out.reset();bitmap.compress(android.graphics.Bitmap.CompressFormat.JPEG,93,out);}if(out.size()==0||out.size()>6*1024*1024)throw new IOException("file_limit");
            String mime=out.toByteArray()[0]==(byte)0x89?"image/png":"image/jpeg";
            synchronized(sessionLock){requireCurrent(scope,false);}
            return obj("data_url","data:"+mime+";base64,"+android.util.Base64.encodeToString(out.toByteArray(),android.util.Base64.NO_WRAP));
        }finally{bitmap.recycle();}
    }
    private static String safeName(String name){String n=name.replaceAll("[\\\\/\\p{Cntrl}]","_").trim();if(n.isEmpty()||n.equals(".")||n.equals(".."))n="file";return n.length()>200?n.substring(0,200):n;}
    private static long limit(String mime){return Arrays.asList("image/jpeg","image/png","image/gif","image/webp").contains(mime.toLowerCase(Locale.ROOT))?IMAGE_LIMIT:FILE_LIMIT;}
    private RequestBody fileBody(String handle,String requiredMime,long epoch){SelectedFile f=files.get(handle);if(f==null||requiredMime!=null&&!requiredMime.equals(f.mime))throw new IllegalArgumentException();long max=limit(f.mime);return new RequestBody(){@Override public MediaType contentType(){return MediaType.parse(f.mime);}@Override public long contentLength(){return f.size;}@Override public boolean isOneShot(){return true;}@Override public void writeTo(BufferedSink sink)throws IOException{try(InputStream in=f.local!=null?new FileInputStream(f.local):getContentResolver().openInputStream(f.uri)){if(in==null)throw new IOException();byte[] b=new byte[65536];long sum=0;int n;while((n=in.read(b))!=-1){if(epoch!=session)throw new IOException();sum+=n;if(sum>max)throw new IOException("file_limit");sink.write(b,0,n);}if(f.size>=0&&sum!=f.size)throw new IOException();}}};}
    private JSONObject send(JSONObject p,long epoch,String id,String loginToken)throws Exception{
        HttpUrl url=trusted(p.getString("url"));String method=p.getString("method");if(!Arrays.asList("GET","POST","PUT","PATCH","DELETE").contains(method))throw new IllegalArgumentException();String token;synchronized(sessionLock){if(epoch!=session)throw new IOException();token=loginToken==null?vault.get():loginToken;}if(token.isEmpty())throw new IllegalArgumentException();RequestBody body=null;JSONObject b=p.optJSONObject("body");
        if(b!=null){String type=b.getString("type");if(type.equals("multipart/form-data")){MultipartBody.Builder mb=new MultipartBody.Builder().setType(MultipartBody.FORM);JSONArray fields=b.getJSONArray("fields");if(fields.length()>12)throw new IllegalArgumentException();for(int i=0;i<fields.length();i++){JSONObject f=fields.getJSONObject(i);String name=f.getString("name");if(f.has("fileId")){if(!name.equals("file")&&!name.equals("files[]"))throw new IllegalArgumentException();String handle=f.getString("fileId");SelectedFile selected=files.get(handle);if(selected==null)throw new IllegalArgumentException();mb.addFormDataPart(name,selected.name,fileBody(handle,null,epoch));}else{if(!name.equals("text")&&!name.equals("reply_id"))throw new IllegalArgumentException();mb.addFormDataPart(name,f.getString("value"));}}body=mb.build();}else if(type.equals("image/jpeg")||type.equals("image/png")){body=fileBody(b.getString("fileId"),type,epoch);}else if(type.equals("application/json")){byte[] json=b.getString("text").getBytes(StandardCharsets.UTF_8);body=new RequestBody(){@Override public MediaType contentType(){return MediaType.parse("application/json");}@Override public long contentLength(){return json.length;}@Override public boolean isOneShot(){return true;}@Override public void writeTo(BufferedSink sink)throws IOException{sink.write(json);}};}else throw new IllegalArgumentException();}
        if(body==null&&Arrays.asList("POST","PUT","PATCH").contains(method))throw new IllegalArgumentException();
        JSONObject dl=p.optJSONObject("download");
        String attachmentKey=null;
        if(dl!=null){
            if(!method.equals("GET")||!url.encodedPath().matches("/v2/tasks/[0-9]+/files/[0-9]+"))throw new IllegalArgumentException();
            synchronized(sessionLock){
                if(epoch!=session)throw new ScopeChanged();
                attachmentKey=vault.activeId()+":"+url.encodedPath();
            }
            String saved=getSharedPreferences("downloaded-files",MODE_PRIVATE).getString(attachmentKey,null);
            if(saved!=null){
                Uri uri=Uri.parse(saved);
                try(android.os.ParcelFileDescriptor descriptor=getContentResolver().openFileDescriptor(uri,"r")){
                    if(descriptor!=null){openSaved(id,uri,getContentResolver().getType(uri),epoch);return null;}
                }catch(FileNotFoundException|SecurityException ignored){}
            }
        }
        Request req=new Request.Builder().url(url).header("X-Api-Key",token).header("Accept","application/json, application/octet-stream, */*").method(method,body).build();Call call;long start=System.nanoTime();
        String commentJob=p.optString("commentJob","");
        synchronized(sessionLock){
            if(epoch!=session)throw new IOException();
            call=http.newCall(req);
            if(!commentJob.isEmpty()){
                if(!commentJob.matches("[a-f0-9]{32}")||stoppedComments.remove(commentJob)||commentCalls.containsKey(commentJob))throw new IOException();
                commentCalls.put(commentJob,call);
            }
            activeCalls.add(call);
        }
        try(Response r=call.execute()){
            if(dl!=null&&r.isSuccessful()){
                String name=safeName(dl.optString("name","tasky-file"));
                String mime=r.header("Content-Type","application/octet-stream").split(";")[0];
                if(mime.equals("application/octet-stream")){
                    String ext=name.substring(name.lastIndexOf('.')+1).toLowerCase(Locale.ROOT);
                    String inferred=MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
                    if(inferred!=null)mime=inferred;
                }
                if(android.os.Build.VERSION.SDK_INT>=29){
                    ContentValues values=new ContentValues();
                    values.put("_display_name",name);values.put("mime_type",mime);
                    values.put("relative_path",android.os.Environment.DIRECTORY_DOWNLOADS+"/mwTasky/");
                    values.put("is_pending",1);
                    Uri uri=getContentResolver().insert(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI,values);
                    if(uri==null)throw new IOException();
                    try{
                        try(OutputStream out=getContentResolver().openOutputStream(uri)){
                            if(out==null)throw new IOException();
                            copy(r.body().byteStream(),out,250L*1024*1024,epoch);
                        }
                        if(epoch!=session)throw new ScopeChanged();
                        values.clear();values.put("is_pending",0);
                        if(getContentResolver().update(uri,values,null,null)!=1)throw new IOException();
                    }catch(Exception e){getContentResolver().delete(uri,null,null);throw e;}
                    rememberDownload(attachmentKey,uri);openSaved(id,uri,mime,epoch);
                }else{
                    File tmp=File.createTempFile("tasky-download-",".tmp",getCacheDir());
                    try(OutputStream out=new FileOutputStream(tmp)){copy(r.body().byteStream(),out,250L*1024*1024,epoch);}
                    catch(Exception e){tmp.delete();throw e;}
                    prepareLegacyDownload(id,tmp,name,mime,attachmentKey,epoch);
                }
                return null;
            }
            byte[] bytes=readLimited(r.body().byteStream(),JSON_LIMIT);String text=new String(bytes,StandardCharsets.UTF_8).replace(token,"[REDACTED]");if(r.isSuccessful()&&loginToken==null)observeResponse(url,method,text,epoch,token,start);JSONObject result=obj("status",r.code()).put("ms",(System.nanoTime()-start)/1000000).put("text",text).put("retryAfter",r.header("Retry-After",""));if(r.isSuccessful()&&loginToken==null&&method.equals("GET")&&url.encodedPath().equals("/v2/me")){synchronized(sessionLock){if(epoch!=session)throw new ScopeChanged();String profileId=vault.activeId();if(profileId!=null)result.put("profileId",profileId);}}return result;
        }finally{synchronized(sessionLock){activeCalls.remove(call);if(!commentJob.isEmpty())commentCalls.remove(commentJob);}}
    }
    private void rememberDownload(String key,Uri uri){
        getSharedPreferences("downloaded-files",MODE_PRIVATE).edit().putString(key,uri.toString()).apply();
    }
    private void openSaved(String id,Uri uri,String mime,long epoch){
        runOnUiThread(()->{
            if(epoch!=session||destroyed){reply(id,false,"Подключение изменено");return;}
            boolean opened=false;
            try{
                startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(uri,mime==null?"application/octet-stream":mime)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
                opened=true;
            }catch(ActivityNotFoundException|SecurityException ignored){}
            JSONObject result=obj("saved",true);
            try{result.put("opened",opened);}catch(JSONException ignored){}
            replyForEpoch(id,true,result,epoch);
        });
    }
    private void prepareLegacyDownload(String id,File tmp,String name,String mime,String key,long epoch){
        runOnUiThread(()->{
            if(epoch!=session||destroyed||exportId!=null){tmp.delete();reply(id,false,"Сохранение недоступно");return;}
            exportId=id;exportFile=tmp;exportEpoch=epoch;exportName=name;exportMime=mime;exportKey=key;
            if(checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE)==android.content.pm.PackageManager.PERMISSION_GRANTED)finishLegacyDownload(true);
            else{exportRequest=nextRequestCode();requestPermissions(new String[]{android.Manifest.permission.WRITE_EXTERNAL_STORAGE},exportRequest);}
        });
    }
    private void finishLegacyDownload(boolean allowed){
        String id=exportId,name=exportName,mime=exportMime,key=exportKey;
        File tmp=exportFile;long epoch=exportEpoch;exportId=null;exportFile=null;
        if(!allowed){tmp.delete();reply(id,false,"Нет разрешения на запись в Загрузки");return;}
        pool.execute(()->{
            File dest=null;
            try{
                File dir=new File(android.os.Environment.getExternalStoragePublicDirectory(android.os.Environment.DIRECTORY_DOWNLOADS),"mwTasky");
                if(!dir.isDirectory()&&!dir.mkdirs()&&!dir.isDirectory())throw new IOException();
                int dot=name.lastIndexOf('.');
                String stem=dot>0?name.substring(0,dot):name,ext=dot>0?name.substring(dot):"";
                for(int n=0;;n++){
                    File candidate=new File(dir,n==0?name:stem+" ("+n+")"+ext);
                    if(candidate.createNewFile()){dest=candidate;break;}
                }
                try(InputStream in=new FileInputStream(tmp);OutputStream out=new FileOutputStream(dest)){copy(in,out,250L*1024*1024,epoch);}
                Uri uri=androidx.core.content.FileProvider.getUriForFile(this,getPackageName()+".updates",dest);
                rememberDownload(key,uri);openSaved(id,uri,mime,epoch);
            }catch(Exception error){if(dest!=null)dest.delete();reply(id,false,"Не удалось сохранить вложение");}
            finally{tmp.delete();}
        });
    }
    private void copy(InputStream in,OutputStream out,long max,long epoch)throws IOException{byte[] buffer=new byte[65536];long count=0;int n;while((n=in.read(buffer))!=-1){if(epoch!=session)throw new IOException();count+=n;if(count>max)throw new IOException("file_limit");out.write(buffer,0,n);}}
    private static byte[] readLimited(InputStream in,int max)throws IOException{try(ByteArrayOutputStream out=new ByteArrayOutputStream()){byte[] b=new byte[8192];int n;while((n=in.read(b))!=-1){if(out.size()+n>max)throw new IOException("json_limit");out.write(b,0,n);}return out.toByteArray();}}
}
