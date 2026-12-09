package online.tasky.client;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;

/** A user-initiated fallback when the platform installer does not reopen the UI. */
public final class UpdateInstalledReceiver extends BroadcastReceiver {
    private static final int NOTICE = 9413;
    private static final String CHANNEL = "app_updates";
    private static SharedPreferences state(Context context) {
        return context.getSharedPreferences("release_updates", Context.MODE_PRIVATE);
    }
    static void markOpened(Context context) {
        try {
            SharedPreferences prefs=state(context);
            if(prefs.getLong("openedVersionCode",0)!=BuildConfig.VERSION_CODE)
                prefs.edit().putLong("openedVersionCode",BuildConfig.VERSION_CODE).putString("openedVersionName",BuildConfig.VERSION_NAME).apply();
            context.getSystemService(NotificationManager.class).cancel(NOTICE);
        } catch(Exception ignored) { }
    }
    @Override public void onReceive(Context context, Intent intent) {
        if(intent==null||!Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction()))return;
        AppUpdater.discardInstalledUpdate(context);
        try {
            if(state(context).getLong("openedVersionCode",0)>=BuildConfig.VERSION_CODE)return;
            NotificationManager manager=context.getSystemService(NotificationManager.class);
            if(manager==null)return;
            manager.createNotificationChannel(new NotificationChannel(CHANNEL,"Обновления приложения",NotificationManager.IMPORTANCE_DEFAULT));
            if(Build.VERSION.SDK_INT>=33&&context.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)return;
            if(!manager.areNotificationsEnabled())return;
            Intent launch=context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
            if(launch==null)launch=new Intent(context,MainActivity.class).setAction(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP);
            PendingIntent open=PendingIntent.getActivity(context,NOTICE,launch,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
            Notification notice=new Notification.Builder(context,CHANNEL).setSmallIcon(R.drawable.ic_notification)
                .setContentTitle("mwTasky обновлён до "+BuildConfig.VERSION_NAME)
                .setContentText("Нажмите, чтобы открыть приложение.").setContentIntent(open).setAutoCancel(true)
                .addAction(new Notification.Action.Builder(R.drawable.ic_notification,"Открыть приложение",open).build()).build();
            manager.notify(NOTICE,notice);
        } catch(Exception ignored) { /* Notifications may be disabled; the launcher remains available. */ }
    }
}
