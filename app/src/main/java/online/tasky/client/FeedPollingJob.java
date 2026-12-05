package online.tasky.client;
import android.app.job.JobParameters;
import android.app.job.JobService;
public final class FeedPollingJob extends JobService {
    @Override public boolean onStartJob(JobParameters params){
        DeviceNotifications.EXECUTOR.execute(()->{try{if(!FeedPollingService.running)DeviceNotifications.poll(this);}finally{jobFinished(params,false);}});return true;
    }
    @Override public boolean onStopJob(JobParameters params){return true;}
}
