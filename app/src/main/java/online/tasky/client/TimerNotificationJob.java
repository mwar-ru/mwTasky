package online.tasky.client;
import android.app.job.JobParameters;
import android.app.job.JobService;
import android.content.Intent;
import android.os.PersistableBundle;
import android.os.SystemClock;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
public final class TimerNotificationJob extends JobService {
    private final ConcurrentHashMap<Integer,AtomicBoolean> jobs=new ConcurrentHashMap<>();
    @Override public boolean onStartJob(JobParameters params){
        int id=params.getJobId();AtomicBoolean alive=new AtomicBoolean(true);jobs.put(id,alive);
        Runnable done=()->{if(jobs.remove(id,alive)&&alive.getAndSet(false))jobFinished(params,false);};
        PersistableBundle data=params.getExtras();String action=data.getString("action");
        if(action==null)TimerNotifications.refresh(this,true,done);
        else{
            Intent i=new Intent(action).putExtra("profile",data.getString("profile")).putExtra("task",data.getLong("task")).putExtra("stamp",data.getLong("stamp")).putExtra("run",data.getLong("run"));
            // Never execute an old mutation after a long offline period.
            TimerNotifications.receive(this,i,()->alive.get()&&("online.tasky.client.TIMER_dismiss".equals(action)||SystemClock.elapsedRealtime()<=data.getLong("deadline")),done);
        }
        return true;
    }
    @Override public boolean onStopJob(JobParameters params){AtomicBoolean alive=jobs.remove(params.getJobId());if(alive!=null)alive.set(false);return false;}
}
