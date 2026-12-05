package online.tasky.client;

import java.net.URI;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Untrusted incoming intents must not route a task outside its workspace. */
final class TaskLinkPolicy {
    private static final Pattern TASK = Pattern.compile("^https://([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\\.tasky\\.online/tasks/([1-9][0-9]{0,15})/?(?:[?#][^\\s]*)?$", Pattern.CASE_INSENSITIVE);
    static String taskUrl(String text) {
        if (text == null || text.length() > 2048) return null;
        Matcher match = TASK.matcher(text.trim());
        if (!match.matches()) return null;
        try {
            long id = Long.parseLong(match.group(2));
            if (id > 9007199254740991L) return null;
            return "https://" + match.group(1).toLowerCase(Locale.ROOT) + ".tasky.online/tasks/" + id;
        } catch (NumberFormatException e) { return null; }
    }
    static boolean webUrl(String text) {
        if (text == null || text.length() > 8192) return false;
        try {
            URI uri = URI.create(text);
            return ("https".equalsIgnoreCase(uri.getScheme()) || "http".equalsIgnoreCase(uri.getScheme())) &&
                uri.getHost() != null && uri.getRawUserInfo() == null;
        } catch (IllegalArgumentException e) { return false; }
    }
}
