package online.tasky.client;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Explicit UI-state v1 allowlist. Unknown fields never reach persistent storage. */
final class UiStatePolicy {
    private UiStatePolicy() {}
    static Map<String, Object> sanitize(Map<String, Object> source) {
        Map<String, Object> out = new LinkedHashMap<>();
        if (source.containsKey("version")) {
            if (ProfilePolicy.integer(source.get("version"), true) != 1) throw invalid();
            out.put("version", 1);
        }
        if (source.containsKey("appearance")) {
            Map<String,Object> input = object(source.get("appearance")), clean = new LinkedHashMap<>();
            if (input.containsKey("mode")) clean.put("mode", choice(input.get("mode"), "system", "light", "dark"));
            for (String key : new String[]{"first", "second", "light", "dark"}) {
                if (!input.containsKey(key)) continue;
                String color = text(input.get(key), 7);
                if (!color.matches("#[a-fA-F0-9]{6}")) throw invalid();
                clean.put(key, color.toLowerCase(java.util.Locale.ROOT));
            }
            if (input.containsKey("gradient")) {
                if (!(input.get("gradient") instanceof Boolean)) throw invalid();
                clean.put("gradient", input.get("gradient"));
            }
            for (String key : new String[]{"intensity", "cardSpread", "patternBrightness"}) {
                if (!input.containsKey(key)) continue;
                long percent = ProfilePolicy.integer(input.get(key), false);
                if (percent > 100) throw invalid();
                clean.put(key, (int) percent);
            }
            if (input.containsKey("noise")) {
                if (!(input.get("noise") instanceof Boolean)) throw invalid();
                clean.put("noise", input.get("noise"));
            }
            if (input.containsKey("noiseIntensity")) {
                long noiseIntensity = ProfilePolicy.integer(input.get("noiseIntensity"), false);
                if (noiseIntensity > 100) throw invalid();
                clean.put("noiseIntensity", (int) noiseIntensity);
            }
            if (input.containsKey("boardMinimap")) {
                if (!(input.get("boardMinimap") instanceof Boolean)) throw invalid();
                clean.put("boardMinimap", input.get("boardMinimap"));
            }
            if (input.containsKey("smallCommentImages")) {
                if (!(input.get("smallCommentImages") instanceof Boolean)) throw invalid();
                clean.put("smallCommentImages", input.get("smallCommentImages"));
            }
            if (input.containsKey("smallDescriptionImages")) {
                if (!(input.get("smallDescriptionImages") instanceof Boolean)) throw invalid();
                clean.put("smallDescriptionImages", input.get("smallDescriptionImages"));
            }
            if (input.containsKey("patternElements")) {
                if (!(input.get("patternElements") instanceof Boolean)) throw invalid();
                clean.put("patternElements", input.get("patternElements"));
            }
            if (input.containsKey("pattern")) clean.put("pattern", choice(input.get("pattern"), "none", "dots", "grid", "diagonal", "waves", "diamonds", "illustrations"));
            out.put("appearance", clean);
        }
        if(source.containsKey("autoImagePreviews")){
            if(!(source.get("autoImagePreviews") instanceof Boolean))throw invalid();out.put("autoImagePreviews",source.get("autoImagePreviews"));
        }
        if(source.containsKey("recentDoneHours")){
            long hours=ProfilePolicy.integer(source.get("recentDoneHours"),false);
            if(hours>168)throw invalid();out.put("recentDoneHours",hours);
        }
        if (source.containsKey("tasks")) out.put("tasks", tasks(object(source.get("tasks"))));
        if (source.containsKey("projects")) out.put("projects", projects(object(source.get("projects"))));
        if (source.containsKey("taskDisplay")) {
            Map<String,Object> input = object(source.get("taskDisplay"));
            Map<String,Object> display = cardSettings(input, true);
            if (input.containsKey("vertical")) {
                display.put("vertical", cardSettings(object(input.get("vertical")), false));
            }
            out.put("taskDisplay", display);
        }
        if (source.containsKey("sharedFeeds")) {
            if (!(source.get("sharedFeeds") instanceof Boolean)) throw invalid();
            out.put("sharedFeeds",source.get("sharedFeeds"));
        }
        if (source.containsKey("railNotifications")) out.put("railNotifications",notifications(object(source.get("railNotifications"))));
        if (source.containsKey("notifications")) out.put("notifications", notifications(object(source.get("notifications"))));
        if (source.containsKey("reports")) out.put("reports",reports(object(source.get("reports"))));
        if (source.containsKey("searchAliases")) out.put("searchAliases", text(source.get("searchAliases"), 8000));
        if (source.containsKey("filterShelf")) out.put("filterShelf",filterShelf(object(source.get("filterShelf"))));
        if (source.containsKey("boards")) out.put("boards", boards(object(source.get("boards"))));
        if (source.containsKey("recentTaskIds")) out.put("recentTaskIds", ids(source.get("recentTaskIds"), 12));
        if (source.containsKey("drafts")) out.put("drafts", drafts(object(source.get("drafts"))));
        if (source.get("sounds") instanceof Map) out.put("sounds", source.get("sounds"));
        if (source.get("ai") instanceof Map) out.put("ai", source.get("ai"));
        if (source.containsKey("userPresets")) out.put("userPresets", userPresets(source.get("userPresets")));
        if (source.containsKey("timerDockMode")) out.put("timerDockMode", choice(source.get("timerDockMode"), "expanded", "collapsed", "hidden"));
        if (source.containsKey("feedDisplay")) out.put("feedDisplay", choice(source.get("feedDisplay"), "compact", "full"));
        if (source.containsKey("railFeedDisplay")) out.put("railFeedDisplay", choice(source.get("railFeedDisplay"), "compact", "full"));
        if (source.containsKey("descriptionDrafts")) out.put("descriptionDrafts", descriptionDrafts(object(source.get("descriptionDrafts"))));
        return out;
    }
    private static IllegalArgumentException invalid() { return new IllegalArgumentException("Invalid UI state"); }
    @SuppressWarnings("unchecked") private static Map<String, Object> object(Object value) {
        if (!(value instanceof Map)) throw invalid();
        Map<?, ?> map = (Map<?, ?>) value;
        for (Object key : map.keySet()) if (!(key instanceof String)) throw invalid();
        return (Map<String, Object>) map;
    }
    private static Map<String,Object> cardSettings(Map<String,Object> input, boolean includeEvents) {
        Map<String,Object> display = new LinkedHashMap<>();
        for (String key : new String[]{"projects","assignee","deadline","closed","activity","time",
                "number","author","created","participants","status","deferred","events"}) {
            if ((!includeEvents && "events".equals(key)) || !input.containsKey(key)) continue;
            if (!(input.get(key) instanceof Boolean)) throw invalid();
            display.put(key, input.get(key));
        }
        if (input.containsKey("custom")) {
            List<String> custom = new ArrayList<>();
            for (Object value : list(input.get("custom"), 512)) {
                String field = text(value, 24);
                if (!field.matches("[0-9a-f]{24}")) throw invalid();
                if (!custom.contains(field)) custom.add(field);
            }
            display.put("custom", custom);
        }
        if (input.containsKey("layout")) {
            List<String> layout = new ArrayList<>();
            for (Object value : list(input.get("layout"), 526)) {
                String token = text(value, 25);
                if (!token.matches("[!?]?(completion|title|projects|assignee|deadline|closed|activity|time|number|author|created|participants|status|deferred|[0-9a-f]{24})")) throw invalid();
                layout.add(token);
            }
            display.put("layout", layout);
        }
        if (input.containsKey("fieldLabels")) {
            Map<String,Object> labels = object(input.get("fieldLabels"));
            if (labels.size() > 525) throw invalid();
            for (Map.Entry<String,Object> entry : labels.entrySet()) {
                if (!(entry.getValue() instanceof Boolean) ||
                    !entry.getKey().matches("title|projects|assignee|deadline|closed|activity|time|number|author|created|participants|status|deferred|[0-9a-f]{24}")) throw invalid();
            }
            display.put("fieldLabels", new LinkedHashMap<>(labels));
        }
        if (input.containsKey("fieldWrap")) {
            Map<String,Object> wraps = object(input.get("fieldWrap"));
            if (wraps.size() > 524) throw invalid();
            for (Map.Entry<String,Object> entry : wraps.entrySet()) {
                if (!entry.getKey().matches("title|assignee|deadline|closed|activity|time|number|author|created|participants|status|deferred|[0-9a-f]{24}")) throw invalid();
                choice(entry.getValue(), "words", "letters");
            }
            display.put("fieldWrap", new LinkedHashMap<>(wraps));
        }
        if (input.containsKey("fieldAlign")) {
            Map<String,Object> alignment = object(input.get("fieldAlign"));
            if (alignment.size() > 526) throw invalid();
            for (Map.Entry<String,Object> entry : alignment.entrySet()) {
                if (!entry.getKey().matches("completion|title|projects|assignee|deadline|closed|activity|time|number|author|created|participants|status|deferred|[0-9a-f]{24}")) throw invalid();
                choice(entry.getValue(), "center", "right");
            }
            display.put("fieldAlign", new LinkedHashMap<>(alignment));
        }
        if (input.containsKey("keepText")) {
            List<String> keep = new ArrayList<>();
            for (Object value : list(input.get("keepText"), 525)) {
                String key = text(value, 24);
                if (!key.matches("title|projects|assignee|deadline|closed|activity|time|number|author|created|participants|status|deferred|[0-9a-f]{24}")) throw invalid();
                if (!keep.contains(key)) keep.add(key);
            }
            display.put("keepText", keep);
        }
        return display;
    }

    private static String text(Object value, int limit) {
        if (!(value instanceof String) || ((String) value).length() > limit) throw invalid();
        return (String) value;
    }
    private static String choice(Object value, String... allowed) {
        if (!(value instanceof String) || !Arrays.asList(allowed).contains(value)) throw invalid();
        return (String) value;
    }
    private static List<?> list(Object value, int limit) {
        if (!(value instanceof List) || ((List<?>) value).size() > limit) throw invalid();
        return (List<?>) value;
    }
    private static List<Object> ids(Object value, int limit) {
        List<Object> out = new ArrayList<>();
        for (Object item : list(value, limit)) out.add(ProfilePolicy.integer(item, true));
        return out;
    }
    private static List<Object> userPresets(Object value) {
        List<Object> out = new ArrayList<>();
        java.util.Set<String> names = new java.util.HashSet<>();
        for (Object item : list(value, 30)) {
            Map<String,Object> preset = object(item), clean = new LinkedHashMap<>();
            String name = text(preset.get("name"), 80).trim();
            String key = name.toLowerCase(java.util.Locale.ROOT);
            if (name.isEmpty() || "мой отдел".equals(key) || !names.add(key)) throw invalid();
            List<Object> userIds = new ArrayList<>(new java.util.LinkedHashSet<>(ids(preset.get("userIds"), 100)));
            if (userIds.isEmpty()) throw invalid();
            clean.put("name",name);clean.put("userIds",userIds);out.add(clean);
        }
        return out;
    }
    private static List<Object> states(Object value) {
        List<Object> out = new ArrayList<>();
        for (Object item : list(value, 4)) out.add(choice(item, "open", "review", "done", "deferred"));
        return out;
    }
    private static void string(Map<String, Object> input, Map<String, Object> out, String key, int limit) {
        if (input.containsKey(key)) out.put(key, text(input.get(key), limit));
    }
    private static void idList(Map<String, Object> input, Map<String, Object> out, String key) {
        if (input.containsKey(key)) out.put(key, ids(input.get(key), 100));
    }
    private static void zeroOne(Map<String, Object> input, Map<String, Object> out, String key) {
        if (input.containsKey(key)) {
            long value = ProfilePolicy.integer(input.get(key), false);
            if (value > 1) throw invalid();
            out.put(key, value);
        }
    }
    private static void periods(Map<String,Object> input, Map<String,Object> clean, String... names) {
        for (String name : names) {
            String key = name + "_period";
            if (!input.containsKey(key)) continue;
            clean.put(key, choice(input.get(key),"today","week","lastWeek","month","lastMonth","threeMonths","sixMonths","year","lastYear"));
            clean.remove(name + "_from");
            clean.remove(name + "_to");
        }
    }
    private static Object snapshot(String key, Object value) {
        Map<String,Object> input=object(value), clean=new LinkedHashMap<>();
        if ("tasks".equals(key)) return tasks(input);
        if ("projects".equals(key)) return projects(input);
        if ("notifications".equals(key)||"railNotifications".equals(key)) return notifications(input);
        if ("reports".equals(key)) return reports(input);
        if ("people".equals(key)) {
            string(input,clean,"query",200);
            if(input.containsKey("group"))clean.put("group",ProfilePolicy.integer(input.get("group"),false));
            return clean;
        }
        if (key.startsWith("reportProject:")) {
            string(input,clean,"closed_from",25);string(input,clean,"closed_to",25);
            periods(input,clean,"closed");
            return clean;
        }
        String id=key.substring("board:".length());
        clean.put(id,input);
        return boards(clean).get(id);
    }
    private static Map<String,Object> filterShelf(Map<String,Object> source) {
        Map<String,Object> out=new LinkedHashMap<>();
        for(Map.Entry<String,Object> item:source.entrySet()){
            String key=item.getKey();
            if(!key.matches("tasks|projects|notifications|railNotifications|reports|people|(?:board|reportProject):[1-9][0-9]{0,14}")) continue;
            Map<String,Object> input=object(item.getValue()), clean=new LinkedHashMap<>();
            if(input.containsKey("last"))clean.put("last",snapshot(key,input.get("last")));
            List<Object> saved=new ArrayList<>();
            if(input.containsKey("saved"))for(Object raw:list(input.get("saved"),10)){
                Map<String,Object> entry=object(raw), pair=new LinkedHashMap<>();
                pair.put("name",text(entry.get("name"),60));
                pair.put("filter",snapshot(key,entry.get("filter")));
                saved.add(pair);
            }
            clean.put("saved",saved);
            out.put(key,clean);
        }
        return out;
    }
    private static Map<String,Object> reports(Map<String,Object> input) {
        Map<String,Object> clean=new LinkedHashMap<>();
        if(input.containsKey("preset"))clean.put("preset",choice(input.get("preset"),"department","previous","current","custom"));
        if(input.containsKey("query")){
            Map<String,Object> q=object(input.get("query")), next=new LinkedHashMap<>();
            idList(q,next,"group_id[]");if(q.containsKey("state[]"))next.put("state[]",states(q.get("state[]")));
            for(String key:new String[]{"created_from","created_to","closed_from","closed_to"})string(q,next,key,25);
            periods(q,next,"created","closed");
            clean.put("query",next);
        }
        return clean;
    }
    private static Map<String, Object> tasks(Map<String, Object> input) {
        Map<String, Object> out = new LinkedHashMap<>();
        if (input.containsKey("mine")) {
            if (!(input.get("mine") instanceof Boolean)) throw invalid();
            out.put("mine", input.get("mine"));
        }
        if (input.containsKey("preset")) out.put("preset", choice(input.get("preset"), "all", "mine_active", "overdue", "review", "done", "deferred", "custom"));
        string(input, out, "query", 200);
        if (input.containsKey("filters")) {
            Map<String, Object> filter = object(input.get("filters")), clean = new LinkedHashMap<>();
            if (filter.containsKey("state[]")) clean.put("state[]", states(filter.get("state[]")));
            for (String key : new String[]{"id[]", "resp_id[]", "created_by[]", "projects[]", "resp_group_ids", "author_group_ids"}) idList(filter, clean, key);
            for (String key : new String[]{"complete_from", "complete_to", "created_from", "created_to", "closed_from", "closed_to"}) string(filter, clean, key, 32);
            if (filter.containsKey("sort")) clean.put("sort", sort(object(filter.get("sort")), false));
            periods(filter,clean,"created","closed","complete");
            if (filter.containsKey("cfields")) clean.put("cfields", custom(object(filter.get("cfields"))));
            out.put("filters", clean);
        }
        return out;
    }
    private static Map<String, Object> projects(Map<String, Object> input) {
        Map<String, Object> out = new LinkedHashMap<>();
        string(input, out, "query", 200);
        if (input.containsKey("filters")) {
            Map<String, Object> filter = object(input.get("filters")), clean = new LinkedHashMap<>();
            if (filter.containsKey("id")) clean.put("id", ProfilePolicy.integer(filter.get("id"), true));
            zeroOne(filter, clean, "favorite"); idList(filter, clean, "users[]");
            if (filter.containsKey("sort")) clean.put("sort", sort(object(filter.get("sort")), true));
            out.put("filters", clean);
        }
        return out;
    }
    private static Map<String, Object> notifications(Map<String, Object> input) {
        Map<String, Object> out = new LinkedHashMap<>();
        if (input.containsKey("category")) out.put("category", choice(input.get("category"), "active", "archive"));
        zeroOne(input, out, "readed"); idList(input, out, "owner_id[]");
        for (String key : new String[]{"created_from", "created_to", "task_created_from", "task_created_to"}) string(input, out, key, 32);
        periods(input,out,"created","task_created");
        if (input.containsKey("types[]")) {
            List<Object> types = new ArrayList<>();
            for (Object item : list(input.get("types[]"), 30)) types.add(text(item, 80));
            out.put("types[]", types);
        }
        return out;
    }
    private static Map<String, Object> sort(Map<String, Object> input, boolean project) {
        if (input.size() > 1) throw invalid();
        Map<String, Object> out = new LinkedHashMap<>();
        for (Map.Entry<String, Object> entry : input.entrySet()) {
            String key = entry.getKey();
            boolean known = project ? "created_at".equals(key) :
                Arrays.asList("created_at", "created_by", "resp_id", "status", "complete_at", "closed_at").contains(key) || key.matches("[0-9a-f]{24}");
            if (!known) throw invalid();
            out.put(key, choice(entry.getValue(), "asc", "desc"));
        }
        return out;
    }
    private static Object scalar(Object value) {
        if (value instanceof String) return text(value, 500);
        if (value instanceof Boolean) return value;
        if (value instanceof Number && Double.isFinite(((Number) value).doubleValue())) return value;
        throw invalid();
    }
    private static Map<String, Object> custom(Map<String, Object> input) {
        if (input.size() > 20) throw invalid();
        Map<String, Object> out = new LinkedHashMap<>();
        for (Map.Entry<String, Object> entry : input.entrySet()) {
            if (!entry.getKey().matches("[0-9a-f]{24}")) throw invalid();
            Object value = entry.getValue();
            if (value instanceof List) {
                List<Object> values = new ArrayList<>();
                for (Object item : list(value, 100)) values.add(scalar(item));
                out.put(entry.getKey(), values);
            } else out.put(entry.getKey(), scalar(value));
        }
        return out;
    }
    private static Map<String, Object> boards(Map<String, Object> input) {
        if (input.size() > 30) throw invalid();
        Map<String, Object> out = new LinkedHashMap<>();
        for (Map.Entry<String, Object> entry : input.entrySet()) {
            if (!ProfilePolicy.idKey(entry.getKey())) throw invalid();
            Map<String, Object> board = object(entry.getValue()), clean = new LinkedHashMap<>();
            if (board.containsKey("mode")) clean.put("mode", choice(board.get("mode"), "board", "list"));
            if (board.containsKey("stageIds")) clean.put("stageIds", ids(board.get("stageIds"), 1000));
            if (board.containsKey("stageId")) clean.put("stageId", board.get("stageId") == null ? null : ProfilePolicy.integer(board.get("stageId"), true));
            if (board.containsKey("states")) clean.put("states", states(board.get("states")));
            out.put(entry.getKey(), clean);
        }
        return out;
    }
    private static Map<String, Object> descriptionDrafts(Map<String, Object> input) {
        if (input.size() > 5) throw invalid();
        Map<String, Object> out = new LinkedHashMap<>();
        for (Map.Entry<String, Object> entry : input.entrySet()) {
            if (!ProfilePolicy.idKey(entry.getKey())) throw invalid();
            Map<String, Object> draft = object(entry.getValue()), clean = new LinkedHashMap<>();
            clean.put("text", text(draft.get("text"), 100000));
            String base = text(draft.get("base"), 32);
            if (!base.matches("[0-9]{1,7}:[a-f0-9]{1,8}:[a-f0-9]{1,8}")) throw invalid();
            clean.put("base", base);
            if (draft.containsKey("updatedAt")) clean.put("updatedAt", ProfilePolicy.integer(draft.get("updatedAt"), false));
            out.put(entry.getKey(), clean);
        }
        return out;
    }
    private static Map<String, Object> drafts(Map<String, Object> input) {
        if (input.size() > 20) throw invalid();
        Map<String, Object> out = new LinkedHashMap<>();
        for (Map.Entry<String, Object> entry : input.entrySet()) {
            if (!ProfilePolicy.idKey(entry.getKey())) throw invalid();
            Map<String, Object> draft = object(entry.getValue()), clean = new LinkedHashMap<>();
            string(draft, clean, "text", 8000);
            if (draft.containsKey("replyId")) {
                Object reply = draft.get("replyId");
                if (reply != null && (!(reply instanceof String) || !((String) reply).matches("[0-9a-f]{24}"))) throw invalid();
                clean.put("replyId", reply);
            }
            if (draft.containsKey("updatedAt")) clean.put("updatedAt", ProfilePolicy.integer(draft.get("updatedAt"), false));
            out.put(entry.getKey(), clean);
        }
        return out;
    }
}
