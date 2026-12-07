package online.tasky.client;

import java.time.LocalDate;
import java.time.LocalDateTime;

/** Calendar-based work shifts in the current device time zone. */
final class NotificationSchedule {
    private NotificationSchedule(){}
    static boolean allowed(String mode,int start,int end,int days,int work,int rest,LocalDate anchor,LocalDateTime now){
        if("always".equals(mode))return true;
        int minute=now.getHour()*60+now.getMinute();LocalDate day=now.toLocalDate();
        if(start<end){if(minute<start||minute>=end)return false;}
        else if(start>end){if(minute<end)day=day.minusDays(1);else if(minute<start)return false;}
        if("week".equals(mode))return (days&(1<<(day.getDayOfWeek().getValue()-1)))!=0;
        if(!"cycle".equals(mode)||anchor==null||work<1||rest<1)return false;
        long delta=day.toEpochDay()-anchor.toEpochDay();return delta>=0&&delta%(work+rest)<work;
    }
}
