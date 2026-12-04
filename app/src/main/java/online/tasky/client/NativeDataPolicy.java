package online.tasky.client;

import okhttp3.HttpUrl;

/** Small, pure limits shared by the native avatar and timer-history boundaries. */
final class NativeDataPolicy {
    static final int AVATAR_BYTES = 2 * 1024 * 1024;
    static final int AVATAR_EDGE = 256;
    private NativeDataPolicy() {}

    static long positiveId(Object value) {
        // JSONObject represents integral JSON numbers as Integer or Long. Do not
        // coerce strings, floating point values, booleans or truncated numbers.
        if (!(value instanceof Integer) && !(value instanceof Long)) return 0;
        long id = ((Number) value).longValue();
        return id > 0 ? id : 0;
    }

    static String historyKey(long accountId, long userId) {
        if (accountId <= 0 || userId <= 0) throw new IllegalArgumentException();
        return "last_task_" + accountId + "_" + userId;
    }

    static HttpUrl avatarUrl(String raw) {
        if (raw == null || raw.isEmpty() || raw.length() > 4096) return null;
        for (int i = 0; i < raw.length(); i++) if (Character.isISOControl(raw.charAt(i))) return null;
        try {
            HttpUrl url = HttpUrl.get(raw);
            return "https".equals(url.scheme()) && url.port() == 443 &&
                url.username().isEmpty() && url.password().isEmpty() && url.fragment() == null ? url : null;
        } catch (IllegalArgumentException error) { return null; }
    }

    static int avatarSampleSize(int width, int height) {
        if (width <= 0 || height <= 0 || width > 8192 || height > 8192 ||
            (long) width * height > 16L * 1024 * 1024) return 0;
        int sample = 1;
        while ((Math.max(width, height) + sample - 1) / sample > AVATAR_EDGE) sample *= 2;
        return sample;
    }
}
