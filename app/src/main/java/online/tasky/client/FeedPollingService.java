package online.tasky.client;

import android.app.Service;
import android.content.Intent;
import android.os.IBinder;
import android.os.Handler;
import android.os.Looper;
import android.content.pm.ServiceInfo;
import android.os.Build;

/** Opt-in fast polling. Android 15 can stop dataSync after its background budget. */
public final class FeedPollingService extends Service {
    static volatile boolean running;
    private final Handler handler=new Handler(Looper.getMainLooper());
    private volatile boolean stopped;
    private final Runnable tick=new Runnable(){@Override public void run(){
        if(stopped||!DeviceNotifications.fast(FeedPollingService.this)){stopSelf();return;}
        TimerNotifications.refresh(FeedPollingService.this,false,null);
        DeviceNotifications.EXECUTOR.execute(()->{DeviceNotifications.poll(FeedPollingService.this);handler.post(()->{if(!stopped)handler.postDelayed(this,DeviceNotifications.seconds(FeedPollingService.this)*1000L);});});
    }};
    @Override public int onStartCommand(Intent intent,int flags,int startId){
        try{if(Build.VERSION.SDK_INT>=29)startForeground(DeviceNotifications.SERVICE_ID,DeviceNotifications.serviceNotification(this),ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);else startForeground(DeviceNotifications.SERVICE_ID,DeviceNotifications.serviceNotification(this));}
        catch(RuntimeException e){stopSelf();return START_NOT_STICKY;}
        if(!running){running=true;stopped=false;handler.post(tick);}return START_NOT_STICKY;
    }
    @Override public void onTimeout(int startId,int fgsType){stopSelf();}
    @Override public void onDestroy(){stopped=true;running=false;handler.removeCallbacksAndMessages(null);stopForeground(STOP_FOREGROUND_REMOVE);super.onDestroy();}
    @Override public IBinder onBind(Intent intent){return null;}
}
