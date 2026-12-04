package online.tasky.client;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

/** Platform-independent validation at the encrypted profile boundary. */
final class ProfilePolicy {
    static final int MAX_PROFILES = 12;
    static final int MAX_STATE_BYTES = 256 * 1024;
    static final int MAX_VAULT_BYTES = 4 * 1024 * 1024;
    static final int MAX_THUMBNAIL_CHARS = 32 * 1024;
    static final long MAX_JS_INTEGER = 9007199254740991L;
    private ProfilePolicy() {}

    static boolean token(String token) {
        if (token == null || token.isEmpty() || token.length() > 8192) return false;
        for (int i = 0; i < token.length(); i++) if (token.charAt(i) < 33 || token.charAt(i) > 126) return false;
        return true;
    }
    static boolean sameToken(String a, String b) {
        return a != null && b != null && MessageDigest.isEqual(a.getBytes(StandardCharsets.UTF_8), b.getBytes(StandardCharsets.UTF_8));
    }
    static boolean sameIdentity(long accountId, long userId, long otherAccountId, long otherUserId) {
        return accountId > 0 && userId > 0 && accountId == otherAccountId && userId == otherUserId;
    }
    static boolean profileId(String value) {
        return value != null && value.matches("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}");
    }
    static boolean thumbnail(String value) {
        return value == null || value.length() <= MAX_THUMBNAIL_CHARS &&
            value.startsWith("data:image/png;base64,iVBORw0KGgo") && value.matches("data:image/png;base64,[A-Za-z0-9+/]+={0,2}");
    }
    static String label(Object value, int limit, String fallback) {
        if (!(value instanceof String) || ((String) value).isEmpty()) return fallback;
        String text = (String) value;
        if (text.length() <= limit) return text;
        int end = Character.isHighSurrogate(text.charAt(limit - 1)) ? limit - 1 : limit;
        return text.substring(0, end);
    }
    static long integer(Object value, boolean positive) {
        if (!(value instanceof Integer) && !(value instanceof Long)) throw new IllegalArgumentException("integer");
        long result = ((Number) value).longValue();
        if (result < (positive ? 1 : 0) || result > MAX_JS_INTEGER) throw new IllegalArgumentException("integer");
        return result;
    }
    static boolean idKey(String value) {
        if (value == null || !value.matches("[1-9][0-9]{0,15}")) return false;
        try { return Long.parseLong(value) <= MAX_JS_INTEGER; }
        catch (NumberFormatException ignored) { return false; }
    }
}
