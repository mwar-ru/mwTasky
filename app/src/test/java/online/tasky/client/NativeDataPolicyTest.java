package online.tasky.client;

import org.junit.Test;
import static org.junit.Assert.*;

public class NativeDataPolicyTest {
    @Test public void idsDoNotCoerceUntrustedBridgeValues() {
        assertEquals(17, NativeDataPolicy.positiveId(17));
        assertEquals(Long.MAX_VALUE, NativeDataPolicy.positiveId(Long.MAX_VALUE));
        for (Object value : new Object[]{null, 0, -1, "17", 17.0, 17.5, true, Double.POSITIVE_INFINITY}) {
            assertEquals(0, NativeDataPolicy.positiveId(value));
        }
    }

    @Test public void persistedHistoryIsScopedToBothAccountAndUser() {
        assertEquals("last_task_2118_10", NativeDataPolicy.historyKey(2118, 10));
        assertNotEquals(NativeDataPolicy.historyKey(2118, 10), NativeDataPolicy.historyKey(2119, 10));
        assertNotEquals(NativeDataPolicy.historyKey(2118, 10), NativeDataPolicy.historyKey(2118, 17));
        assertThrows(IllegalArgumentException.class, () -> NativeDataPolicy.historyKey(0, 10));
    }

    @Test public void everyAvatarHopMustBeHttpsWithoutCredentials() {
        assertNotNull(NativeDataPolicy.avatarUrl("https://cdn.example.test/photo/17.png?version=2"));
        for (String value : new String[]{null, "http://cdn.example.test/a.png", "data:image/png;base64,abc",
            "file:///a.png", "https://user:password@cdn.example.test/a.png", "https://cdn.example.test:8443/a.png",
            "https://cdn.example.test/a.png#fragment", "https://cdn.example.test/a.png\r\nX-Test: value"}) {
            assertNull(value, NativeDataPolicy.avatarUrl(value));
        }
    }

    @Test public void imageHeadersCannotRequestUnboundedRasterAllocation() {
        assertEquals(1, NativeDataPolicy.avatarSampleSize(128, 256));
        assertEquals(4, NativeDataPolicy.avatarSampleSize(1024, 768));
        assertEquals(16, NativeDataPolicy.avatarSampleSize(4096, 4096));
        assertEquals(32, NativeDataPolicy.avatarSampleSize(8192, 2048));
        assertEquals(0, NativeDataPolicy.avatarSampleSize(8192, 8192));
        assertEquals(0, NativeDataPolicy.avatarSampleSize(Integer.MAX_VALUE, 1));
        assertEquals(0, NativeDataPolicy.avatarSampleSize(0, 64));
        assertEquals(0, NativeDataPolicy.avatarSampleSize(-1, 64));
    }
}
