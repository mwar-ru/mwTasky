package online.tasky.client;

import org.junit.Test;
import java.time.LocalDate;
import java.time.LocalDateTime;
import static org.junit.Assert.*;

public class NotificationScheduleTest {
    private static boolean allowed(String mode,int start,int end,int mask,int work,int rest,String anchor,String at){
        return NotificationSchedule.allowed(mode,start,end,mask,work,rest,LocalDate.parse(anchor),LocalDateTime.parse(at));
    }
    @Test public void weekdayAndOvernight(){
        String anchor="2026-12-03";
        assertFalse(allowed("week",480,900,31,2,2,anchor,"2026-12-07T07:59"));
        assertTrue(allowed("week",480,900,31,2,2,anchor,"2026-12-07T08:00"));
        assertFalse(allowed("week",480,900,31,2,2,anchor,"2026-12-07T15:00"));
        assertFalse(allowed("week",480,900,31,2,2,anchor,"2026-12-06T12:00"));
        assertTrue(allowed("week",1320,360,16,2,2,anchor,"2026-12-12T05:59"));
        assertFalse(allowed("week",1320,360,16,2,2,anchor,"2026-12-12T06:00"));
    }
    @Test public void cyclesAndFullDay(){
        String anchor="2026-12-03";
        assertFalse(allowed("cycle",480,900,31,2,3,anchor,"2026-12-02T12:00"));
        assertTrue(allowed("cycle",480,900,31,2,3,anchor,"2026-12-04T12:00"));
        assertFalse(allowed("cycle",480,900,31,2,3,anchor,"2026-12-07T12:00"));
        assertTrue(allowed("cycle",480,900,31,2,3,anchor,"2026-12-08T12:00"));
        assertTrue(allowed("cycle",480,480,31,2,2,anchor,"2026-12-07T00:00"));
        assertTrue(allowed("always",480,900,0,2,2,anchor,"2026-12-06T00:00"));
    }
}
