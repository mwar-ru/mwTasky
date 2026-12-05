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
    private final Map<String,SelectedFile> files = new ConcurrentHashMap<>();
    private final Set<String> profilePhotoJobs = new HashSet<>();
    private volatile String pickerId, exportId;
    private volatile long pickerEpoch, exportEpoch;
    private volatile File exportFile;
    private int requestSequence = 1000;
    private volatile int pickerRequest, exportRequest;
    private volatile boolean destroyed;
    private static final class SelectedFile {
        final Uri uri; final String name,mime; final long size;
        SelectedFile(Uri uri,String name,String mime,long size) { this.uri=uri;this.name=name;this.mime=mime;this.size=size; }
    }
    @Override public void onCreate(Bundle state) {
        super.onCreate(state); captureTaskLink(getIntent()); vault = new TokenVault(this); updater = new AppUpdater(this);
        timerHistory = new TimerHistoryStore(this, vault);
        File[] leftovers = getCacheDir().listFiles((dir,name)->name.startsWith("tasky-download-"));
        if(leftovers!=null)for(File f:leftovers)f.delete();
        boolean dark=(getResources().getConfiguration().uiMode & android.content.res.Configuration.UI_MODE_NIGHT_MASK)==android.content.res.Configuration.UI_MODE_NIGHT_YES;
        int bg=dark?Color.rgb(18,21,30):Color.rgb(244,246,250);
        getWindow().setStatusBarColor(bg);getWindow().setNavigationBarColor(bg);
        getWindow().getDecorView().setSystemUiVisibility(dark?0:View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        FrameLayout root=new FrameLayout(this);root.setBackgroundColor(bg);web=new WebView(this);web.setBackgroundColor(bg);root.addView(web,new FrameLayout.LayoutParams(-1,-1));setContentView(root);
        if(android.os.Build.VERSION.SDK_INT>=35)root.setOnApplyWindowInsetsListener((v,insets)->{android.graphics.Insets i=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());v.setPadding(i.left,i.top,i.right,i.bottom);return WindowInsets.CONSUMED;});
        WebSettings s=web.getSettings();s.setJavaScriptEnabled(true);s.setDomStorageEnabled(false);s.setAllowFileAccess(false);s.setAllowContentAccess(false);s.setAllowFileAccessFromFileURLs(false);s.setAllowUniversalAccessFromFileURLs(false);s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);s.setSupportMultipleWindows(false);s.setJavaScriptCanOpenWindowsAutomatically(false);WebView.setWebContentsDebuggingEnabled(false);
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
        super.onNewIntent(intent); setIntent(intent); captureTaskLink(intent);
        if (web != null && !destroyed) web.evaluateJavascript("if(typeof window.taskyLinkAvailable==='function'){window.taskyLinkAvailable();}", null);
    }
    @Override protected void onResume(){super.onResume();if(updater!=null)updater.onResume();if(web!=null&&!destroyed)web.evaluateJavascript("if(typeof window.taskyResume==='function'){window.taskyResume();}",null);}
    @Override protected void onPause(){if(web!=null&&!destroyed)web.evaluateJavascript("if(typeof window.taskyPersist==='function'){window.taskyPersist();}",null);if(updater!=null)updater.onPause();super.onPause();}
    @Override public void onBackPressed(){if(web!=null)web.evaluateJavascript("window.taskyBack && window.taskyBack()",v->{if(!"true".equals(v))super.onBackPressed();});else super.onBackPressed();}
    private void resetSession(){
        synchronized(sessionLock){
            session++;for(Call call:activeCalls)call.cancel();files.clear();avatars.reset();profilePhotoJobs.clear();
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
        if(error instanceof ScopeChanged)return "Подключение изменилось. Повторите действие.";
        if(error instanceof java.net.UnknownHostException)return "Нет связи с Tasky: ошибка DNS";
        if(error instanceof java.net.SocketTimeoutException||error instanceof InterruptedIOException)return "Сервер не ответил вовремя. Перед повтором изменения проверьте данные.";
        if(error instanceof javax.net.ssl.SSLException)return "Не удалось установить защищённое соединение";
        if(error instanceof IllegalArgumentException||error instanceof JSONException)return "Некорректный запрос или файл";
        if("file_limit".equals(error.getMessage()))return "Файл превышает допустимый размер";
        if("json_limit".equals(error.getMessage()))return "Ответ больше 16 МБ. Уменьшите размер страницы.";
        return "Операция не выполнена. Проверьте соединение и данные.";
    }
    private final class Bridge {
        @JavascriptInterface public void call(String id,String command,String payload){
            if(id==null||!id.matches("[0-9]{1,12}")||payload==null||payload.length()>2*1024*1024||destroyed)return;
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
                try{String url=new JSONObject(payload).getString("url");if(!TaskLinkPolicy.webUrl(url))throw new IllegalArgumentException();
                    runOnUiThread(()->{try{startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(url)));reply(id,true,obj("done",true));}catch(Exception e){reply(id,false,"Не удалось открыть ссылку");}});
                }catch(Exception e){reply(id,false,"Недопустимая ссылка");}return;
            }
            if("updates".equals(command)){runOnUiThread(()->updater.check(true));reply(id,true,obj("done",true));return;}
            final Scope scope;
            try{scope=captureScope();}catch(Exception error){reply(id,false,bridgeError(error));return;}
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
                    if(Arrays.asList("send","timerHistory","uiState","pick","release","logout","copy").contains(command)){
                        synchronized(sessionLock){requireCurrent(scope,false);expectedProfile(command,p,scope);}
                    }
                    switch(command){
                        case "updates":runOnUiThread(()->updater.check(true));reply(id,true,obj("done",true));break;
                        case "boot":replyForEpoch(id,true,vault.snapshot(),scope.epoch);break;
                        case "login":authenticate(id,p.getString("token").trim(),null,scope);break;
                        case "profiles":profiles(id,p,scope);break;
                        case "logout":{
                            long epoch;
                            synchronized(sessionLock){requireCurrent(scope,false);vault.deactivate();resetSession();epoch=session;}
                            replyForEpoch(id,true,obj("done",true),epoch);break;
                        }
                        case "timerHistory":replyForScope(id,true,timerHistory(p,scope),scope);break;
                        case "uiState":replyForScope(id,true,uiState(p,scope),scope);break;
                        case "send":{
                            JSONObject response=send(p,scope.epoch,id,null);
                            if(response!=null)replyForEpoch(id,true,response,scope.epoch);
                            break;
                        }
                        case "pick":pick(id,p,scope.epoch);break;
                        case "release":{
                            synchronized(sessionLock){requireCurrent(scope,false);JSONArray ids=p.optJSONArray("ids");if(ids!=null)for(int i=0;i<ids.length();i++)files.remove(ids.getString(i));}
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
        if("switch".equals(action)){
            String token;synchronized(sessionLock){requireCurrent(scope,false);token=vault.tokenFor(profileId);}
            authenticate(id,token,profileId,scope);return;
        }
        if("remove".equals(action)){
            JSONObject result;long epoch;
            synchronized(sessionLock){requireCurrent(scope,false);if(vault.remove(profileId))resetSession();result=vault.snapshot();epoch=session;}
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
                resetSession();timerHistory.activate(activation.id);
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
            profileId=activation.id;if(activation.migratedHistory)timerHistory.forgetLegacy(accountId,userId);
        }else{
            if(!vault.identityMatches(profileId,data)){
                vault.deactivate();resetSession();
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
    private void observeResponse(HttpUrl url,String method,String text,long epoch,String token)throws Exception{
        String path=url.encodedPath();
        boolean me="GET".equals(method)&&"/v2/me".equals(path);
        boolean users="GET".equals(method)&&"/v2/account/users".equals(path);
        boolean photo=("PUT".equals(method)||"DELETE".equals(method))&&path.matches("/v2/account/users/[1-9][0-9]*/photo");
        if(!me&&!users&&!photo)return;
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
    private void pick(String id,JSONObject p,long epoch){
        final boolean multi=p.optBoolean("multiple"),photo=p.optBoolean("photo");
        runOnUiThread(()->{synchronized(sessionLock){
            if(pickerId!=null||epoch!=session||destroyed){reply(id,false,"Выбор файлов недоступен");return;}
            pickerId=id;pickerEpoch=epoch;pickerRequest=nextRequestCode();
            Intent intent=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType(photo?"image/*":"*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE,multi).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            if(photo)intent.putExtra(Intent.EXTRA_MIME_TYPES,new String[]{"image/jpeg","image/png"});
            try{startActivityForResult(intent,pickerRequest);}catch(Exception error){pickerId=null;reply(id,false,"Не удалось открыть файлы");}
        }});
    }
    @Override protected void onActivityResult(int request,int result,Intent data){super.onActivityResult(request,result,data);synchronized(sessionLock){
        if(request==pickerRequest&&pickerId!=null){String id=pickerId;long epoch=pickerEpoch;pickerId=null;if(result!=RESULT_OK||data==null){reply(id,true,new JSONArray());return;}List<Uri> uris=new ArrayList<>();if(data.getClipData()!=null){for(int i=0;i<data.getClipData().getItemCount();i++)uris.add(data.getClipData().getItemAt(i).getUri());}else if(data.getData()!=null)uris.add(data.getData());pool.execute(()->{List<String> added=new ArrayList<>();try{if(uris.size()>10||epoch!=session||files.size()+uris.size()>50)throw new IOException();JSONArray out=new JSONArray();for(Uri u:uris){if(!"content".equals(u.getScheme()))throw new IOException();String name="file",mime=getContentResolver().getType(u);long size=-1;try(Cursor c=getContentResolver().query(u,new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE},null,null,null)){if(c!=null&&c.moveToFirst()){if(!c.isNull(0))name=c.getString(0);if(!c.isNull(1))size=c.getLong(1);}}if(mime==null)mime="application/octet-stream";name=safeName(name);if(size>limit(mime))throw new IOException();String handle=UUID.randomUUID().toString();synchronized(sessionLock){if(epoch!=session)throw new IOException();files.put(handle,new SelectedFile(u,name,mime,size));}added.add(handle);out.put(obj("id",handle).put("name",name).put("mime",mime).put("size",size));}replyForEpoch(id,true,out,epoch);}catch(Exception e){for(String handle:added)files.remove(handle);reply(id,false,"Не удалось выбрать файлы: максимум 10; изображения до 15 МБ, остальные до 100 МБ");}});}
        if(request==exportRequest&&exportId!=null){String id=exportId;File tmp=exportFile;long epoch=exportEpoch;exportId=null;exportFile=null;if(result!=RESULT_OK||data==null||data.getData()==null||epoch!=session){tmp.delete();reply(id,true,obj("saved",false));return;}Uri dest=data.getData();pool.execute(()->{try(InputStream in=new FileInputStream(tmp);OutputStream out=getContentResolver().openOutputStream(dest,"w")){if(out==null)throw new IOException();copy(in,out,Long.MAX_VALUE,epoch);replyForEpoch(id,true,obj("saved",true),epoch);}catch(Exception e){reply(id,false,"Не удалось сохранить файл полностью");}finally{tmp.delete();}});}
    }}
    private static String safeName(String name){String n=name.replaceAll("[\\\\/\\p{Cntrl}]","_").trim();if(n.isEmpty()||n.equals(".")||n.equals(".."))n="file";return n.length()>200?n.substring(0,200):n;}
    private static long limit(String mime){return Arrays.asList("image/jpeg","image/png","image/gif","image/webp").contains(mime.toLowerCase(Locale.ROOT))?IMAGE_LIMIT:FILE_LIMIT;}
    private RequestBody fileBody(String handle,String requiredMime,long epoch){SelectedFile f=files.get(handle);if(f==null||requiredMime!=null&&!requiredMime.equals(f.mime))throw new IllegalArgumentException();long max=limit(f.mime);return new RequestBody(){@Override public MediaType contentType(){return MediaType.parse(f.mime);}@Override public long contentLength(){return f.size;}@Override public boolean isOneShot(){return true;}@Override public void writeTo(BufferedSink sink)throws IOException{try(InputStream in=getContentResolver().openInputStream(f.uri)){if(in==null)throw new IOException();byte[] b=new byte[65536];long sum=0;int n;while((n=in.read(b))!=-1){if(epoch!=session)throw new IOException();sum+=n;if(sum>max)throw new IOException("file_limit");sink.write(b,0,n);}if(f.size>=0&&sum!=f.size)throw new IOException();}}};}
    private JSONObject send(JSONObject p,long epoch,String id,String loginToken)throws Exception{
        HttpUrl url=trusted(p.getString("url"));String method=p.getString("method");if(!Arrays.asList("GET","POST","PUT","PATCH","DELETE").contains(method))throw new IllegalArgumentException();String token;synchronized(sessionLock){if(epoch!=session)throw new IOException();token=loginToken==null?vault.get():loginToken;}if(token.isEmpty())throw new IllegalArgumentException();RequestBody body=null;JSONObject b=p.optJSONObject("body");
        if(b!=null){String type=b.getString("type");if(type.equals("multipart/form-data")){MultipartBody.Builder mb=new MultipartBody.Builder().setType(MultipartBody.FORM);JSONArray fields=b.getJSONArray("fields");if(fields.length()>12)throw new IllegalArgumentException();for(int i=0;i<fields.length();i++){JSONObject f=fields.getJSONObject(i);String name=f.getString("name");if(f.has("fileId")){if(!name.equals("file")&&!name.equals("files[]"))throw new IllegalArgumentException();String handle=f.getString("fileId");SelectedFile selected=files.get(handle);if(selected==null)throw new IllegalArgumentException();mb.addFormDataPart(name,selected.name,fileBody(handle,null,epoch));}else{if(!name.equals("text")&&!name.equals("reply_id"))throw new IllegalArgumentException();mb.addFormDataPart(name,f.getString("value"));}}body=mb.build();}else if(type.equals("image/jpeg")||type.equals("image/png")){body=fileBody(b.getString("fileId"),type,epoch);}else if(type.equals("application/json")){byte[] json=b.getString("text").getBytes(StandardCharsets.UTF_8);body=new RequestBody(){@Override public MediaType contentType(){return MediaType.parse("application/json");}@Override public long contentLength(){return json.length;}@Override public boolean isOneShot(){return true;}@Override public void writeTo(BufferedSink sink)throws IOException{sink.write(json);}};}else throw new IllegalArgumentException();}
        if(body==null&&Arrays.asList("POST","PUT","PATCH").contains(method))throw new IllegalArgumentException();
        Request req=new Request.Builder().url(url).header("X-Api-Key",token).header("Accept","application/json, application/octet-stream, */*").method(method,body).build();Call call;long start=System.nanoTime();synchronized(sessionLock){if(epoch!=session)throw new IOException();call=http.newCall(req);activeCalls.add(call);}try(Response r=call.execute()){
            JSONObject dl=p.optJSONObject("download");if(dl!=null&&r.isSuccessful()&&method.equals("GET")){if(!url.encodedPath().matches("/v2/tasks/[0-9]+/files/[0-9]+"))throw new IllegalArgumentException();File tmp=File.createTempFile("tasky-download-",".tmp",getCacheDir());try(InputStream in=r.body().byteStream();OutputStream out=new FileOutputStream(tmp)){copy(in,out,250L*1024*1024,epoch);}catch(Exception e){tmp.delete();throw e;}String mime=r.header("Content-Type","application/octet-stream").split(";")[0];showSave(id,tmp,safeName(dl.optString("name","tasky-file")),mime,epoch);return null;}
            byte[] bytes=readLimited(r.body().byteStream(),JSON_LIMIT);String text=new String(bytes,StandardCharsets.UTF_8).replace(token,"[REDACTED]");if(r.isSuccessful()&&loginToken==null)observeResponse(url,method,text,epoch,token);JSONObject result=obj("status",r.code()).put("ms",(System.nanoTime()-start)/1000000).put("text",text).put("retryAfter",r.header("Retry-After",""));if(r.isSuccessful()&&loginToken==null&&method.equals("GET")&&url.encodedPath().equals("/v2/me")){synchronized(sessionLock){if(epoch!=session)throw new ScopeChanged();String profileId=vault.activeId();if(profileId!=null)result.put("profileId",profileId);}}return result;
        }finally{synchronized(sessionLock){activeCalls.remove(call);}}
    }
    private void showSave(String id,File tmp,String name,String mime,long epoch){
        runOnUiThread(()->{synchronized(sessionLock){
            if(exportId!=null||epoch!=session||destroyed){tmp.delete();reply(id,false,"Сохранение недоступно");return;}
            exportId=id;exportEpoch=epoch;exportFile=tmp;exportRequest=nextRequestCode();
            Intent intent=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType(mime).putExtra(Intent.EXTRA_TITLE,name);
            try{startActivityForResult(intent,exportRequest);}catch(Exception error){tmp.delete();exportId=null;exportFile=null;reply(id,false,"Не удалось открыть сохранение файла");}
        }});
    }
    private void copy(InputStream in,OutputStream out,long max,long epoch)throws IOException{byte[] buffer=new byte[65536];long count=0;int n;while((n=in.read(buffer))!=-1){if(epoch!=session)throw new IOException();count+=n;if(count>max)throw new IOException("file_limit");out.write(buffer,0,n);}}
    private static byte[] readLimited(InputStream in,int max)throws IOException{try(ByteArrayOutputStream out=new ByteArrayOutputStream()){byte[] b=new byte[8192];int n;while((n=in.read(b))!=-1){if(out.size()+n>max)throw new IOException("json_limit");out.write(b,0,n);}return out.toByteArray();}}
}
