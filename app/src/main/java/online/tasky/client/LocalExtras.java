package online.tasky.client;

import android.content.Context;
import org.json.*;
import java.util.Iterator;

/** Profile-bound extras. Never return credentials or execute imported code. */
final class LocalExtras {
    private static final Object LOCK=new Object();
    static JSONObject dock(Context c,String id,JSONObject request)throws Exception{
        synchronized(LOCK){TokenVault vault=TokenVault.shared(c);if(id==null||!id.equals(vault.activeId()))throw new IllegalArgumentException();
            JSONObject extra=vault.extra(id,"localExtras");
            if("write".equals(request.optString("action"))){
                JSONObject source=request.optJSONObject("collapsed");
                if(source==null)extra.remove("collapsed");else{
                    long task=NativeDataPolicy.positiveId(source.opt("id"));long work=source.getLong("work_time");
                    if(task==0||work<0||work>ProfilePolicy.MAX_JS_INTEGER)throw new IllegalArgumentException();
                    long stamp=source.optLong("stamp",0);if(stamp<0||stamp>ProfilePolicy.MAX_JS_INTEGER)throw new IllegalArgumentException();
                    String state=source.optString("state", "");
                    extra.put("collapsed",new JSONObject().put("id",task).put("running",source.getBoolean("running")).put("work_time",work).put("stamp",stamp==0?JSONObject.NULL:stamp).put("hidden",source.optBoolean("hidden",false)).put("state",java.util.Arrays.asList("open","done","review","deferred").contains(state)?state:JSONObject.NULL));
                }
                vault.extra(id,"localExtras",extra);
            }else if(!"read".equals(request.optString("action")))throw new IllegalArgumentException();
            return new JSONObject().put("collapsed",extra.optJSONObject("collapsed")==null?JSONObject.NULL:extra.optJSONObject("collapsed"));
        }
    }
    static JSONObject icons(Context c,String id,JSONObject request)throws Exception{
        synchronized(LOCK){TokenVault vault=TokenVault.shared(c);if(id==null||!id.equals(vault.activeId()))throw new IllegalArgumentException();
            JSONObject extra=vault.extra(id,"localExtras");String action=request.optString("action");
            if("write".equals(action)){
                JSONObject input=request.getJSONObject("catalogue"),clean=new JSONObject();if(input.length()>2000)throw new IllegalArgumentException();
                Iterator<String> keys=input.keys();while(keys.hasNext()){
                    String key=keys.next();if(!key.matches("[1-9][0-9]{0,3}")||Integer.parseInt(key)>2000)throw new IllegalArgumentException();
                    JSONObject item=input.getJSONObject(key);
                    if(item.has("png")){
                        String png=item.getString("png"),name=item.getString("name");
                        if(!name.matches("icofont-[a-z0-9-]{1,100}")||png.length()>16000||!png.matches("data:image/png;base64,[A-Za-z0-9+/=]+"))throw new IllegalArgumentException();
                        byte[] bytes=android.util.Base64.decode(png.substring(22),android.util.Base64.NO_WRAP);
                        if(bytes.length<24||bytes[0]!=(byte)0x89||bytes[1]!='P'||bytes[2]!='N'||bytes[3]!='G')throw new IllegalArgumentException();
                        android.graphics.BitmapFactory.Options options=new android.graphics.BitmapFactory.Options();options.inJustDecodeBounds=true;android.graphics.BitmapFactory.decodeByteArray(bytes,0,bytes.length,options);
                        if(options.outWidth<1||options.outWidth>96||options.outHeight<1||options.outHeight>96)throw new IllegalArgumentException();
                        clean.put(key,new JSONObject().put("png",png).put("name",name));continue;
                    }
                    JSONArray view=item.getJSONArray("viewBox"),paths=item.getJSONArray("paths"),next=new JSONArray();
                    if(view.length()!=4||paths.length()<1||paths.length()>64)throw new IllegalArgumentException();
                    for(int i=0;i<4;i++){double n=view.getDouble(i);if(!Double.isFinite(n)||(i>=2&&n<=0))throw new IllegalArgumentException();}
                    for(int i=0;i<paths.length();i++){JSONObject path=paths.getJSONObject(i);String d=path.getString("d");if(d.length()>65536||!d.matches("\\s*[Mm][MmZzLlHhVvCcSsQqTtAa0-9eE+.,\\s-]*"))throw new IllegalArgumentException();JSONObject entry=new JSONObject().put("d",d);if(path.optBoolean("stroke")){double width=path.optDouble("width",1.8);if(!Double.isFinite(width)||width<=0||width>1000)throw new IllegalArgumentException();entry.put("stroke",true).put("width",width);}next.put(entry);}
                    clean.put(key,new JSONObject().put("viewBox",view).put("paths",next));
                }
                extra.put("icons",clean);vault.extra(id,"localExtras",extra);
            }else if("clear".equals(action)){extra.remove("icons");vault.extra(id,"localExtras",extra);}else if(!"read".equals(action))throw new IllegalArgumentException();
            return new JSONObject().put("catalogue",extra.optJSONObject("icons")==null?new JSONObject():extra.optJSONObject("icons"));
        }
    }
    static void remove(Context c,String id){} // All extras are removed atomically with the encrypted profile.
}
