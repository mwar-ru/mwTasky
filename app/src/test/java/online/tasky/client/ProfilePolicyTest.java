package online.tasky.client;

import java.util.Collections;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.Test;
import static org.junit.Assert.*;

/** Pure Java checks: no Android JSONObject or Keystore stubs are executed by JUnit. */
public class ProfilePolicyTest {
    private static Map<String, Object> map(Object... pairs) {
        Map<String, Object> result = new LinkedHashMap<>();
        for (int i = 0; i < pairs.length; i += 2) result.put((String) pairs[i], pairs[i + 1]);
        return result;
    }
    private static List<Object> list(Object... values) { return Arrays.asList(values); }
    private static String repeat(char value, int times) {
        char[] result = new char[times]; Arrays.fill(result, value); return new String(result);
    }
    @Test public void filterPeriodsAndNamedFiltersUseTheSameAllowlist() {
        Map<String,Object> input=map("created_period","week","created_from","stale","task_created_to","2026-01-01 14:25","ignored","discard");
        Map<String,Object> clean=map("created_period","week","task_created_to","2026-01-01 14:25");
        Map<String,Object> shelf=map("notifications",map("last",input,"saved",list(map("name","Test","filter",input))));
        assertEquals(map("notifications",clean,"filterShelf",map("notifications",map("last",clean,"saved",list(map("name","Test","filter",clean))))),
            UiStatePolicy.sanitize(map("notifications",input,"filterShelf",shelf)));
        assertThrows(IllegalArgumentException.class,()->UiStatePolicy.sanitize(map("notifications",map("created_period","bad"))));
    }
    @Test public void tokensAreDistinctFromDisplayIdentity() {
        assertTrue(ProfilePolicy.token("valid-key-A"));
        assertTrue(ProfilePolicy.sameToken("valid-key-A", "valid-key-A"));
        assertFalse(ProfilePolicy.sameToken("valid-key-A", "valid-key-B"));
        assertFalse(ProfilePolicy.token("key\nheader"));
        assertFalse(ProfilePolicy.token(" key"));
        assertFalse(ProfilePolicy.token(repeat('x', 8193)));
        assertTrue(ProfilePolicy.profileId("f66c0733-a72e-4e41-b363-01aa0a7fe9bb"));
        assertFalse(ProfilePolicy.profileId("2118:10"));
        assertFalse(ProfilePolicy.profileId("valid-key-A"));
    }
    @Test public void thumbnailsCannotContainNetworkOrExecutableContent() {
        assertTrue(ProfilePolicy.thumbnail(null));
        assertFalse(ProfilePolicy.thumbnail("https://example.test/photo.png"));
        assertFalse(ProfilePolicy.thumbnail("data:image/svg+xml,<svg onload='alert(1)'/>"));
        assertFalse(ProfilePolicy.thumbnail("data:image/png;base64,iVBORw0KGgo" + repeat('A', 32768)));
    }
    @Test public void aSavedProfileCannotSilentlyChangeItsAccountOrUser() {
        assertTrue(ProfilePolicy.sameIdentity(2118, 10, 2118, 10));
        assertFalse(ProfilePolicy.sameIdentity(2118, 10, 2119, 10));
        assertFalse(ProfilePolicy.sameIdentity(2118, 10, 2118, 11));
        assertFalse(ProfilePolicy.sameIdentity(0, 10, 0, 10));
        assertFalse(ProfilePolicy.sameIdentity(2118, 0, 2118, 0));
    }
    @Test public void stateAllowsKnownUserChoicesAndRemovesTokensAndPagination() {
        Map<String, Object> input = new LinkedHashMap<>();
        input.put("version", 1);
        input.put("token", "must-never-be-stored-as-ui-state");
        input.put("profileId", "spoofed-scope");
        input.put("tasks", map("mine", true, "preset", "custom", "filters",
            map("state[]", list("open"), "projects[]", list(303), "cursor", "old-page", "limit", 30)));
        input.put("boards", map("301", map("mode", "list", "stageId", 1205, "states", list("open", "review"))));
        input.put("recentTaskIds", list(5513, 5514));
        input.put("drafts", map("5513", map("text", "Черновик", "replyId", "66f1c0a2b3e4d5f6a7b8c9d0", "updatedAt", 1796411463995L)));
        Map<String, Object> output = UiStatePolicy.sanitize(input);
        assertFalse(output.containsKey("token"));
        assertFalse(output.containsKey("profileId"));
        Map<?, ?> tasks = (Map<?, ?>) output.get("tasks"), filters = (Map<?, ?>) tasks.get("filters");
        assertEquals(true, tasks.get("mine"));
        assertEquals(list(303L), filters.get("projects[]"));
        assertFalse(filters.containsKey("cursor"));
        assertFalse(filters.containsKey("limit"));
        Map<?, ?> drafts = (Map<?, ?>) output.get("drafts"), draft = (Map<?, ?>) drafts.get("5513");
        assertEquals("Черновик", draft.get("text"));
    }
    @Test public void invalidStateCannotSilentlyTruncateOrCoerceIdentities() {
        assertThrows(IllegalArgumentException.class, () -> UiStatePolicy.sanitize(map("recentTaskIds", list("5513"))));
        assertThrows(IllegalArgumentException.class, () -> UiStatePolicy.sanitize(map("recentTaskIds", list(5513.5))));
        assertThrows(IllegalArgumentException.class, () -> UiStatePolicy.sanitize(map("recentTaskIds", Collections.nCopies(13, 5513))));
        assertThrows(IllegalArgumentException.class, () -> UiStatePolicy.sanitize(map("drafts", map("5513", map("text", repeat('x', 8001))))));
        assertThrows(IllegalArgumentException.class, () -> UiStatePolicy.sanitize(map("drafts", map("5513", map("replyId", 17)))));
        assertThrows(IllegalArgumentException.class, () -> UiStatePolicy.sanitize(map("boards", map("../301", map("mode", "board")))));
        assertThrows(IllegalArgumentException.class, () -> UiStatePolicy.sanitize(map("tasks", map("filters", map("state[]", list("closed"))))));
        assertThrows(IllegalArgumentException.class, () -> UiStatePolicy.sanitize(map("version", 2)));
    }
    @Test public void recentDoneHoursAcceptsOnlyTheSupportedRange() {
        for (int hours : new int[]{0, 1, 24, 168}) {
            assertEquals((long) hours, UiStatePolicy.sanitize(map("recentDoneHours", hours)).get("recentDoneHours"));
        }
        for (Object invalid : new Object[]{-1, 169, 1.5, "24", null}) {
            assertThrows(IllegalArgumentException.class, () -> UiStatePolicy.sanitize(map("recentDoneHours", invalid)));
        }
    }
    @Test public void customFiltersRemainBoundedAndDatesKeepTheirCalendarValues() {
        String field = "65a1f0c2e4b0a1b2c3d4e5f7";
        Map<String, Object> source = map("tasks", map("filters", map(
            "complete_to", "2031-07-18 18:45", "sort", map(field, "asc"), "cfields", map(field, list(1482, "Высокий")))));
        Map<?, ?> result = (Map<?, ?>) ((Map<?, ?>) UiStatePolicy.sanitize(source).get("tasks")).get("filters");
        assertEquals("2031-07-18 18:45", result.get("complete_to"));
        assertThrows(IllegalArgumentException.class, () -> UiStatePolicy.sanitize(map("tasks", map("filters", map("sort", map("unknown", "asc"))))));
        assertThrows(IllegalArgumentException.class, () -> UiStatePolicy.sanitize(map("tasks", map("filters", map("cfields", map(field, Double.NaN))))));
    }
    @Test public void automaticImagePreviewsAcceptsOnlyBoolean() {
        assertEquals(false, UiStatePolicy.sanitize(map("autoImagePreviews",false)).get("autoImagePreviews"));
        assertEquals(true, UiStatePolicy.sanitize(map("autoImagePreviews",true)).get("autoImagePreviews"));
        assertThrows(IllegalArgumentException.class, () -> UiStatePolicy.sanitize(map("autoImagePreviews","false")));
    }
    @Test public void feedModeAndDescriptionDraftsAreValidated() {
        assertEquals("full", UiStatePolicy.sanitize(map("feedDisplay", "full")).get("feedDisplay"));
        assertThrows(IllegalArgumentException.class, () -> UiStatePolicy.sanitize(map("feedDisplay", "raw")));
        assertEquals(true, UiStatePolicy.sanitize(map("sharedFeeds", true)).get("sharedFeeds"));
        assertThrows(IllegalArgumentException.class, () -> UiStatePolicy.sanitize(map("sharedFeeds", "true")));
        assertEquals(map("category","archive"), UiStatePolicy.sanitize(map("railNotifications",map("category","archive"))).get("railNotifications"));
        assertEquals("compact", UiStatePolicy.sanitize(map("railFeedDisplay", "compact")).get("railFeedDisplay"));
        assertThrows(IllegalArgumentException.class, () -> UiStatePolicy.sanitize(map("railFeedDisplay", "raw")));
        Map<String,Object> draft=map("text", "description", "base", "10:123:456");
        assertEquals(map("5513", draft), UiStatePolicy.sanitize(map("descriptionDrafts", map("5513", draft))).get("descriptionDrafts"));
        assertThrows(IllegalArgumentException.class, () -> UiStatePolicy.sanitize(map("descriptionDrafts", map("5513", map("text", "draft", "base", "invalid")))));
    }
    @Test public void userPresetsStoreOnlyNamesAndActiveSelectionIds() {
        Map<String,Object> preset=map("name","Релиз","userIds",list(17,22,17),"login","private@example.test");
        assertEquals(list(map("name","Релиз","userIds",list(17L,22L))),UiStatePolicy.sanitize(map("userPresets",list(preset))).get("userPresets"));
        assertThrows(IllegalArgumentException.class,()->UiStatePolicy.sanitize(map("userPresets",list(map("name","Мой отдел","userIds",list(10))))));
        assertThrows(IllegalArgumentException.class,()->UiStatePolicy.sanitize(map("userPresets",list(map("name","Пустой","userIds",list())))));
        assertThrows(IllegalArgumentException.class,()->UiStatePolicy.sanitize(map("userPresets",list(map("name","Релиз","userIds",list("17"))))));
    }
    @Test public void appearanceIntensityAcceptsOnlyIntegerPercent() {
        for (int valid : new int[]{0, 1, 50, 100})
            assertEquals(map("intensity",valid), UiStatePolicy.sanitize(map("appearance",map("intensity",valid))).get("appearance"));
        for (Object invalid : new Object[]{-1, 101, 2.5, "50", true})
            assertThrows(IllegalArgumentException.class, () -> UiStatePolicy.sanitize(map("appearance",map("intensity",invalid))));
    }
    @Test public void appearanceElementEffectsAreValidated() {
        for (int valid : new int[]{0, 35, 100})
            assertEquals(map("noiseIntensity",valid,"patternElements",true), UiStatePolicy.sanitize(map("appearance",map("noiseIntensity",valid,"patternElements",true))).get("appearance"));
        for (Object invalid : new Object[]{-1,101,1.5,"50"})
            assertThrows(IllegalArgumentException.class, () -> UiStatePolicy.sanitize(map("appearance",map("noiseIntensity",invalid))));
        assertThrows(IllegalArgumentException.class, () -> UiStatePolicy.sanitize(map("appearance",map("patternElements","true"))));
    }
    @Test public void appearanceEffectsAllowOnlyKnownPatternsAndBooleanNoise() {
        for (String pattern : new String[]{"none","dots","grid","diagonal","waves","diamonds","illustrations"})
            assertEquals(map("noise",true,"pattern",pattern), UiStatePolicy.sanitize(map("appearance",map("noise",true,"pattern",pattern))).get("appearance"));
        assertEquals(map("noise",false), UiStatePolicy.sanitize(map("appearance",map("noise",false))).get("appearance"));
        for (Object invalid : new Object[]{"url(x)","other",1,null})
            assertThrows(IllegalArgumentException.class, () -> UiStatePolicy.sanitize(map("appearance",map("pattern",invalid))));
        for (Object invalid : new Object[]{"true",1,null})
            assertThrows(IllegalArgumentException.class, () -> UiStatePolicy.sanitize(map("appearance",map("noise",invalid))));
    }
    @Test public void appearanceAllowsOnlyModesAndHexColors() {
        assertEquals(map("mode","dark","first","#abcdef","second","#123456","gradient",true),
            UiStatePolicy.sanitize(map("appearance",map("mode","dark","first","#ABCDEF","second","#123456","gradient",true,"unknown","ignore"))).get("appearance"));
        for (String invalid : new String[]{"red", "#123", "#1234567", "url(x)"})
            assertThrows(IllegalArgumentException.class, () -> UiStatePolicy.sanitize(map("appearance",map("light",invalid))));
        assertEquals(map("light","#abcdef","dark","#123456"), UiStatePolicy.sanitize(map("appearance",map("light","#ABCDEF","dark","#123456"))).get("appearance"));
        assertThrows(IllegalArgumentException.class, () -> UiStatePolicy.sanitize(map("appearance",map("gradient","true"))));
        assertThrows(IllegalArgumentException.class, () -> UiStatePolicy.sanitize(map("appearance",map("mode","other"))));
    }
}
