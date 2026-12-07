package online.tasky.client;

/** A notification button is bound to the task and the particular run it displayed. */
final class TimerNoticePolicy {
    private TimerNoticePolicy() {}
    static boolean canAct(String action, long shownId, long shownStamp, long activeId, long activeStamp) {
        if (shownId <= 0) return false;
        if ("pause".equals(action)) return shownStamp > 0 && shownId == activeId && shownStamp == activeStamp;
        if ("start".equals(action)) return shownStamp == 0 && activeId == 0;
        return false;
    }
    static boolean resumable(long taskId,long expected,long responsible,long user,String state,boolean timeKnown,long stamp) {
        return taskId > 0 && taskId == expected && responsible == user && "open".equals(state) && timeKnown && stamp == 0;
    }
    static String duration(long seconds) {
        long n=Math.max(0,seconds);
        return String.format(java.util.Locale.ROOT,"%02d:%02d:%02d",n/3600,n/60%60,n%60);
    }
}
