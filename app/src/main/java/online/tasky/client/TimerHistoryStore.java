package online.tasky.client;

import android.content.Context;
import android.content.SharedPreferences;

/** Active immutable profile scope; new timer IDs live in the encrypted profile vault. */
final class TimerHistoryStore {
    private final TokenVault vault;
    private final SharedPreferences legacy;
    private String scope;
    private long generation;

    TimerHistoryStore(Context context, TokenVault vault) {
        this.vault = vault;
        legacy = context.getSharedPreferences("tasky_timer_history", Context.MODE_PRIVATE);
    }
    boolean activate(String profileId) {
        if (!ProfilePolicy.profileId(profileId)) throw new IllegalArgumentException();
        boolean changed = scope != null && !scope.equals(profileId);
        if (!profileId.equals(scope)) generation++;
        scope = profileId;
        return changed;
    }
    long generation() { return generation; }
    Long read() throws Exception { return scope == null ? null : vault.timer(scope); }
    void write(long taskId) throws Exception {
        if (scope == null || taskId <= 0) throw new IllegalArgumentException();
        vault.timer(scope, taskId);
    }
    void clear() throws Exception {
        if (scope == null) throw new IllegalArgumentException();
        vault.timer(scope, null);
    }
    void deactivate() {
        if (scope != null) generation++;
        scope = null;
    }
    Long legacy(long accountId, long userId) {
        try {
            long value = legacy.getLong(NativeDataPolicy.historyKey(accountId, userId), 0);
            return value > 0 ? value : null;
        } catch (ClassCastException ignored) { return null; }
    }
    void forgetLegacy(long accountId, long userId) {
        // Destination is already durably encrypted; a cleanup failure does not invalidate login.
        try { legacy.edit().remove(NativeDataPolicy.historyKey(accountId, userId)).commit(); }
        catch (RuntimeException ignored) { }
    }
}
