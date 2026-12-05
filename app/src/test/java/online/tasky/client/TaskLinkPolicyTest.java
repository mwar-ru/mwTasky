package online.tasky.client;
import org.junit.Test;
import static org.junit.Assert.*;
public class TaskLinkPolicyTest {
    @Test public void acceptsOnlyTaskWorkspaceUrls() {
        assertEquals("https://domain.tasky.online/tasks/393094", TaskLinkPolicy.taskUrl("https://domain.tasky.online/tasks/393094"));
        assertEquals("https://domain.tasky.online/tasks/393094", TaskLinkPolicy.taskUrl("https://DOMAIN.tasky.online/tasks/393094/?a=1#x"));
        for (String url : new String[]{"http://domain.tasky.online/tasks/1", "https://domain.tasky.online.evil.test/tasks/1", "https://domain.tasky.online@evil.test/tasks/1", "https://domain.tasky.online/tasks/0", "https://domain.tasky.online/tasks/1/other", "https://domain.tasky.online/tasks/9999999999999999", "https://domain.tasky.online:443/tasks/1", "javascript:alert(1)"}) assertNull(url, TaskLinkPolicy.taskUrl(url));
    }
    @Test public void externalLinksCannotUseArbitrarySchemes() {
        assertTrue(TaskLinkPolicy.webUrl("https://example.test/a"));
        assertFalse(TaskLinkPolicy.webUrl("javascript:alert(1)"));
        assertFalse(TaskLinkPolicy.webUrl("file:///etc/passwd"));
        assertFalse(TaskLinkPolicy.webUrl("https://a@evil.test/"));
    }
}
