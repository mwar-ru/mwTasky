package online.tasky.client;
import org.junit.Test;
import static org.junit.Assert.*;
public class UpdatePolicyTest {
    private static final String HASH="a".repeat(64), CERT="b".repeat(64), ID="ru.mwar.mwtaskyandroid";
    @Test public void githubOnly(){assertTrue(UpdatePolicy.trustedUrl("https","release-assets.githubusercontent.com",443,"",""));assertFalse(UpdatePolicy.trustedUrl("https","github.com.evil.example",443,"",""));assertFalse(UpdatePolicy.trustedUrl("http","github.com",80,"",""));assertFalse(UpdatePolicy.trustedUrl("https","github.com",443,"user",""));}
    @Test public void version(){assertTrue(UpdatePolicy.newer(1,2));assertFalse(UpdatePolicy.newer(2,2));assertFalse(UpdatePolicy.newer(3,2));assertTrue(UpdatePolicy.validVersion("v0.2.0","0.2.0"));assertFalse(UpdatePolicy.validVersion("v0.2.0-rc","0.2.0-rc"));}
    @Test public void metadata(){assertTrue(UpdatePolicy.validMetadata(1,ID,ID,2,"v0.2.0","0.2.0","mwTaskyAndroid.apk",500,HASH,CERT,CERT));assertFalse(UpdatePolicy.validMetadata(1,"other",ID,2,"v0.2.0","0.2.0","mwTaskyAndroid.apk",500,HASH,CERT,CERT));assertFalse(UpdatePolicy.validMetadata(1,ID,ID,2,"v0.2.0","0.2.0","mwTaskyAndroid.apk",500,HASH,HASH,CERT));assertFalse(UpdatePolicy.validMetadata(1,ID,ID,2,"v0.2.0","0.2.0","mwTaskyAndroid.apk",UpdatePolicy.MAX_APK+1,HASH,CERT,CERT));}
    @Test public void archive(){assertTrue(UpdatePolicy.validArchive(ID,ID,2,2,1,CERT,CERT));assertFalse(UpdatePolicy.validArchive(ID,ID,2,3,1,CERT,CERT));assertFalse(UpdatePolicy.validArchive(ID,ID,2,2,2,CERT,CERT));assertFalse(UpdatePolicy.validArchive(ID,ID,2,2,1,CERT,HASH));assertFalse(UpdatePolicy.validArchive(ID,"other",2,2,1,CERT,CERT));}
    @Test public void checksums(){assertTrue(UpdatePolicy.sameDigest(HASH,HASH.toUpperCase()));assertFalse(UpdatePolicy.sameDigest("x","x"));assertEquals("00ff",UpdatePolicy.hex(new byte[]{0,(byte)255}));}
}
