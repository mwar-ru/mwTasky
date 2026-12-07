package online.tasky.client;

import android.app.*;
import android.app.job.*;
import android.content.*;
import android.net.Uri;
import android.os.Build;
import android.service.notification.StatusBarNotification;
import android.widget.Toast;
import android.os.Handler;
import android.os.Looper;
import okhttp3.*;
import org.json.*;
import java.io.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicLong;


/** Independent, silent timer notification; no feed cursor or work schedule is touched. */
final class TimerNotifications {
    static final int ID=7311, JOB=7312;
    static final String CHANNEL="tasky_timer";
    private static final ExecutorService WORK=Executors.newSingleThreadExecutor();
    private static final AtomicLong GENERATION=new AtomicLong();
    private static final Object PUBLISH_LOCK=new Object();
    private static final OkHttpClient HTTP=new OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
        .retryOnConnectionFailure(false).connectTimeout(5,TimeUnit.SECONDS).readTimeout(8,TimeUnit.SECONDS).callTimeout(10,TimeUnit.SECONDS).build();
    private static final OkHttpClient ACTION_HTTP=HTTP.newBuilder().callTimeout(3500,TimeUnit.MILLISECONDS).build();
    private static volatile long nextPoll;
    // Worker-owned; no per-second disk writes or repeated notification sounds.
    private static long lastRead, seenGeneration=-1;
    private static String published="";
    private TimerNotifications() {}
    static void channel(Context c){
        NotificationChannel ch=new NotificationChannel(CHANNEL,"Таймер задачи",NotificationManager.IMPORTANCE_LOW);
        ch.setSound(null,null);ch.enableVibration(false);ch.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        c.getSystemService(NotificationManager.class).createNotificationChannel(ch);
    }
    static boolean permitted(Context c){
        if(Build.VERSION.SDK_INT>=33&&c.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=android.content.pm.PackageManager.PERMISSION_GRANTED)return false;
        NotificationManager m=c.getSystemService(NotificationManager.class);
        NotificationChannel ch=m.getNotificationChannel(CHANNEL);
        return m.areNotificationsEnabled()&&(ch==null||ch.getImportance()!=NotificationManager.IMPORTANCE_NONE);
    }
    static void resume(Context ctx){
        Context c=ctx.getApplicationContext();channel(c);
        try{
            JobScheduler scheduler=c.getSystemService(JobScheduler.class);
            if(TokenVault.shared(c).activeId()==null||!permitted(c)){scheduler.cancel(JOB);cancel(c);return;}
            if(scheduler.getPendingJob(JOB)==null)scheduler.schedule(new JobInfo.Builder(JOB,new ComponentName(c,TimerNotificationJob.class)).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPeriodic(900000L).setPersisted(true).build());
            refresh(c,false,null);
        }catch(Exception ignored){}
    }
    static void profileChanged(Context ctx){
        Context c=ctx.getApplicationContext();synchronized(PUBLISH_LOCK){GENERATION.incrementAndGet();nextPoll=0;cancel(c);}
        c.getSystemService(JobScheduler.class).cancel(JOB);resume(c);
    }
    private static void cancel(Context c){c.getSystemService(NotificationManager.class).cancel(ID);}
    private static void cancelIfCurrent(Context c,long gen,String id,String token)throws Exception{synchronized(PUBLISH_LOCK){if(current(c,gen,id,token)){cancel(c);published="";}}}
    private static boolean current(Context c,long gen,String id,String token)throws Exception{
        TokenVault v=TokenVault.shared(c);return gen==GENERATION.get()&&id!=null&&id.equals(v.activeId())&&ProfilePolicy.sameToken(token,v.tokenFor(id));
    }
    private static void prepare(long gen){if(seenGeneration!=gen){seenGeneration=gen;lastRead=0;published="";}}
    private static JSONObject request(String token,String path,String action,boolean quick)throws Exception{
        Request.Builder b=new Request.Builder().url("https://api.tasky.online/v2"+path).header("X-Api-Key",token).header("Accept","application/json");
        if(action!=null)b.post(RequestBody.create(new JSONObject().put("action",action).toString(),MediaType.parse("application/json")));
        try(Response r=(quick?ACTION_HTTP:HTTP).newCall(b.build()).execute()){
            if(!r.isSuccessful())throw new HttpFailure(r.code());
            // Task descriptions/attachments can be large. Keep a hard cap on response bytes.
            try(InputStream in=r.body().byteStream();ByteArrayOutputStream out=new ByteArrayOutputStream()){
                byte[] buf=new byte[8192];int n;while((n=in.read(buf))!=-1){if(out.size()+n>16*1024*1024)throw new IOException();out.write(buf,0,n);}
                return new JSONObject(new String(out.toByteArray(),java.nio.charset.StandardCharsets.UTF_8).replace(token,"[REDACTED]"));
            }
        }
    }
    private static final class HttpFailure extends IOException{final int status;HttpFailure(int s){super("Tasky HTTP "+s);status=s;}}
    private static JSONObject read(Context c,String id)throws Exception{return TokenVault.shared(c).extra(id,"timerNotice");}
    private static void save(Context c,String id,JSONObject state)throws Exception{TokenVault.shared(c).extra(id,"timerNotice",state);}
    private static long task(JSONObject value){return NativeDataPolicy.positiveId(value.opt("id"));}
    private static long stamp(JSONObject value){return Math.max(0,value.optLong("stamp",0));}
    private static boolean hasTime(JSONObject value){return value.opt("work_time") instanceof Number&&value.optLong("work_time",-1)>=0;}
    private static long run(JSONObject value){return value.optLong("run",stamp(value));}
    private static JSONObject snapshot(long id,String title,long work,long stamp,long run)throws Exception{
        return new JSONObject().put("id",id).put("title",title.isEmpty()?"Задача #"+id:title.substring(0,Math.min(300,title.length()))).put("work",Math.max(0,work)).put("stamp",stamp).put("run",run);
    }
    private static void apply(Context c,long gen,String id,String token,JSONObject response,long started)throws Exception{
        prepare(gen);if(started<lastRead||!current(c,gen,id,token)||!permitted(c)||!response.has("timer"))return;
        JSONObject old=read(c,id),state;JSONObject active=response.optJSONObject("timer");long total=-1;
        if(active!=null){long tid=NativeDataPolicy.positiveId(active.opt("task_id")),s=active.optLong("start_stamp",0);if(tid==0||s<=0||!hasTime(active))return;
            state=snapshot(tid,active.optString("title",""),active.optLong("work_time"),s,s);total=active.optLong("total_time",-1);
        }else if(response.isNull("timer")){
            long previous=task(old);if(previous==0){lastRead=started;cancelIfCurrent(c,gen,id,token);return;}
            // Only a task that was actually seen running can become a resumable notice.
            JSONObject t;
            try{t=request(token,"/tasks/"+previous,null,false).optJSONObject("task");}
            catch(HttpFailure e){if(e.status==403||e.status==404)t=null;else throw e;}
            if(t!=null&&t.optLong("start_stamp",0)>0)return; // inconsistent server snapshots: wait for next check
            long user=TokenVault.shared(c).userId(id);
            state=t!=null&&TimerNoticePolicy.resumable(t.optLong("id"),previous,t.optLong("resp_id"),user,t.optString("state"),hasTime(t),t.optLong("start_stamp",0))?snapshot(previous,t.optString("title",old.optString("title")),t.optLong("work_time"),0,run(old)):new JSONObject();
        }else return;
        if(!current(c,gen,id,token)||started<lastRead)return;lastRead=started;
        save(c,id,state);publish(c,gen,id,token,state,total);
    }
    static void observe(Context ctx,String id,String token,JSONObject response,long started){
        Context c=ctx.getApplicationContext();long gen=GENERATION.get();if(id==null||!permitted(c))return;
        nextPoll=System.currentTimeMillis()+15000L;
        WORK.execute(()->{try{apply(c,gen,id,token,response,started);}catch(Exception ignored){}});
    }
    static void refresh(Context ctx,boolean force,Runnable complete){
        Context c=ctx.getApplicationContext();long gen=GENERATION.get();
        if(!force&&System.currentTimeMillis()<nextPoll){if(complete!=null)complete.run();return;}
        nextPoll=System.currentTimeMillis()+15000L;
        WORK.execute(()->{try{
            if(gen!=GENERATION.get()||!permitted(c))return;
            TokenVault v=TokenVault.shared(c);String id=v.activeId();if(id==null)return;String token=v.tokenFor(id);long started=System.nanoTime();
            try{apply(c,gen,id,token,request(token,"/timer",null,false),started);}
            catch(HttpFailure e){if((e.status==401||e.status==403)&&current(c,gen,id,token)){save(c,id,new JSONObject());cancelIfCurrent(c,gen,id,token);}if(e.status==429)nextPoll=System.currentTimeMillis()+60000L;}
        }catch(Exception ignored){}finally{if(complete!=null)complete.run();}});
    }
    private static PendingIntent button(Context c,String profile,JSONObject state,String action){
        Intent i=new Intent(c,TimerNotificationReceiver.class).setAction("online.tasky.client.TIMER_"+action)
            .setData(Uri.parse("tasky-timer://notice/"+profile+"/"+task(state)+"/"+stamp(state)+"/"+run(state)+"/"+action))
            .putExtra("profile",profile).putExtra("task",task(state)).putExtra("stamp",stamp(state)).putExtra("run",run(state));
        return PendingIntent.getBroadcast(c,ID,i,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
    }
    private static void publish(Context c,long gen,String id,String token,JSONObject state,long total)throws Exception{
        synchronized(PUBLISH_LOCK){if(!current(c,gen,id,token))return;
        NotificationManager m=c.getSystemService(NotificationManager.class);long tid=task(state),s=stamp(state),work=state.optLong("work");
        if(tid==0||!permitted(c)){cancel(c);published="";return;}
        boolean write=TokenVault.shared(c).timerWriteAllowed(id),running=s>0;
        String signature=id+":"+state+":"+write;
        boolean showing=false;for(StatusBarNotification n:m.getActiveNotifications())if(n.getId()==ID){showing=true;break;}
        if(showing&&signature.equals(published))return;
        channel(c);
        Intent open=new Intent(c,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP);
        String domain=TokenVault.shared(c).accountDomain(id);String link=TaskLinkPolicy.taskUrl("https://"+(domain.endsWith(".tasky.online")?domain:domain+".tasky.online")+"/tasks/"+tid);
        if(link!=null)open.setAction(Intent.ACTION_VIEW).setData(Uri.parse(link));
        PendingIntent tap=PendingIntent.getActivity(c,ID,open,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
        Notification.Builder b=new Notification.Builder(c,CHANNEL).setSmallIcon(R.drawable.ic_notification).setContentTitle("#"+tid+" "+state.optString("title"))
            .setContentText(running?"Таймер работает":"На паузе · "+TimerNoticePolicy.duration(work))
            .setOnlyAlertOnce(true).setOngoing(running).setAutoCancel(false).setVisibility(Notification.VISIBILITY_PRIVATE).setContentIntent(tap);
        if(running){long now=System.currentTimeMillis();long elapsed=Math.min(315360000L,total>=work?total:work+Math.max(0,now/1000-s));b.setWhen(now-elapsed*1000L).setShowWhen(true).setUsesChronometer(true);}
        else b.setShowWhen(false).setDeleteIntent(button(c,id,state,"dismiss"));
        if(write)b.addAction(new Notification.Action.Builder(running?android.R.drawable.ic_media_pause:android.R.drawable.ic_media_play,running?"Пауза":"Возобновить",button(c,id,state,running?"pause":"start")).build());
        m.notify(ID,b.build());published=signature;
        }
    }
    static void receive(Context ctx,Intent i,java.util.function.BooleanSupplier valid,Runnable complete){
        Context c=ctx.getApplicationContext();String id=i.getStringExtra("profile"),action=i.getAction();long tid=i.getLongExtra("task",0),s=i.getLongExtra("stamp",-1),run=i.getLongExtra("run",-1),gen=GENERATION.get();
        WORK.execute(()->{try{
            TokenVault v=TokenVault.shared(c);if(!valid.getAsBoolean()||id==null||!id.equals(v.activeId())||gen!=GENERATION.get()||tid<=0||s<0)return;String token=v.tokenFor(id);JSONObject shown=read(c,id);
            if(task(shown)!=tid||stamp(shown)!=s||run(shown)!=run)return;
            if("online.tasky.client.TIMER_dismiss".equals(action)){if(s==0){save(c,id,new JSONObject());synchronized(PUBLISH_LOCK){if(current(c,gen,id,token)){cancel(c);published="";}}}return;}
            String command="online.tasky.client.TIMER_pause".equals(action)?"pause":"online.tasky.client.TIMER_start".equals(action)?"start":"";
            if(command.isEmpty()||!v.timerWriteAllowed(id))return;
            // Fresh server state before every mutation; never automatically pause a different task.
            prepare(gen);lastRead=System.nanoTime();JSONObject result=request(token,"/timer",null,true);if(!result.has("timer"))throw new IOException();JSONObject active=result.optJSONObject("timer");if(active==null&&!result.isNull("timer"))throw new IOException();
            long activeId=active==null?0:NativeDataPolicy.positiveId(active.opt("task_id")),activeStamp=active==null?0:active.optLong("start_stamp");
            if(active!=null&&(activeId==0||activeStamp<=0))throw new IOException();
            if(!TimerNoticePolicy.canAct(command,tid,s,activeId,activeStamp)||!current(c,gen,id,token)||!valid.getAsBoolean()){refresh(c,true,null);return;}
            JSONObject updated=request(token,"/tasks/"+tid+"/timer",command,true).optJSONObject("timer");
            if(updated==null||updated.optLong("task_id")!=tid||!hasTime(updated)||!(updated.opt("running") instanceof Boolean)||!current(c,gen,id,token))throw new IOException();
            long newStamp=updated.optBoolean("running")?updated.optLong("start_stamp",0):0;
            if(updated.optBoolean("running")&&newStamp<=0)throw new IOException();
            JSONObject state=snapshot(tid,shown.optString("title"),updated.optLong("work_time"),newStamp,newStamp>0?newStamp:run(shown));
            lastRead=System.nanoTime();save(c,id,state);v.timer(id,tid);publish(c,gen,id,token,state,updated.optLong("total_time",-1));
            nextPoll=0;refresh(c,true,null);
        }catch(Exception e){new Handler(Looper.getMainLooper()).post(()->Toast.makeText(c,"Не удалось изменить таймер. Проверьте сеть и состояние задачи.",Toast.LENGTH_SHORT).show());refresh(c,true,null);}finally{complete.run();}});
    }
}
