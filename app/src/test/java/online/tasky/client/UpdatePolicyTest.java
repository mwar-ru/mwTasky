package online.tasky.client;
import org.junit.Test;
import static org.junit.Assert.*;
public class UpdatePolicyTest {
    private static final String HASH="a".repeat(64), CERT="b".repeat(64), ID="ru.mwar.mwtaskyandroid";
    @Test public void githubOnly(){assertTrue(UpdatePolicy.trustedUrl("https","release-assets.githubusercontent.com",443,"",""));assertFalse(UpdatePolicy.trustedUrl("https","github.com.evil.example",443,"",""));assertFalse(UpdatePolicy.trustedUrl("http","github.com",80,"",""));assertFalse(UpdatePolicy.trustedUrl("https","github.com",443,"user",""));}
    @Test public void version(){assertTrue(UpdatePolicy.newer(1,2));assertFalse(UpdatePolicy.newer(2,2));assertFalse(UpdatePolicy.newer(3,2));assertTrue(UpdatePolicy.validVersion("v0.2.0","0.2.0"));assertFalse(UpdatePolicy.validVersion("v0.2.0-rc","0.2.0-rc"));}
    @Test public void noUpdateShowsLatestReleaseNotes(){
        String notes="# Что нового\r\n\r\n- Исправление\n"+"a".repeat(2000)+"\nПоследняя строка";
        String message=UpdatePolicy.noUpdateMessage("0.4.3","0.4.3",notes);
        assertTrue(message.contains("Установлена версия: 0.4.3"));
        assertTrue(message.contains("Последний стабильный релиз: 0.4.3"));
        assertTrue(message.contains("- Исправление"));
        assertTrue(message.endsWith("Последняя строка"));
        assertFalse(message.contains("\r"));
        assertTrue(UpdatePolicy.noUpdateMessage("0.4.4","0.4.3",notes).contains("Последний стабильный релиз: 0.4.3"));
        assertTrue(UpdatePolicy.noUpdateMessage("0.4.3","0.4.3","  ").contains("нет списка изменений"));
        assertEquals("<b>text</b>",UpdatePolicy.releaseNotes("<b>text</b>"));
    }
    @Test public void metadata(){assertTrue(UpdatePolicy.validMetadata(1,ID,ID,2,"v0.2.0","0.2.0","mwTaskyAndroid.apk",500,HASH,CERT,CERT));assertFalse(UpdatePolicy.validMetadata(1,"other",ID,2,"v0.2.0","0.2.0","mwTaskyAndroid.apk",500,HASH,CERT,CERT));assertFalse(UpdatePolicy.validMetadata(1,ID,ID,2,"v0.2.0","0.2.0","mwTaskyAndroid.apk",500,HASH,HASH,CERT));assertFalse(UpdatePolicy.validMetadata(1,ID,ID,2,"v0.2.0","0.2.0","mwTaskyAndroid.apk",UpdatePolicy.MAX_APK+1,HASH,CERT,CERT));}
    @Test public void resumeOffsetAndSpeed(){
        assertTrue(UpdatePolicy.validRange(8000,10000,"bytes 8000-9999/10000"));
        assertFalse(UpdatePolicy.validRange(8000,10000,"bytes 7999-9999/10000"));
        assertFalse(UpdatePolicy.validRange(8000,10000,"bytes 8000-9999/11000"));
        assertFalse(UpdatePolicy.validRange(8000,10000,null));
        assertEquals(Long.valueOf(500),new UpdatePolicy.TransferMeter(10000,0,8000).sample(8500,1000));
    }
    @Test public void transferWindow(){
        UpdatePolicy.TransferMeter meter=new UpdatePolicy.TransferMeter(10000,0);
        assertNull(meter.sample(100,100));
        assertEquals(Long.valueOf(1000),meter.sample(1000,1000));
        assertEquals(Long.valueOf(1000),meter.sample(2000,2000));
        assertEquals(Long.valueOf(600),meter.sample(4000,6000));
        assertNotNull(meter.sample(10000,6100));
    }
    @Test public void renamedReleaseAssets(){
        assertTrue(UpdatePolicy.validMetadata(1,ID,ID,38,"v0.7.0","0.7.0","mwTasky.apk",500,HASH,CERT,CERT));
        assertFalse(UpdatePolicy.validMetadata(1,ID,ID,38,"v0.7.0","0.7.0","other.apk",500,HASH,CERT,CERT));
        assertTrue(UpdatePolicy.releaseAssetUrl("https://github.com/mwar-ru/mwTasky/releases/download/v0.7.0/mwTasky.apk","v0.7.0","mwTasky.apk","mwar-ru/mwTaskyAndroid"));
        assertFalse(UpdatePolicy.releaseAssetUrl("https://github.com/mwar-ru/mwTaskyAndroid/releases/download/v0.6.24/mwTaskyAndroid.apk","v0.6.24","mwTaskyAndroid.apk","mwar-ru/mwTaskyAndroid"));
        assertFalse(UpdatePolicy.releaseAssetUrl("https://github.com/mwar-ru/mwTasky/releases/download/v0.7.0/mwTaskyAndroid.apk","v0.7.0","mwTaskyAndroid.apk","mwar-ru/mwTasky"));
        assertFalse(UpdatePolicy.releaseAssetUrl("https://github.com/other/mwTasky/releases/download/v0.7.0/mwTasky.apk","v0.7.0","mwTasky.apk","mwar-ru/mwTaskyAndroid"));
    }
    @Test public void archive(){assertTrue(UpdatePolicy.validArchive(ID,ID,2,2,1,CERT,CERT));assertFalse(UpdatePolicy.validArchive(ID,ID,2,3,1,CERT,CERT));assertFalse(UpdatePolicy.validArchive(ID,ID,2,2,2,CERT,CERT));assertFalse(UpdatePolicy.validArchive(ID,ID,2,2,1,CERT,HASH));assertFalse(UpdatePolicy.validArchive(ID,"other",2,2,1,CERT,CERT));}
    @Test public void coldStartBypassesDailyLimitOnlyOnce(){
        long now=2*UpdatePolicy.DAILY_CHECK_INTERVAL;
        UpdatePolicy.CheckSchedule process=new UpdatePolicy.CheckSchedule();
        assertTrue(process.shouldCheck(true,false,now,now-1000));
        assertFalse(process.shouldCheck(true,false,now+1000,now));
        assertFalse(process.shouldCheck(true,false,now+UpdatePolicy.DAILY_CHECK_INTERVAL-1,now));
        assertTrue(process.shouldCheck(true,false,now+UpdatePolicy.DAILY_CHECK_INTERVAL,now));
        assertTrue(new UpdatePolicy.CheckSchedule().shouldCheck(true,false,now+1000,now));
    }
    @Test public void coldStartRespectsDisabledAndReadyAndManualCheck(){
        long now=2*UpdatePolicy.DAILY_CHECK_INTERVAL;
        UpdatePolicy.CheckSchedule disabled=new UpdatePolicy.CheckSchedule();
        assertFalse(disabled.shouldCheck(false,false,now,now));
        assertFalse(disabled.shouldCheck(true,false,now+1,now));
        UpdatePolicy.CheckSchedule ready=new UpdatePolicy.CheckSchedule();
        assertFalse(ready.shouldCheck(true,true,now,now));
        assertFalse(ready.shouldCheck(true,false,now+1,now));
        assertFalse(ready.shouldCheck(true,true,now+UpdatePolicy.DAILY_CHECK_INTERVAL,now));
        UpdatePolicy.CheckSchedule manual=new UpdatePolicy.CheckSchedule();
        manual.handled();
        assertFalse(manual.shouldCheck(true,false,now,now));
        assertTrue(manual.shouldCheck(true,false,now-1,now));
    }
    @Test public void installationTransitions(){
        assertTrue(UpdatePolicy.installOnDownload(true,false));
        assertTrue(UpdatePolicy.installOnDownload(false,true));
        assertFalse(UpdatePolicy.installOnDownload(false,false));
        assertTrue(UpdatePolicy.installOnStartup(true,false));
        assertFalse(UpdatePolicy.installOnStartup(true,true));
        assertFalse(UpdatePolicy.installOnStartup(false,false));
    }
    @Test public void checksums(){assertTrue(UpdatePolicy.sameDigest(HASH,HASH.toUpperCase()));assertFalse(UpdatePolicy.sameDigest("x","x"));assertEquals("00ff",UpdatePolicy.hex(new byte[]{0,(byte)255}));}
}
