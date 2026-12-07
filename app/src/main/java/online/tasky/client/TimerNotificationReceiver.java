package online.tasky.client;
import android.app.job.*;
import android.content.*;
import android.os.*;
/** Queue user actions as a short one-shot job, not a long network broadcast. */
public final class TimerNotificationReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context c,Intent i){
        String action=i.getAction(),profile=i.getStringExtra("profile");
        long task=i.getLongExtra("task",0),stamp=i.getLongExtra("stamp",-1),run=i.getLongExtra("run",-1);
        if(!ProfilePolicy.profileId(profile)||task<=0||stamp<0||run<=0||!("online.tasky.client.TIMER_start".equals(action)||"online.tasky.client.TIMER_pause".equals(action)||"online.tasky.client.TIMER_dismiss".equals(action)))return;
        PersistableBundle data=new PersistableBundle();data.putString("action",action);data.putString("profile",profile);data.putLong("task",task);data.putLong("stamp",stamp);data.putLong("run",run);data.putLong("deadline",SystemClock.elapsedRealtime()+30000L);
        // Different runs get distinct IDs; repeated taps on the same notice coalesce.
        int id=8000+Math.floorMod(java.util.Objects.hash(profile,task,stamp,run,action),1000000000);
        try{
            JobScheduler scheduler=c.getSystemService(JobScheduler.class);if(scheduler.getPendingJob(id)!=null)return;
            ComponentName component=new ComponentName(c,TimerNotificationJob.class);
            if(Build.VERSION.SDK_INT>=31){try{if(scheduler.schedule(new JobInfo.Builder(id,component).setExtras(data).setExpedited(true).build())==JobScheduler.RESULT_SUCCESS)return;}catch(RuntimeException ignored){}}
            if(scheduler.schedule(new JobInfo.Builder(id,component).setExtras(data).setOverrideDeadline(0).build())==JobScheduler.RESULT_SUCCESS)return;
        }catch(RuntimeException ignored){}
        PendingResult pending=goAsync();TimerNotifications.receive(c,i,()->SystemClock.elapsedRealtime()<=data.getLong("deadline"),pending::finish);
    }
}
