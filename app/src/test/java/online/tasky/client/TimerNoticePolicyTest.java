package online.tasky.client;
import org.junit.Test;
import static org.junit.Assert.*;
public class TimerNoticePolicyTest {
    @Test public void onlySameRunCanBePaused(){
        assertTrue(TimerNoticePolicy.canAct("pause",10,100,10,100));
        assertFalse(TimerNoticePolicy.canAct("pause",10,100,10,101));
        assertFalse(TimerNoticePolicy.canAct("pause",10,100,11,100));
        assertFalse(TimerNoticePolicy.canAct("pause",10,100,0,0));
        assertTrue(TimerNoticePolicy.canAct("start",10,0,0,0));
        assertFalse(TimerNoticePolicy.canAct("start",10,0,11,100));
        assertFalse(TimerNoticePolicy.canAct("start",10,100,0,0));
        assertFalse(TimerNoticePolicy.canAct("clear",10,0,0,0));
    }
    @Test public void onlyOwnOpenTaskCanBeResumed(){
        assertTrue(TimerNoticePolicy.resumable(10,10,5,5,"open",true,0));
        assertFalse(TimerNoticePolicy.resumable(10,10,5,6,"open",true,0));
        assertFalse(TimerNoticePolicy.resumable(10,10,5,5,"done",true,0));
        assertFalse(TimerNoticePolicy.resumable(10,10,5,5,"open",false,0));
        assertFalse(TimerNoticePolicy.resumable(10,10,5,5,"open",true,100));
        assertEquals("01:01:01",TimerNoticePolicy.duration(3661));
    }
}
