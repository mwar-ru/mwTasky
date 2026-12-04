package online.tasky.client;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.SystemClock;
import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import okhttp3.Authenticator;
import okhttp3.Call;
import okhttp3.CookieJar;
import okhttp3.HttpUrl;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;

/** Public images only: no API client, credentials, cookies, HTML or SVG reach WebView. */
final class AvatarLoader {
    private static final int REGISTRY_LIMIT = 2048, CACHE_LIMIT = 48, CACHE_BYTES = 4 * 1024 * 1024;
    private final Object lock = new Object();
    private final LinkedHashMap<Long, Source> sources = new LinkedHashMap<>(16, .75f, true);
    private final LinkedHashMap<Long, Cached> cache = new LinkedHashMap<>(16, .75f, true);
    private final Set<Call> calls = new HashSet<>();
    private final OkHttpClient client = new OkHttpClient.Builder()
        .cookieJar(CookieJar.NO_COOKIES).authenticator(Authenticator.NONE).proxyAuthenticator(Authenticator.NONE)
        .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
        .connectTimeout(8, TimeUnit.SECONDS).readTimeout(10, TimeUnit.SECONDS)
        .callTimeout(15, TimeUnit.SECONDS).build();
    private long generation;
    private int cacheBytes;
    private boolean closed;

    private static final class Source {
        final HttpUrl url;
        Source(HttpUrl url) { this.url = url; }
    }
    private static final class Cached {
        final Source source;
        final String dataUrl;
        final long expires;
        final int bytes;
        Cached(Source source, String dataUrl) {
            this.source = source; this.dataUrl = dataUrl;
            expires = SystemClock.elapsedRealtime() + (dataUrl == null ? 60_000 : 600_000);
            bytes = dataUrl == null ? 32 : dataUrl.length() * 2;
        }
    }

    void register(long userId, String photo, boolean invalidate) {
        HttpUrl url = NativeDataPolicy.avatarUrl(photo);
        synchronized (lock) {
            if (closed || userId <= 0) return;
            Source previous = sources.get(userId);
            if (!invalidate && previous != null && previous.url.equals(url)) return;
            removeCache(userId);
            if (url == null) sources.remove(userId);
            else sources.put(userId, new Source(url));
            while (sources.size() > REGISTRY_LIMIT) {
                Long oldest = sources.keySet().iterator().next();
                sources.remove(oldest); removeCache(oldest);
            }
        }
    }

    String load(long userId) {
        final Source source;
        final long epoch;
        synchronized (lock) {
            if (closed || (source = sources.get(userId)) == null) return null;
            epoch = generation;
            Cached hit = cache.get(userId);
            if (hit != null && hit.source == source && hit.expires > SystemClock.elapsedRealtime()) return hit.dataUrl;
            removeCache(userId);
        }
        String result = null;
        try { result = fetch(source.url, epoch); }
        catch (IOException | RuntimeException ignored) { /* Initials remain usable offline or for invalid images. */ }
        synchronized (lock) {
            if (closed || epoch != generation || sources.get(userId) != source) return null;
            Cached entry = new Cached(source, result);
            removeCache(userId); cache.put(userId, entry); cacheBytes += entry.bytes;
            while (cache.size() > CACHE_LIMIT || cacheBytes > CACHE_BYTES) {
                removeCache(cache.keySet().iterator().next());
            }
            return result;
        }
    }

    private String fetch(HttpUrl url, long epoch) throws IOException {
        // Each hop builds a fresh request with no inherited headers or credentials.
        for (int redirects = 0; redirects <= 3; redirects++) {
            Request request = new Request.Builder().url(url)
                .header("Accept", "image/png,image/jpeg,image/webp,image/gif").get().build();
            Call call;
            synchronized (lock) {
                if (closed || generation != epoch) return null;
                call = client.newCall(request); calls.add(call);
            }
            try (Response response = call.execute()) {
                if (response.isRedirect()) {
                    String location = response.header("Location");
                    HttpUrl next = location == null ? null : url.resolve(location);
                    url = next == null ? null : NativeDataPolicy.avatarUrl(next.toString());
                    if (url == null || redirects == 3) return null;
                    continue;
                }
                if (!response.isSuccessful()) return null;
                ResponseBody body = response.body();
                if (body == null || body.contentLength() > NativeDataPolicy.AVATAR_BYTES) return null;
                byte[] image;
                try (InputStream input = body.byteStream(); ByteArrayOutputStream output = new ByteArrayOutputStream()) {
                    byte[] buffer = new byte[8192];
                    int count;
                    while ((count = input.read(buffer)) != -1) {
                        synchronized (lock) { if (closed || generation != epoch) return null; }
                        if (output.size() + count > NativeDataPolicy.AVATAR_BYTES) return null;
                        output.write(buffer, 0, count);
                    }
                    image = output.toByteArray();
                }
                synchronized (lock) { if (closed || generation != epoch) return null; }
                return rasterize(image);
            } finally { synchronized (lock) { calls.remove(call); } }
        }
        return null;
    }

    private static String rasterize(byte[] bytes) {
        return rasterize(bytes, NativeDataPolicy.AVATAR_EDGE);
    }

    static String thumbnail(String dataUrl) {
        if (dataUrl == null || !dataUrl.startsWith("data:image/png;base64,") || dataUrl.length() > 1024 * 1024) return null;
        try {
            String result = rasterize(Base64.decode(dataUrl.substring("data:image/png;base64,".length()), Base64.NO_WRAP), 64);
            return ProfilePolicy.thumbnail(result) ? result : null;
        } catch (RuntimeException ignored) { return null; }
    }

    private static String rasterize(byte[] bytes, int outputEdge) {
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bounds);
        int sample = NativeDataPolicy.avatarSampleSize(bounds.outWidth, bounds.outHeight);
        if (sample == 0) return null;
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inSampleSize = sample; options.inScaled = false;
        options.inPreferredConfig = Bitmap.Config.ARGB_8888;
        Bitmap bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.length, options);
        if (bitmap == null) return null;
        Bitmap scaled = bitmap;
        try {
            int edge = Math.max(bitmap.getWidth(), bitmap.getHeight());
            if (edge > outputEdge) {
                double ratio = (double) outputEdge / edge;
                scaled = Bitmap.createScaledBitmap(bitmap,
                    Math.max(1, (int) Math.round(bitmap.getWidth() * ratio)),
                    Math.max(1, (int) Math.round(bitmap.getHeight() * ratio)), true);
            }
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            if (!scaled.compress(Bitmap.CompressFormat.PNG, 100, output) || output.size() > 512 * 1024) return null;
            return "data:image/png;base64," + Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP);
        } finally {
            if (scaled != bitmap) scaled.recycle();
            bitmap.recycle();
        }
    }

    private void removeCache(Long id) {
        Cached removed = cache.remove(id);
        if (removed != null) cacheBytes -= removed.bytes;
    }

    void reset() {
        synchronized (lock) {
            generation++;
            for (Call call : calls) call.cancel();
            sources.clear(); cache.clear(); cacheBytes = 0;
        }
    }

    void close() {
        synchronized (lock) { closed = true; reset(); }
        client.dispatcher().cancelAll(); client.connectionPool().evictAll();
    }
}
