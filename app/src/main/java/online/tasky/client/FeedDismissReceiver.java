package online.tasky.client;
import android.content.*;
/** The OS calls this only when the user dismisses the consolidated notification. */
public final class FeedDismissReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context,Intent intent){
        String profile=intent.getStringExtra("profile");long through=intent.getLongExtra("through",-1);if(!ProfilePolicy.profileId(profile)||through<0)return;
        final PendingResult result=goAsync();new Thread(()->{try{DeviceNotifications.dismiss(context,profile,through);}finally{result.finish();}},"tasky-dismiss").start();
    }
}
