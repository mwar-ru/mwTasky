package online.tasky.client;

import android.app.*;
import android.app.job.*;
import android.content.*;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import org.json.*;
import okhttp3.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;

/** Read-only Tasky feed; settings, delivery cursor and dismissed items are local to the active profile. */
final class DeviceNotifications {
    static final int NOTICE_ID=7301, SERVICE_ID=7302, JOB_ID=7303;
    static final String CHANNEL="tasky_events", SERVICE_CHANNEL="tasky_polling";
    static final ExecutorService EXECUTOR=Executors.newSingleThreadExecutor();
    private static final Object LOCK=new Object();
    private static final AtomicBoolean POLLING=new AtomicBoolean();
    private static final String[] TYPES={"comments","mentions","joined","stage","tasks","other"};
    private static final OkHttpClient HTTP=new OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
        .connectTimeout(12,TimeUnit.SECONDS).readTimeout(20,TimeUnit.SECONDS).callTimeout(30,TimeUnit.SECONDS).retryOnConnectionFailure(false).build();
    private static volatile long nextAllowed=0;
    private static volatile String scheduledKey="";
    private DeviceNotifications(){}
    static JSONObject settings(JSONObject state)throws JSONException{
        JSONObject input=state.optJSONObject("settings"), out=new JSONObject();if(input==null)input=new JSONObject();
        JSONArray old=input.optJSONArray("types"),types=new JSONArray();
        for(String t:TYPES){boolean selected=old==null; if(old!=null)for(int i=0;i<old.length();i++)if(t.equals(old.optString(i))||(input.optInt("typeVersion")<2&&("joined".equals(t)||"stage".equals(t))&&"tasks".equals(old.optString(i))))selected=true;if(selected)types.put(t);}
        return out.put("typeVersion",2).put("enabled",input.optBoolean("enabled",false)).put("fast",input.optBoolean("fast",false))
            .put("unreadOnly",true)
            .put("seconds",Math.max(30,Math.min(3600,input.optInt("seconds",900)))).put("types",types).put("schedule",schedule(input.optJSONObject("schedule")));
    }
    private static int bounded(JSONObject input,String name,int min,int max,int fallback){int n=input.optInt(name,fallback);return n>=min&&n<=max?n:fallback;}
    private static JSONObject schedule(JSONObject input)throws JSONException{
        if(input==null)input=new JSONObject();String mode=input.optString("mode","always");if(!Arrays.asList("always","week","cycle").contains(mode))mode="always";
        JSONArray old=input.optJSONArray("days"),days=new JSONArray();for(int n=1;n<=7;n++){boolean selected=old==null&&n<=5;if(old!=null)for(int i=0;i<old.length();i++)if(old.optInt(i)==n)selected=true;if(selected)days.put(n);}
        LocalDate anchor;try{anchor=LocalDate.parse(input.optString("anchor"));if(anchor.getYear()<1||anchor.getYear()>9999)throw new IllegalArgumentException();}catch(Exception e){anchor=LocalDate.now();}
        return new JSONObject().put("mode",mode).put("start",bounded(input,"start",0,1439,480)).put("end",bounded(input,"end",0,1439,900)).put("days",days).put("work",bounded(input,"work",1,365,2)).put("rest",bounded(input,"rest",1,365,2)).put("anchor",anchor.toString());
    }
    private static boolean allowed(JSONObject cfg)throws JSONException{
        JSONObject s=cfg.getJSONObject("schedule");int mask=0;JSONArray days=s.getJSONArray("days");for(int i=0;i<days.length();i++)mask|=1<<(days.getInt(i)-1);
        return NotificationSchedule.allowed(s.getString("mode"),s.getInt("start"),s.getInt("end"),mask,s.getInt("work"),s.getInt("rest"),LocalDate.parse(s.getString("anchor")),LocalDateTime.now());
    }
    private static boolean unannounced(JSONObject data){
        long through=data.optLong("alertedSequence",data.optLong("sequence"));if(data.optLong("overflowThrough")>through)return true;JSONArray events=data.optJSONArray("pending");if(events!=null)for(int i=0;i<events.length();i++){JSONObject e=events.optJSONObject(i);if(e!=null&&e.optLong("seq")>through)return true;}return false;
    }
    private static String active(Context c)throws Exception{return TokenVault.shared(c).activeId();}
    private static JSONObject state(Context c,String id)throws Exception{return TokenVault.shared(c).extra(id,"deviceFeed");}
    private static void save(Context c,String id,JSONObject data)throws Exception{TokenVault.shared(c).extra(id,"deviceFeed",data);}
    static boolean enabled(Context c){try{String id=active(c);return id!=null&&settings(state(c,id)).optBoolean("enabled");}catch(Exception e){return false;}}
    static boolean fast(Context c){try{String id=active(c);JSONObject s=settings(state(c,id));return id!=null&&s.optBoolean("enabled")&&s.optBoolean("fast")&&permitted(c);}catch(Exception e){return false;}}
    static int seconds(Context c){try{return settings(state(c,active(c))).optInt("seconds",900);}catch(Exception e){return 900;}}
    static boolean permitted(Context c){
        if(Build.VERSION.SDK_INT>=33&&c.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=android.content.pm.PackageManager.PERMISSION_GRANTED)return false;
        NotificationManager m=c.getSystemService(NotificationManager.class);if(!m.areNotificationsEnabled())return false;
        NotificationChannel ch=m.getNotificationChannel(CHANNEL);return ch==null||ch.getImportance()!=NotificationManager.IMPORTANCE_NONE;
    }
    static void channels(Context c){NotificationManager m=c.getSystemService(NotificationManager.class);
        NotificationChannel events=new NotificationChannel(CHANNEL,"События Tasky",NotificationManager.IMPORTANCE_DEFAULT);events.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);m.createNotificationChannel(events);
        m.createNotificationChannel(new NotificationChannel(SERVICE_CHANNEL,"Фоновое обновление Tasky",NotificationManager.IMPORTANCE_LOW));}
    static JSONObject command(Context c,String id,JSONObject request)throws Exception{
        synchronized(LOCK){if(id==null||!id.equals(active(c)))throw new IllegalArgumentException();
            JSONObject data=state(c,id);String action=request.optString("action");
            if("localReads".equals(action))return new JSONObject().put("ids",new JSONArray(readIds(c,id)));
            if("markRead".equals(action)){
                JSONArray ids=request.getJSONArray("ids");
                if(ids.length()>500)throw new IllegalArgumentException();
                Set<String> read=new HashSet<>(readIds(c,id));
                for(int i=0;i<ids.length();i++){
                    String eventId=ids.getString(i);
                    if(eventId.isEmpty()||eventId.length()>128)throw new IllegalArgumentException();
                    read.add(eventId);
                }
                if(!readStore(c).edit().putStringSet(id,read).commit())throw new IOException("Cannot save read status");
                JSONArray pending=data.optJSONArray("pending");
                if(pending!=null){
                    int before=pending.length();
                    for(int i=before-1;i>=0;i--)if(read.contains(pending.getJSONObject(i).optString("id")))pending.remove(i);
                    if(before!=pending.length()){
                        save(c,id,data);
                        if(pending.length()==0)c.getSystemService(NotificationManager.class).cancel(NOTICE_ID);
                    }
                }
                return new JSONObject().put("ok",true);
            }
            if("write".equals(action)){
                JSONObject input=request.getJSONObject("settings"),config=settings(new JSONObject().put("settings",input));
                JSONObject before=settings(data);boolean wasEnabled=before.optBoolean("enabled");data.put("settings",config);
                // Enabling starts a fresh baseline; disabled periods are not replayed. Keep already delivered events until dismissed.
                if(!wasEnabled&&config.optBoolean("enabled")){data.remove("watermark");data.remove("atWatermark");data.put("baseline",false);}
                data.put("configVersion",data.optLong("configVersion")+1);save(c,id,data);nextAllowed=0;
                if(!config.optBoolean("enabled"))c.getSystemService(NotificationManager.class).cancel(NOTICE_ID);
            }else if(!"read".equals(action))throw new IllegalArgumentException();
            return new JSONObject().put("settings",settings(data)).put("pending",data.optJSONArray("pending")==null?new JSONArray():data.optJSONArray("pending"))
                .put("overflow",data.optInt("overflow",0)).put("lastPoll",data.optString("lastPoll", ""))
                .put("error",data.optString("error", "")).put("fastRunning",FeedPollingService.running).put("permission",permitted(c));
        }
    }
    static void resume(Context context){
        Context c=context.getApplicationContext();channels(c);
        try{
            String id=active(c);if(id==null||!enabled(c)||!permitted(c)){stop(c);return;}
            JSONObject cfg=settings(state(c,id));int period=Math.max(900,cfg.getInt("seconds"));
            JobScheduler scheduler=c.getSystemService(JobScheduler.class);String key=id+":"+period;
            if(!key.equals(scheduledKey)||scheduler.getPendingJob(JOB_ID)==null){
                JobInfo job=new JobInfo.Builder(JOB_ID,new ComponentName(c,FeedPollingJob.class)).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setPeriodic(period*1000L).setPersisted(true).build();scheduler.schedule(job);scheduledKey=key;
            }
            if(cfg.getBoolean("fast")){
                if(!FeedPollingService.running)try{c.startForegroundService(new Intent(c,FeedPollingService.class));}catch(RuntimeException ignored){}
            }else c.stopService(new Intent(c,FeedPollingService.class));
            EXECUTOR.execute(()->{try{if(id.equals(active(c))&&enabled(c)&&permitted(c)){poll(c);}}catch(Exception ignored){}});
        }catch(Exception ignored){stop(c);}
    }
    private static void stop(Context c){c.stopService(new Intent(c,FeedPollingService.class));c.getSystemService(JobScheduler.class).cancel(JOB_ID);scheduledKey="";c.getSystemService(NotificationManager.class).cancel(NOTICE_ID);}
    static void profileChanged(Context c){Context app=c.getApplicationContext();TimerNotifications.profileChanged(app);new Handler(Looper.getMainLooper()).post(()->{app.getSystemService(NotificationManager.class).cancel(NOTICE_ID);app.getSystemService(JobScheduler.class).cancel(JOB_ID);scheduledKey="";nextAllowed=0;resume(app);});}
    static void remove(Context c,String id){
        synchronized(LOCK){readStore(c).edit().remove(id).apply();}
    }
    // Only opaque notification IDs, scoped to this installation and profile.
    private static SharedPreferences readStore(Context c){
        return c.getSharedPreferences("tasky_local_read_ids",Context.MODE_PRIVATE);
    }
    private static Set<String> readIds(Context c,String id){
        return readStore(c).getStringSet(id,Collections.emptySet());
    }
    private static JSONObject get(String token,String path,HttpUrl url)throws Exception{
        if(url==null)url=HttpUrl.get("https://api.tasky.online/v2"+path);
        if(!"api.tasky.online".equals(url.host())||!"https".equals(url.scheme())||url.port()!=443||!url.encodedPath().startsWith("/v2/"))throw new IOException();
        try(Response r=HTTP.newCall(new Request.Builder().url(url).header("X-Api-Key",token).get().build()).execute()){
            if(r.code()==429){int delay=60;try{delay=Math.max(30,Math.min(3600,Integer.parseInt(r.header("Retry-After","60"))));}catch(Exception ignored){}nextAllowed=System.currentTimeMillis()+delay*1000L;throw new IOException("Сервис ограничил частоту запросов");}
            if(r.code()==401||r.code()==403)throw new IOException("Ключ недействителен или нет права notifications:read");
            if(!r.isSuccessful()||r.body()==null)throw new IOException("Не удалось обновить ленту (HTTP "+r.code()+")");
            try(InputStream in=r.body().byteStream();ByteArrayOutputStream out=new ByteArrayOutputStream()){
                byte[] buf=new byte[8192];int n;while((n=in.read(buf))!=-1){if(out.size()+n>8*1024*1024)throw new IOException("Слишком большой ответ ленты");out.write(buf,0,n);}
                return new JSONObject(new String(out.toByteArray(),StandardCharsets.UTF_8).replace(token,"[REDACTED]"));
            }
        }
    }
    private static String limit(String value,int max){return value.length()>max?value.substring(0,max):value;}
    private static Object firstValue(JSONObject data,String... keys){
        for(String key:keys)if(!data.isNull(key))return data.opt(key);
        return null;
    }
    private static long numberId(Object value){
        try{return Long.parseLong(String.valueOf(value));}catch(NumberFormatException ignored){return 0;}
    }
    private static boolean includesMe(Object value,long me){
        JSONArray list=value instanceof JSONArray?(JSONArray)value:null;
        for(int i=0;i<(list==null?1:list.length());i++){
            Object v=list==null?value:list.opt(i);
            if(v instanceof JSONObject){
                JSONObject person=(JSONObject)v;
                v=firstValue(person,"user_id","id");
                if(v==null&&person.optJSONObject("user")!=null)v=person.optJSONObject("user").opt("id");
            }
            if(me>0&&numberId(v)==me)return true;
        }
        return false;
    }
    private static Map<Long,Long> stageMap(Object values,long common){
        Map<Long,Long> map=new HashMap<>();
        JSONArray list=values instanceof JSONArray?(JSONArray)values:null;
        for(int i=0;i<(list==null?1:list.length());i++){
            Object raw=list==null?values:list.opt(i);
            if(!(raw instanceof JSONObject))continue;
            JSONObject p=(JSONObject)raw,project=p.optJSONObject("project"),stage=p.optJSONObject("stage");
            long pid=p.optLong("project_id",project==null?p.optLong("id",common):project.optLong("id",common));
            long sid=p.optLong("stage_id",stage==null?0:stage.optLong("id"));
            if(pid>0&&sid>0)map.put(pid,sid);
        }
        return map;
    }
    private static String category(JSONObject e,long me){
        String type=e.optString("type").replaceFirst("^task_","");
        JSONObject d=e.optJSONObject("data");if(d==null)d=new JSONObject();
        if(type.matches("project_moved|project_move|stage_changed|stage_moved|project_stage_changed|moved_in_project")){
            Object a=firstValue(d,"old_stage_id","from_stage_id","old_id"),b=firstValue(d,"new_stage_id","to_stage_id","new_id");
            if(a==null||b==null||!a.toString().equals(b.toString()))return "stage";
        }
        if(type.equals("projects_changed")){
            long common=d.optLong("project_id");
            Map<Long,Long> old=stageMap(firstValue(d,"old_val","from"),common);
            for(Map.Entry<Long,Long> n:stageMap(firstValue(d,"new_val","to"),common).entrySet())
                if(old.containsKey(n.getKey())&&!n.getValue().equals(old.get(n.getKey())))return "stage";
        }
        if(me>0&&type.matches("(coworkers?|members?|participants?)_(attach|add|added|changed)")){
            Object added=firstValue(d,"added","add","added_ids","coworkers_added","coworkers_add","added_user_ids");
            Object before=firstValue(d,"old_val","old_ids","old_coworkers","old","from");
            if(added==null&&!includesMe(before,me)&&(!type.endsWith("_changed")||before!=null))
                added=firstValue(d,"new_val","new_ids","new_coworkers","new","to","users","user_ids","coworkers","coworker_ids","coworkers_ids","participants","members","ids","coworker_id","user_id","new_id","user");
            if(includesMe(added,me))return "joined";
        }
        return generalCategory(e);
    }
    private static String generalCategory(JSONObject e){String type=e.optString("type");if(type.contains("mention"))return "mentions";if(type.contains("comment"))return "comments";if(type.startsWith("task_")||type.contains("status")||type.contains("resp"))return "tasks";return "other";}
    private static boolean accepted(JSONObject cfg,JSONObject e,long me){JSONArray a=cfg.optJSONArray("types");String cat=category(e,me);if(a!=null)for(int i=0;i<a.length();i++)if(cat.equals(a.optString(i)))return true;return false;}
    private static String comment(JSONObject e){
        if(!e.optString("type").contains("comment")&&!e.optString("type").contains("mention"))return "";
        JSONObject data=e.optJSONObject("data");if(data==null)return "";
        for(String field:new String[]{"text","comment_text","body_markdown","body","comment"}){
            Object value=data.opt(field);if(value instanceof String&&!((String)value).isEmpty())return limit((String)value,8000);
            if(value instanceof JSONObject){String text=((JSONObject)value).optString("text");if(!text.isEmpty())return limit(text,8000);}
        }return "";
    }
    private static String commentId(JSONObject e){JSONObject data=e.optJSONObject("data");if(data==null)return "";String id=data.optString("comment_id");JSONObject comment=data.optJSONObject("comment");if(id.isEmpty()&&comment!=null)id=comment.optString("id");return id.matches("[0-9a-f]{24}")?id:"";}
    private static String title(JSONObject e,long me){String kind=category(e,me);if("joined".equals(kind))return "Вас добавили в участники";if("stage".equals(kind))return "Изменён этап проекта";String title=e.optString("title");return title.isEmpty()?e.optString("type","Событие"):title;}
    private static final class Feed {
        final Map<String,JSONObject> fresh=new LinkedHashMap<>();final Map<Long,String> taskNames=new HashMap<>();
        final Map<String,Boolean> unread=new HashMap<>();
        final Set<String> atWatermark=new LinkedHashSet<>();String watermark="";
    }
    private static Feed scan(Context c,String id,String token,JSONObject old,boolean verifyPending)throws Exception{
        Feed feed=new Feed();boolean baseline=!old.optBoolean("baseline");String prior=old.optString("watermark","");feed.watermark=prior;
        String since=prior;boolean recheck=false;
        JSONArray pending=old.optJSONArray("pending");long through=old.optLong("alertedSequence",old.optLong("sequence"));
        if(verifyPending&&pending!=null)for(int i=0;i<pending.length();i++){
            JSONObject item=pending.getJSONObject(i);
            if(item.optLong("seq")<=through)continue;
            String date=item.getString("date");
            if(since.isEmpty()||date.compareTo(since)<0)since=date;
            recheck=true;
        }
        Set<String> seenAt=new HashSet<>();JSONArray prev=old.optJSONArray("atWatermark");if(prev!=null)for(int i=0;i<prev.length();i++)seenAt.add(prev.optString(i));feed.atWatermark.addAll(seenAt);
        for(String cat:new String[]{"active","archive"}){
            String cursor=null;boolean useDate=!since.isEmpty()&&(!baseline||recheck);Set<String> cursors=new HashSet<>();
            for(int page=0;;page++){
                if(!id.equals(active(c)))throw new IOException("Подключение изменено");
                if(page>=100)throw new IOException("Слишком много новых событий; курсор сохранён, повторите проверку");
                HttpUrl.Builder u=HttpUrl.get("https://api.tasky.online/v2/notifications").newBuilder().addQueryParameter("category",cat).addQueryParameter("limit","20");
                if(useDate)u.addQueryParameter("created_from",since);if(cursor!=null)u.addQueryParameter("before_id",cursor);
                JSONObject result;try{result=get(token,"",u.build());}catch(IOException ex){if(!String.valueOf(ex.getMessage()).contains("HTTP 422")||!useDate)throw ex;useDate=false;result=get(token,"",u.removeAllQueryParameters("created_from").build());}JSONArray events=result.optJSONArray("events");if(events==null)throw new IOException("Некорректный ответ ленты");
                JSONObject linked=result.optJSONObject("linked");JSONArray tasks=linked==null?null:linked.optJSONArray("tasks");if(tasks!=null)for(int i=0;i<tasks.length();i++){JSONObject t=tasks.optJSONObject(i);if(t!=null)feed.taskNames.put(t.optLong("id"),limit(t.optString("title"),300));}
                boolean reached=false;
                for(int i=0;i<events.length();i++){
                    JSONObject event=events.getJSONObject(i);String eid=event.optString("id"),date=event.optString("date");
                    if(eid.isEmpty()||eid.length()>128||!date.matches("[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}"))throw new IOException("Неизвестный формат события");
                    if(date.compareTo(feed.watermark)>0){feed.watermark=date;feed.atWatermark.clear();}if(date.equals(feed.watermark))feed.atWatermark.add(eid);
                    if(!since.isEmpty()&&date.compareTo(since)<0){reached=true;break;}
                    Object read=event.opt("readed");
                    boolean unread="0".equals(read)||(read instanceof Number&&((Number)read).doubleValue()==0);
                    feed.unread.put(eid,unread&&!Boolean.FALSE.equals(feed.unread.get(eid)));
                    if(!baseline&&(date.compareTo(prior)>0||date.equals(prior)&&!seenAt.contains(eid)))feed.fresh.put(eid,event);
                }
                cursor=result.isNull("next_before_id")?null:result.optString("next_before_id",null);
                // Baseline must include every event tied with the latest timestamp (even across page boundary).
                if(baseline&&!recheck&&events.length()>0&&!events.getJSONObject(events.length()-1).optString("date").equals(feed.watermark))break;
                if(reached||cursor==null||cursor.isEmpty()||events.length()==0)break;
                if(!cursors.add(cursor))throw new IOException("Сервис повторил страницу ленты");
            }
        }return feed;
    }
    static void poll(Context context){
        Context c=context.getApplicationContext();if(!POLLING.compareAndSet(false,true))return;String id=null;long version=-1;
        try{
            if(!enabled(c)||!permitted(c)||System.currentTimeMillis()<nextAllowed)return;
            id=active(c);if(id==null)return;JSONObject old=state(c,id),cfg=settings(old);version=old.optLong("configVersion");
            long now=System.currentTimeMillis();if(now-old.optLong("attemptAt",0)<cfg.optInt("seconds",900)*1000L)return;
            synchronized(LOCK){JSONObject latest=state(c,id);if(!id.equals(active(c))||latest.optLong("configVersion")!=version)return;latest.put("attemptAt",now);save(c,id,latest);}
            String token=TokenVault.shared(c).tokenFor(id);
            JSONObject identity=get(token,"/me",null);if(!TokenVault.shared(c).identityMatches(id,identity))throw new IOException("Владелец ключа изменился; откройте приложение");
            JSONArray scopes=identity.getJSONObject("apikey").optJSONArray("scopes");boolean allowed=false,usersAllowed=false,commentsAllowed=false,tasksAllowed=false;
            if(scopes!=null)for(int i=0;i<scopes.length();i++){String scope=scopes.optString(i);if("notifications:read".equals(scope))allowed=true;if("account:read".equals(scope))usersAllowed=true;if("comments:read".equals(scope))commentsAllowed=true;if("tasks:read".equals(scope))tasksAllowed=true;}
            if(!allowed){nextAllowed=System.currentTimeMillis()+900000;throw new IOException("Ключу не хватает notifications:read");}
            boolean verifyPending=allowed(cfg);
            Feed feed=scan(c,id,token,old,verifyPending);Map<Long,String> people=new HashMap<>();JSONObject self=identity.optJSONObject("user");if(self!=null)people.put(self.optLong("id"),self.optString("name"));
            Set<String> localRead=readIds(c,id);
            long selfId=self==null?0:self.optLong("id");
            List<JSONObject> selected=new ArrayList<>();
            for(JSONObject e:feed.fresh.values()){
                String eventId=e.optString("id");
                if(accepted(cfg,e,selfId)&&!localRead.contains(eventId)&&Boolean.TRUE.equals(feed.unread.get(eventId)))selected.add(e);
            }
            if(usersAllowed&&!selected.isEmpty())try{JSONArray users=get(token,"/account/users",null).optJSONArray("users");if(users!=null)for(int i=0;i<users.length();i++){JSONObject u=users.optJSONObject(i);if(u!=null)people.put(u.optLong("id"),limit(u.optString("name"),160));}}catch(Exception ignored){}
            // Resolve comment text if the notification contains a comment ID and the key permits reading comments.
            Map<Long,Map<String,String>> comments=new HashMap<>();int lookups=0;
            if(commentsAllowed)for(JSONObject e:selected){long task=e.optLong("task_id");String cid=commentId(e);if(task<=0||cid.isEmpty()||!comment(e).isEmpty()||comments.containsKey(task)||lookups>=10)continue;lookups++;
                try{JSONArray rows=get(token,"/tasks/"+task+"/comments?limit=50",null).optJSONArray("comments");Map<String,String> values=new HashMap<>();if(rows!=null)for(int i=0;i<rows.length();i++){JSONObject row=rows.getJSONObject(i);values.put(row.optString("id"),limit(row.optString("text"),8000));}comments.put(task,values);}catch(Exception ignored){}
            }
            if(tasksAllowed){Set<Long> attempted=new HashSet<>();for(JSONObject e:selected){long task=e.optLong("task_id");if(task<=0||feed.taskNames.containsKey(task)||attempted.size()>=10||!attempted.add(task))continue;try{JSONObject item=get(token,"/tasks/"+task,null).optJSONObject("task");if(item!=null&&!item.optString("title").isEmpty())feed.taskNames.put(task,limit(item.optString("title"),300));}catch(Exception ignored){}}}
            selected.sort(Comparator.comparing((JSONObject e)->e.optString("date")).thenComparing(e->e.optString("id")));
            synchronized(LOCK){
                if(!id.equals(active(c))||!permitted(c))return;JSONObject latest=state(c,id);if(latest.optLong("configVersion")!=version||!settings(latest).optBoolean("enabled"))return;
                JSONArray pending=latest.optJSONArray("pending");if(pending==null)pending=new JSONArray();
                if(verifyPending){
                    long through=latest.optLong("alertedSequence",latest.optLong("sequence"));
                    for(int i=pending.length()-1;i>=0;i--){
                        JSONObject event=pending.getJSONObject(i);
                        if(event.optLong("seq")>through&&!Boolean.TRUE.equals(feed.unread.get(event.optString("id"))))pending.remove(i);
                    }
                }
                Set<String> pendingIds=new HashSet<>(readIds(c,id));for(int i=0;i<pending.length();i++)pendingIds.add(pending.getJSONObject(i).optString("id"));
                long seq=latest.optLong("sequence");if(!latest.has("alertedSequence"))latest.put("alertedSequence",seq);int added=0;
                for(JSONObject e:selected){String eid=e.optString("id");if(!pendingIds.add(eid))continue;long tid=e.optLong("task_id"),actor=e.optLong("owner_id");String text=comment(e);if(text.isEmpty()&&comments.containsKey(tid))text=comments.get(tid).getOrDefault(commentId(e),"");
                    JSONObject item=new JSONObject().put("id",eid).put("seq",++seq).put("date",e.optString("date")).put("type",limit(e.optString("type"),100)).put("title",limit(title(e,selfId),300))
                        .put("task_id",tid).put("task",tid>0?"#"+tid+(feed.taskNames.containsKey(tid)?" "+feed.taskNames.get(tid):""):"Другие события").put("actor",people.getOrDefault(actor,actor>0?"Сотрудник #"+actor:"Tasky")).put("comment",text);
                    pending.put(item);added++;
                }
                int overflow=latest.optInt("overflow");long overflowThrough=latest.optLong("overflowThrough");
                // Bound encrypted storage and keep the latest complete comments. Older excess is explicitly counted.
                while(pending.length()>200||pending.toString().getBytes(StandardCharsets.UTF_8).length>145*1024){JSONObject removed=pending.getJSONObject(0);overflowThrough=removed.optLong("seq");pending.remove(0);overflow++;}
                latest.put("sequence",seq).put("pending",pending).put("overflow",overflow).put("overflowThrough",overflowThrough).put("baseline",true).put("watermark",feed.watermark).put("atWatermark",new JSONArray(feed.atWatermark));
                latest.put("lastPoll",new java.text.SimpleDateFormat("yyyy-MM-dd HH:mm:ss",Locale.ROOT).format(new Date()));latest.remove("error");
                save(c,id,latest);if(verifyPending&&unannounced(latest)&&allowed(settings(latest)))publish(c,id,latest,true);
            }
        }catch(Exception error){try{synchronized(LOCK){if(id!=null&&id.equals(active(c))){JSONObject data=state(c,id);if(data.optLong("configVersion")==version){String message=error instanceof IOException?error.getMessage():"Не удалось обновить ленту";data.put("error",limit(message==null?"Не удалось обновить ленту":message,200));save(c,id,data);}}}}catch(Exception ignored){}}
        finally{POLLING.set(false);}
    }
    private static String groupSummary(JSONArray pending,int overflow){
        Map<String,List<JSONObject>> byTask=new LinkedHashMap<>();for(int i=pending.length()-1;i>=0;i--){JSONObject e=pending.optJSONObject(i);if(e!=null)byTask.computeIfAbsent(e.optString("task_id"),k->new ArrayList<>()).add(e);}
        StringBuilder out=new StringBuilder();for(List<JSONObject> entries:byTask.values()){
            if(out.length()>0)out.append("\n\n");out.append(entries.get(0).optString("task"));
            Map<String,List<JSONObject>> actors=new LinkedHashMap<>();for(JSONObject e:entries)actors.computeIfAbsent(e.optString("actor"),k->new ArrayList<>()).add(e);
            for(Map.Entry<String,List<JSONObject>> a:actors.entrySet()){
                List<JSONObject> events=a.getValue();JSONObject last=events.get(0);out.append("\n").append(a.getKey()).append(" · ").append(events.size()).append(" · ").append(last.optString("date")).append(" — ").append(last.optString("title"));
                for(JSONObject event:events){String text=event.optString("comment");if(!text.isEmpty())out.append("\n  ").append(event.optString("date")).append(": ").append(text);else if(event.optString("type").contains("comment"))out.append("\n  ").append(event.optString("date")).append(": текст комментария недоступен");}
            }
        }if(overflow>0)out.append("\n\nЕщё ").append(overflow).append(" более ранних событий — в ленте Tasky.");return out.toString();
    }
    private static void publish(Context c,String id,JSONObject data,boolean alert){
        JSONArray pending=data.optJSONArray("pending");if(pending==null)pending=new JSONArray();int overflow=data.optInt("overflow");
        try{
            JSONObject cfg=settings(data);
            if(!id.equals(active(c))||!cfg.optBoolean("enabled")||!allowed(cfg)||!permitted(c))return;
            {
                // The poll has already checked these events against the latest feed.
                long through=data.optLong("alertedSequence",data.optLong("sequence"));
                JSONArray verified=new JSONArray();
                for(int i=0;i<pending.length();i++)if(pending.getJSONObject(i).optLong("seq")>through)verified.put(pending.getJSONObject(i));
                pending=verified;overflow=0;
            }
        }catch(Exception e){return;}
        int count=pending.length()+overflow;if(count==0)return;
        long seq=data.optLong("sequence");Intent open=new Intent(c,MainActivity.class).setAction("online.tasky.client.SHOW_DEVICE_NOTIFICATIONS").addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap=PendingIntent.getActivity(c,NOTICE_ID,open,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        Intent dismiss=new Intent(c,FeedDismissReceiver.class).setData(Uri.parse("tasky-dismiss://local/"+id+"/"+seq)).putExtra("profile",id).putExtra("through",seq);
        PendingIntent del=PendingIntent.getBroadcast(c,NOTICE_ID,dismiss,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        String title="У вас "+count+" уведомлений",summary=groupSummary(pending,overflow);Notification.Builder b=new Notification.Builder(c,CHANNEL).setSmallIcon(R.drawable.ic_notification).setContentTitle(title)
            .setContentText(pending.length()==0?"Откройте ленту Tasky":pending.optJSONObject(pending.length()-1).optString("task")).setStyle(new Notification.BigTextStyle().bigText(limit(summary,3500))).setContentIntent(tap).setDeleteIntent(del)
            .setAutoCancel(false).setOnlyAlertOnce(!alert).setNumber(count).setVisibility(Notification.VISIBILITY_PRIVATE);
        c.getSystemService(NotificationManager.class).notify(NOTICE_ID,b.build());
        if(alert)try{data.put("alertedSequence",seq);save(c,id,data);}catch(Exception ignored){}
    }
    static Notification serviceNotification(Context c){channels(c);Intent open=new Intent(c,MainActivity.class);PendingIntent tap=PendingIntent.getActivity(c,SERVICE_ID,open,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
        return new Notification.Builder(c,SERVICE_CHANNEL).setSmallIcon(R.drawable.ic_notification).setContentTitle("Tasky: фоновая проверка").setContentText("Интервал "+seconds(c)+" сек. · Настройки в приложении").setOngoing(true).setContentIntent(tap).setVisibility(Notification.VISIBILITY_PRIVATE).build();}
    static void dismiss(Context context,String id,long through){
        Context c=context.getApplicationContext();
        try{synchronized(LOCK){
            JSONObject data=state(c,id);JSONArray previous=data.optJSONArray("pending"),next=new JSONArray();
            if(previous!=null)for(int i=0;i<previous.length();i++){
                JSONObject e=previous.getJSONObject(i);if(e.optLong("seq")>through)next.put(e);
            }
            data.put("pending",next);
            if(data.optLong("overflowThrough")<=through){data.put("overflow",0);data.put("overflowThrough",0);}
            save(c,id,data);
            JSONObject cfg=settings(data);
            if(!id.equals(active(c))||!cfg.optBoolean("enabled"))return;
            if(next.length()==0&&data.optInt("overflow")==0)c.getSystemService(NotificationManager.class).cancel(NOTICE_ID);
            // Deferred alerts are rechecked by the next poll.
        }}catch(Exception ignored){}
    }
}
