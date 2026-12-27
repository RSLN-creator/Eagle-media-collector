# Real Microsoft Edge MV3 integration: isolated profile + synthetic local Eagle only.
import base64,io,json,os,pathlib,re,shutil,sys,tempfile,threading,time,http.server,urllib.parse,math,hashlib
from PIL import Image,ImageChops
from playwright.sync_api import sync_playwright
from profile_fixture import timeline_html,check_snapshot,instrument_collector
ROOT=pathlib.Path(__file__).resolve().parent.parent
EDGE=pathlib.Path(sys.argv[1])
tmp=pathlib.Path(tempfile.mkdtemp(prefix="eagle-edge-fixture-",dir=ROOT.parent))
sent=[];rows=[];held=[];hits=[];library_path="edge-fixture-only.library";folderTree=[{"id":"root","name":"Fixture root","children":[]}];folderCreates=[];folderLock=threading.Lock()
if os.environ.get("EAGLE_EDGE_PRIVATE_ONLY") or os.environ.get("EAGLE_EDGE_EMBEDDED_ONLY"):folderTree[0]["name"]="LOCAL_FOLDER_ONLY_E42"
VIDEO=re.search(r'^VIDEO_FIXTURE="([^"]+)"', (ROOT/"native-extension/test-native-gecko.py").read_text(encoding="utf8"),re.M).group(1)
def media_url(post,i):return "https://pbs.twimg.com/media/EdgeFixture"+post+str(i)+".png"
def gif_url(post,i):return "https://video.twimg.com/tweet_video/EdgeGif"+post+str(i)+".mp4"
def poster_url(post,i):return "https://pbs.twimg.com/tweet_video_thumb/EdgeGif"+post+str(i)+".jpg"
def metadata(post):
 if post in ("121","122","123","124","125"):
  target="996" if post=="121" else post;handle="quoted" if post=="121" else "fixture"
  poster=media_url(post,1) if post=="121" else "https://pbs.twimg.com/ext_tw_video_thumb/300000000000000"+target+"/pu/img/x.jpg"
  if os.environ.get("EAGLE_EDGE_GATED_VIDEO_ONLY") and post=="123":poster="https://pbs.twimg.com/media/HiddenFixture?format=jpg&name=orig"
  url="https://video.twimg.com/ext_tw_video/300000000000000"+target+"/pu/vid/avc1/"
  row={"rest_id":target,"legacy":{"id_str":target,"full_text":"Fixture delayed video","extended_entities":{"media":[{"type":"video","id_str":"300000000000000"+target,"expanded_url":"https://x.com/"+handle+"/status/"+target+"/video/1","media_url_https":poster,"video_info":{"variants":[{"content_type":"video/mp4","bitrate":100000,"url":url+"320x180/x.mp4"},{"content_type":"video/mp4","bitrate":2500000,"url":url+"1280x720/x.mp4"}]}}]}}}
  return {"parent":{"rest_id":post,"legacy":{"id_str":post,"full_text":"Quote"},"quoted_status_result":{"result":row}}} if post=="121" else row
 if post=="103":
  media=[{"type":"animated_gif","id_str":"103"+str(i),"expanded_url":"https://x.com/fixture/status/103/video/"+str(i),"media_url_https":poster_url(post,i),"video_info":{"variants":[{"content_type":"video/mp4","url":gif_url(post,i)}]}} for i in range(1,6)]
 else:
  n=2 if post in ("102","130") else 4 if post=="109" else 6 if post=="110" else 1
  media=[{"type":"photo","id_str":post+str(i),"expanded_url":"https://x.com/fixture/status/"+post+"/photo/"+str(i),"media_url_https":media_url(post,i)} for i in range(1,n+1)]
 return {"rest_id":post,"legacy":{"id_str":post,"full_text":"Synthetic fixture","extended_entities":{"media":media}}}
def png(color,size=(128,64)):
 image=Image.new("RGB",size,color);buf=io.BytesIO();image.save(buf,format="PNG");return buf.getvalue()
PREV=[png(c) for c in ((223,41,49),(31,135,214),(34,210,128),(220,178,35),(118,64,190))]
LARGE={}
if os.environ.get("EAGLE_EDGE_LARGE"):
 import numpy as np
 for i,c in enumerate(((220,30,30),(30,200,30),(30,30,220),(220,170,20)),1):
  rng=np.random.default_rng(408+i);data=rng.integers(0,256,(2250,2250,3),dtype=np.uint8);data[0:280,0:280]=c
  out=io.BytesIO();Image.fromarray(data).save(out,format="JPEG",quality=94,subsampling=0);LARGE[i]=out.getvalue()
def page_html(post):
 if post=="121":
  gallery='<article id="quoted" data-testid="tweet" style="margin:3px;width:280px;height:150px;border:1px solid #aaa"><a href="https://x.com/quoted/status/996"><time>Jan 2</time></a><div data-testid="tweetText">Single video quotation</div><img width="110" height="60" src="'+media_url(post,1)+'"><button aria-label="Play video" onclick="window.played++">Play</button></article>';extra='window.played=0;'
 elif post in ("122","123","124","125"):
  gallery='<div data-testid="videoPlayer" style="width:120px;height:80px"><img width="120" height="60" src="https://pbs.twimg.com/ext_tw_video_thumb/300000000000000'+post+'/pu/img/x.jpg"><button aria-label="Play video" onclick="window.played++">Play</button></div>';extra='window.played=0;'
 elif post=="103":
  players=[]
  for i in range(1,6):
   node=('<video controls preload="auto" width="90" height="44" poster="'+poster_url(post,i)+'"></video>') if i<=2 else ('<img width="70" height="35" src="'+poster_url(post,i)+'"><button aria-label="Play video" onclick="window.lazyActivated++">Play</button>')
   players.append('<div data-testid="videoPlayer" style="width:90px;height:60px">'+node+'</div>')
  gallery='<div id="gallery" style="display:flex;flex-wrap:wrap">'+''.join(players)+'</div>'
  extra='window.lazyActivated=0;for(const v of document.querySelectorAll("video")){v.src=URL.createObjectURL(new Blob([Uint8Array.from(atob("'+VIDEO+'"),c=>c.charCodeAt(0))],{type:"video/webm"}));v.load();}'
 else:
  n=2 if post in ("102","130") else 4 if post=="109" else 6 if post=="110" else 1
  gallery='<div id="gallery" style="display:flex;flex-wrap:wrap;gap:3px">'+''.join('<a href="https://x.com/fixture/status/'+post+'/photo/'+str(i)+'"><img data-testid="tweetPhoto" width="110" height="52" style="object-fit:contain" src="'+media_url(post,i)+'"></a>' for i in range(1,n+1))+'</div>'
  extra=''
 height=1000 if post=="104" else 360 if post in ("103","121") else 290
 overlay='<div id="obstruction" style="position:fixed;left:60px;top:50px;width:40px;height:25px;background:#f0f;pointer-events:none;z-index:999"></div>' if post=="105" else ''
 metadata_fetch=('setTimeout(()=>fetch("/i/api/graphql/fixture/TweetDetail?post='+post+'").catch(()=>{}),2200);' if post in ("122","124","125") else '' if post=="123" else 'fetch("/i/api/graphql/fixture/TweetDetail?post='+post+'").catch(()=>{});')
 return f'''<!doctype html><meta charset=utf-8><style>
 body{{margin:0;background:#cf1100;color:#111}}article{{margin:14px 20px;box-sizing:border-box;width:352px;padding:13px;border:2px solid #111;background:#fcfcfc}}
 #adjacent{{height:100px;background:#1122cc;color:white}}#marker{{width:120px;height:40px;background:#00e1a1}}#stripes{{width:100px;height:16px;background:repeating-linear-gradient(to right,#000 0px,#000 1px,#fff 1px,#fff 2px)}}
 </style><article id="card" data-testid="tweet" style="height:{height}px">
 <div data-testid="User-Name"><a href="/fixture">Fixture author</a> <a href="/fixture">@fixture</a></div>
 <a href="https://x.com/fixture/status/{post}"><time datetime="2026-01-02T12:00:00Z">Jan 2</time></a>
 <div data-testid="tweetText">Real Edge native post<br>Translated fixture</div><div id="marker"></div><div id="stripes"></div>{gallery}
 <div role="group" style="display:flex;gap:20px;align-items:center;width:100%;height:38px"><button data-engagement-action="reply">Reply</button><button data-engagement-action="like">Like</button><button data-testid="bookmark">Bookmark</button></div>
 </article><article id="adjacent">UNRELATED CARD</article>{overlay}<script>window.pageAPI=[typeof GM_getValue,typeof EagleAdapter,typeof EagleBrowser];{metadata_fetch}{extra}</script>'''
class Handler(http.server.BaseHTTPRequestHandler):
 def log_message(self,*args):pass
 def respond(self,body,typ):
  self.send_response(200);self.send_header("Content-Type",typ);self.send_header("Content-Length",str(len(body)));self.end_headers();self.wfile.write(body)
 def obj(self,data):self.respond(json.dumps({"status":"success","data":data}).encode(),"application/json")
 def do_GET(self):
  p=urllib.parse.urlparse(self.path);q=urllib.parse.parse_qs(p.query);hits.append((p.path,q))
  if p.path=="/i/api/graphql/fixture/TweetDetail":return self.obj(metadata(q.get("post",["101"])[0]))
  if p.path=="/original":
   i=int(q["i"][0]);post=q["post"][0]
   return self.respond(LARGE[i],"image/jpeg") if post=="109" else self.respond(PREV[i-1],"image/png")
  if p.path=="/fixture":return self.respond(timeline_html().encode(),"text/html; charset=utf-8")
  if p.path in ("/api/v2/library/info","/api/library/info"):return self.obj({"path":library_path})
  if p.path=="/api/item/list":
   limit=int(q.get("limit",["100"])[0]);offset=int(q.get("offset",["0"])[0]);return self.obj(rows[offset*limit:(offset+1)*limit])
  if p.path=="/api/v2/item/get":
   target=q.get("url",[None])[0];id=q.get("id",[None])[0];limit=int(q.get("limit",["20"])[0])
   if os.environ.get("EAGLE_EDGE_SPA_ONLY") and target and any(target.endswith('/'+x) for x in ('915','916')):time.sleep(.7)
   found=[r for r in rows if r["url"]==target or r["id"]==id];return self.obj({"data":found[:limit],"total":len(found),"offset":0,"limit":limit})
  if p.path=="/api/item/info":
   id=q.get("id",[""])[0];record=next((r for r in rows if r["id"]==id),None)
   if record is None and os.environ.get("EAGLE_EDGE_SNAPSHOT_STATUS_ONLY"):return self.send_error(500)
   return self.obj(record)
  if p.path=="/api/folder/list":return self.obj(folderTree)
  if p.path=="/api/tag/list":return self.obj(["LOCAL_TAG_ONLY_E42"] if os.environ.get("EAGLE_EDGE_PRIVATE_ONLY") else [])
  return self.respond(page_html(q.get("post",["101"])[0]).encode(),"text/html; charset=utf-8")
 def do_POST(self):
  data=json.loads(self.rfile.read(int(self.headers["Content-Length"])))
  if self.path=="/api/folder/create":
   with folderLock:
    if data["parent"]!="root":self.send_error(404);return
    child={"id":"folder-"+str(len(folderCreates)+1),"name":data["folderName"],"children":[]}
    folderCreates.append(dict(data));folderTree[0]["children"].append(child)
   return self.obj(child)
  if self.path!="/api/item/addFromURL":self.send_error(404);return
  sent.append(data)
  if "/status/111/" in data.get("website",""):
   return self.respond(json.dumps({"status":"error","message":"fixture rejection LOCAL_FOLDER_ONLY_E42 C:/private/local-path token-fixture-secret"}).encode(),"application/json")
  if os.environ.get("EAGLE_EDGE_LARGE_ONLY"):print("MOCK POST",len(data.get("url","")),data.get("website"),str(data.get("name",""))[-12:],flush=True)
  typ="png" if data["url"].startswith("data:") else "mp4" if ".mp4" in data["url"] else "png"
  record={"id":"edge-"+str(len(sent)),"name":data["name"],"url":data["website"],"ext":typ,"isDeleted":False,"annotation":data.get("annotation",""),"tags":data.get("tags",[]),"folders":[data["folderId"]] if data.get("folderId") else []}
  if os.environ.get("EAGLE_EDGE_COLLAGE_TERMINAL_ONLY") and data["url"].startswith("data:") and data["website"].endswith("/status/130"):
   return self.respond(json.dumps({"status":"error","message":"fixture rejected collage"}).encode(),"application/json")
  if os.environ.get("EAGLE_EDGE_MIXED_TERMINAL_ONLY"):held.append(record)
  elif os.environ.get("EAGLE_EDGE_COLLAGE_TERMINAL_ONLY") and data["url"].startswith("data:") and data["website"].endswith("/status/102"):held.append(record)
  else:threading.Timer(.15,lambda:rows.insert(0,record)).start()
  self.obj({})
server=http.server.ThreadingHTTPServer(("127.0.0.1",0),Handler);threading.Thread(target=server.serve_forever,daemon=True).start();origin=f"http://127.0.0.1:{server.server_address[1]}"
source=pathlib.Path(os.environ.get("EAGLE_EDGE_DIR",ROOT/"native-extension/dist-edge"))
addon=tmp/"addon";shutil.copytree(source,addon)
manifest=json.loads((addon/"manifest.json").read_text(encoding="utf8"))
# The disposable personal fixture alone matches loopback; production has exact X hosts.
if "http://127.0.0.1/*" not in manifest["host_permissions"]:manifest["host_permissions"].append("http://127.0.0.1/*")
if os.environ.get("EAGLE_EDGE_STANDARD_ONLY"):
 manifest["host_permissions"]=[x for x in manifest["host_permissions"] if x!="<all_urls>"];manifest["optional_host_permissions"]=["<all_urls>"]
else:
 if "<all_urls>" not in manifest["host_permissions"]:manifest["host_permissions"].append("<all_urls>")
 manifest.pop("optional_host_permissions",None)
for script in manifest["content_scripts"]:script["matches"]=["http://127.0.0.1/*"]
for resource in manifest.get("web_accessible_resources",[]):resource["matches"]=["http://127.0.0.1/*"]
(addon/"manifest.json").write_text(json.dumps(manifest),encoding="utf8")
for f in ("policy.js","collector.js"):
 path=addon/f;code=path.read_text(encoding="utf8").replace('const FIXTURE_ORIGIN = "";',f'const FIXTURE_ORIGIN = "{origin}";').replace('http://localhost:41595',origin)
 if f=="collector.js" and os.environ.get("EAGLE_EDGE_LARGE_ONLY"):
  code=code.replace("let CONFIRM_TIMEOUT_MS = 45000;","let CONFIRM_TIMEOUT_MS = 6000;")
  anchor="const available=it=>{const key=itemKeyOf(it,normalizeNameKey(it.name));return !excludedKeys.has(key)&&!nativeReceiptClaimed(key);};"
  code=code.replace(anchor,anchor+'document.documentElement.dataset.fixtureReceiptDebug=JSON.stringify({epoch:library.epoch,expectedEpoch,statusId,entry:entries.map(e=>({name:e.name,type:e.type,collage:e.collage})),recent:recent.map(it=>({id:it.id,name:it.name,url:it.url,ext:it.ext,available:available(it),match:itemMatchesSaveEntry(entries[0],it,statusId,false)}))});')
 if f=="collector.js" and os.environ.get("EAGLE_EDGE_PROFILE_ONLY"):code=instrument_collector(code)
 path.write_text(code,encoding="utf8")
bg=addon/"background.js";code=bg.read_text(encoding="utf8")
# Fixture routing occurs only AFTER the real pbs policy validates the URL.
old='const res=await fetch(req.url,{'
new=r'const fixture=req.binary&&req.url.match(/EdgeFixture(\d{3})([1-4])\.png(?:\?|$)/);const destination=fixture?"'+origin+'/original?post="+fixture[1]+"&i="+fixture[2]:req.url;const res=await fetch(destination,{'
assert code.count(old)==1;code=code.replace(old,new).replace('res.url!==req.url','res.url!==destination')
code=code.replace('const raw=String(error?.message||"");','const raw=String(error?.message||"");globalThis.fixtureCaptureFailure=raw;')
if os.environ.get("EAGLE_EDGE_EMBEDDED_ONLY"):
 code='globalThis.fixturePrivateTrace=[];\n'+code
 for a,b in [('record.closed=true;nativeFrameRequests.delete','fixturePrivateTrace.push(["finish",accepted,unavailable,record.mode]);record.closed=true;nativeFrameRequests.delete'),('check.resolve(msg.ok===true&&','fixturePrivateTrace.push(["checked",msg.ok,msg.frameId,msg.documentId,f?.frameId,f?.documentId]);check.resolve(msg.ok===true&&'),('const changes=nativeFrameChanges(record.mode,msg.changes);','const changes=nativeFrameChanges(record.mode,msg.changes);fixturePrivateTrace.push(["complete",msg.changes,changes]);'),('if(Object.keys(changes).length)await EagleBrowser.storage.local.set(changes);','fixturePrivateTrace.push(["storage",changes]);if(Object.keys(changes).length)await EagleBrowser.storage.local.set(changes);')]:
  assert a in code,a;code=code.replace(a,b,1)
if os.environ.get("EAGLE_EDGE_SPA_ONLY"):
 anchor='  if(message.kind==="native-inline-request"&&';idx=code.index(anchor);code=code[:idx]+'  if(message.kind==="native-inline-request")EagleBrowser.tabs.get(sender.tab.id).then(t=>(globalThis.fixtureSPA ||= []).push({sender:sender.url,tab:sender.tab.url,live:t.url,page:message.page,doc:sender.documentId}));\n'+code[idx:]
bg.write_text(code,encoding="utf8")
capture_file=addon/"edge-capture.js";capture_code=capture_file.read_text(encoding="utf8").replace("const size=EaglePolicy.pngDimensions(full);","const size=EaglePolicy.pngDimensions(full);globalThis.fixtureCaptureGeometry={size,capture};")
capture_file.write_text(capture_code,encoding="utf8")
with sync_playwright() as playwright:
 ctx=playwright.chromium.launch_persistent_context(str(tmp/"profile"),executable_path=str(EDGE),headless=True,
  no_viewport=True,
  args=["--headless=new","--window-size=1150,940","--force-device-scale-factor=1.25","--disable-extensions-except="+str(addon),"--load-extension="+str(addon),"--no-first-run","--disable-background-networking","--proxy-server=http://127.0.0.1:9","--proxy-bypass-list=localhost;127.0.0.1"],ignore_default_args=["--disable-extensions"])
 try:
  worker=ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker",timeout=15000)
  info=worker.evaluate("({name:chrome.runtime.getManifest().name,version:chrome.runtime.getManifest().version,worker:typeof ServiceWorkerGlobalScope==='function',serialization:chrome.runtime.getManifest().message_serialization})")
  assert info["worker"] and info["serialization"]=="structured_clone",info
  print("ACTUAL EDGE",ctx.browser.version if ctx.browser else "persistent",info,flush=True)
  ext=worker.url.split("/")[2]
  thumbnail_hits=[]
  def route_img(route):
   u=route.request.url;thumbnail_hits.append(u)
   if "EdgeFixture1103.png" in u and "fixture-reload" not in u:
    return route.abort()
   m=re.search(r"([1-6])\.(?:png|jpg)",u)
   route.fulfill(status=200,body=PREV[(int(m.group(1))-1)%len(PREV)] if m else PREV[0],content_type="image/png")
  ctx.route("https://pbs.twimg.com/**",route_img)
  page=ctx.pages[0] if ctx.pages else ctx.new_page()
  page.on("pageerror",lambda e:print("PAGEERROR",str(e)[:180],flush=True))
  direct="#card .eagle-bar-btn:not(.eagle-gear):not(.eagle-native-snapshot)"
  def nav(post):
   page.goto(origin+"/?post="+post);page.bring_to_front();page.locator("#card .eagle-native-snapshot").wait_for(timeout=12000)
   assert page.evaluate("window.pageAPI")==["undefined","undefined","undefined"]
  def state(s,timeout=20):
   page.wait_for_function("s=>document.querySelector('.eagle-save-preview.show:not(.eagle-native-toast)')?.dataset.previewState===s",arg=s,timeout=timeout*1000)
  def snapshot_state(s,timeout=20):
   page.wait_for_function("s=>document.querySelector('.eagle-native-toast')?.dataset.previewState===s",arg=s,timeout=timeout*1000)
  def click(sel):page.locator(sel).click(timeout=8000)
  if os.environ.get("EAGLE_EDGE_MIXED_TERMINAL_ONLY"):
   nav('102');page.evaluate("""()=>{window.termTrace=[];let seen=new WeakSet();new MutationObserver(()=>{for(const n of document.querySelectorAll('.eagle-terminal-receipt.show'))if(!seen.has(n)){seen.add(n);window.termTrace.push({kind:n.dataset.receiptKind,state:n.dataset.previewState,count:n.querySelectorAll('.eagle-sp-thumb').length,pixels:!!n.querySelector('.eagle-sp-thumb :is(canvas,img,.eagle-native-snapshot-pixels)')});}}).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['class','data-preview-state']});}""");old=len(sent);click(direct);deadline=time.monotonic()+12
   while len(sent)<old+2 and time.monotonic()<deadline:page.wait_for_timeout(50)
   assert len(sent)==old+2;page.locator('#gallery img').first.hover();page.locator('.eagle-collage-fab.show').wait_for(timeout=8000);click('.eagle-collage-fab');page.locator('.eagle-collage-stage canvas').wait_for();click('.eagle-panel-mask button.eagle-btn.primary');deadline=time.monotonic()+12
   while len(sent)<old+3 and time.monotonic()<deadline:page.wait_for_timeout(50)
   assert len(sent)==old+3;click('#card .eagle-native-snapshot');deadline=time.monotonic()+15
   while len(held)<4 and time.monotonic()<deadline:page.wait_for_timeout(50)
   assert len(held)==4,(len(held),sent);snap=next(r for r in held if r['ext']=='png' and 'Native post screenshot' in r.get('annotation',''));collage=next(r for r in held if r['url'].endswith('/status/102') and r is not snap);media=[r for r in held if '/photo/' in r['url']];rows.insert(0,snap);page.wait_for_function("window.termTrace.some(x=>x.kind==='snapshot'&&x.state==='confirmed')",timeout=15000);rows[0:0]=media;page.wait_for_function("window.termTrace.some(x=>x.kind==='media'&&x.state==='confirmed')",timeout=15000);rows.insert(0,collage);page.wait_for_function("window.termTrace.some(x=>x.kind==='collage'&&x.state==='confirmed')",timeout=15000)
   trace=page.evaluate('window.termTrace');assert [x['kind'] for x in trace]==['snapshot','media','collage'] and all(x['pixels'] and x['count']>=1 for x in trace),trace;print('PASS Edge actual concurrent mixed A media B collage C screenshot, each true terminal in receipt order',trace,flush=True);raise SystemExit(0)
  if os.environ.get("EAGLE_EDGE_SETTINGS_PANEL_ONLY"):
   nav('101');start=page.url;before=len(ctx.pages);click('#card .eagle-gear');page.wait_for_timeout(700);cdp=ctx.browser.new_browser_cdp_session();target=None
   for _ in range(40):
    target=next((t for t in cdp.send('Target.getTargets')['targetInfos'] if '/settings-popup.html#' in t['url']),None)
    if target:break
    page.wait_for_timeout(100)
   assert target,'Edge did not open browser-owned action popup on gear click';messages={};cdp.on('Target.receivedMessageFromTarget',lambda e:messages.update({json.loads(e['message']).get('id'):json.loads(e['message'])}));sid=cdp.send('Target.attachToTarget',{'targetId':target['targetId'],'flatten':False})['sessionId'];seq=0
   def rpc(method,params):
    global seq;seq+=1;i=seq;cdp.send('Target.sendMessageToTarget',{'sessionId':sid,'message':json.dumps({'id':i,'method':method,'params':params})})
    for _ in range(60):
     if i in messages:break
     page.wait_for_timeout(50)
    out=messages.pop(i,None);assert out and 'error' not in out,(method,out);return out.get('result',{})
   def evaluate(expression):return rpc('Runtime.evaluate',{'expression':expression,'returnByValue':True}).get('result',{}).get('value')
   def popup_click(sel):
    point=None
    for _ in range(30):
     point=evaluate("(()=>{let e=document.querySelector("+json.dumps(sel)+");if(!e||e.disabled)return null;e.scrollIntoView({block:'center'});let r=e.getBoundingClientRect();return r.height?[r.x+r.width/2,r.y+r.height/2]:null})()")
     if point:break
     page.wait_for_timeout(100)
    assert point,sel;rpc('Input.dispatchMouseEvent',{'type':'mouseMoved','x':point[0],'y':point[1]});rpc('Input.dispatchMouseEvent',{'type':'mousePressed','x':point[0],'y':point[1],'button':'left','clickCount':1});rpc('Input.dispatchMouseEvent',{'type':'mouseReleased','x':point[0],'y':point[1],'button':'left','clickCount':1})
   popup_click('[data-section=capture] summary');old=evaluate("document.querySelector('[data-eagle-setting=hidePromoted]').checked");popup_click('label:has([data-eagle-setting=hidePromoted])');page.wait_for_timeout(500);assert worker.evaluate("chrome.storage.local.get('hidePromoted')")=={'hidePromoted':not old};assert evaluate('typeof chrome.permissions')=='object';print('PASS Edge actual native action popup auto-save on trusted control before Done',flush=True)
   popup_click('[data-eagle-capture-permission]');page.wait_for_timeout(1000);allowed=worker.evaluate("chrome.permissions.contains({origins:['<all_urls>']})");print('Edge native permission actual result',allowed,flush=True)
   try:assert evaluate("document.querySelector('[data-eagle-capture-permission]').getAttribute('aria-checked')")==str(allowed).lower();popup_click('.eagle-panel-foot .eagle-btn.primary')
   except Exception:pass # native browser permission UI may close the popup, but never pretend allowance
   assert page.url==start and len(ctx.pages)==before and not page.locator('.eagle-private-host').count();print('PASS Edge one browser-owned settings surface, original X tab unchanged',flush=True);raise SystemExit(0)
  if os.environ.get("EAGLE_EDGE_GATED_VIDEO_ONLY"):
   nav('123');page.evaluate("""()=>{const p=document.querySelector('[data-testid=videoPlayer]');p.replaceChildren();let warning=document.createElement('div');warning.dataset.testid='mediaWarning';warning.textContent='Sensitive content: reveal in X';warning.style.cssText='width:120px;height:60px;background:#eee';p.replaceWith(warning);window.played=0;fetch('/i/api/graphql/fixture/TweetDetail?post=123').catch(()=>{});}""");page.wait_for_timeout(1000);old=len(sent);click(direct);state('failed',10);assert len(sent)==old and page.evaluate('window.played')==0 and not any('HiddenFixture' in u for u in thumbnail_hits) and not page.locator('.eagle-sp-thumb img,.eagle-sp-thumb canvas').count();print('PASS Edge actual gated authoritative singleton no concealed poster request, zero playback/POST',flush=True);raise SystemExit(0)
  if os.environ.get("EAGLE_EDGE_GIF_TERMINAL_ONLY"):
   nav('103');page.wait_for_function("document.querySelectorAll('video').length===2&&[...document.querySelectorAll('video')].every(v=>v.readyState>=2)",timeout=10000);old=len(sent);click(direct);state('confirmed',20);assert len(sent)==old+5 and [x['url'] for x in sent[old:]]==[gif_url('103',i) for i in range(1,6)] and page.evaluate('window.lazyActivated')==0;assert page.locator('.eagle-terminal-receipt.show').get_attribute('data-receipt-kind')=='video';page.wait_for_timeout(1600);click(direct);state('duplicate',12);assert len(sent)==old+5;print('PASS Edge complete 5 GIF inventory, two loaded and three lazy, real video terminal and neutral duplicate zero write',flush=True);raise SystemExit(0)
  if os.environ.get("EAGLE_EDGE_VIDEO_RESOLUTION_ONLY"):
   nav("121");page.wait_for_timeout(500);page.locator('#quoted img').hover();page.locator('.eagle-quote-fab.show').wait_for(timeout=8000);old=len(sent);click('.eagle-quote-fab.show');page.wait_for_function("['confirmed','failed'].includes(document.querySelector('.eagle-save-preview.show:not(.eagle-native-toast)')?.dataset.previewState)",timeout=20000);print('EDGE quote actual result',[r['website'] for r in sent],page.locator('.eagle-save-preview.show .eagle-sp-announcement').text_content(),flush=True);assert page.locator('.eagle-save-preview.show').get_attribute('data-preview-state')=='confirmed';assert len(sent)==old+1 and sent[-1]['website'].endswith('/996/video/1') and '/1280x720/' in sent[-1]['url'] and page.evaluate('window.played')==0
   print('PASS Edge single quote generic poster exact highest MP4 without playback',flush=True)
   nav("122");old=len(sent);click(direct);page.wait_for_function("[...document.querySelectorAll('.eagle-save-preview.show .eagle-sp-thumb :is(canvas,img)')].some(n=>n.tagName==='CANVAS'?n.width>0:n.naturalWidth>0)",timeout=5000);assert len(sent)==old;state('confirmed',20);assert len(sent)==old+1 and sent[-1]['website'].endswith('/122/video/1') and '/1280x720/' in sent[-1]['url'] and page.evaluate('window.played')==0
   print('PASS Edge delayed standalone click resolves observed metadata without play',flush=True)
   nav("123");old=len(sent);click(direct);page.locator('.eagle-save-preview.show .eagle-sp-thumb').first.wait_for(timeout=5000);state('failed',38);assert len(sent)==old and page.evaluate('window.played')==0
   print('PASS Edge unavailable video expires honestly, zero submission',flush=True)
   nav("124");old=len(sent);click(direct);page.locator('.eagle-save-preview.show .eagle-sp-thumb').first.wait_for(timeout=5000);library_path="switched-during-resolution.library";rows.clear();state('failed',15);assert len(sent)==old
   nav("125");old=len(sent);click(direct);page.locator('.eagle-save-preview.show .eagle-sp-thumb').first.wait_for(timeout=5000);page.evaluate("document.querySelector('#card a:has(time)').href='https://x.com/recycled/status/126'");page.wait_for_timeout(3000);assert len(sent)==old and not page.locator(direct+'.eagle-busy').count()
   print('PASS Edge actual delayed click cancels on library switch and recycled post, zero writes',flush=True);raise SystemExit(0)
  if os.environ.get("EAGLE_EDGE_COLLAGE_TERMINAL_ONLY"):
   for post,success in [('102',True),('130',False)]:
    nav(post);page.locator('#gallery img').first.hover();page.locator('.eagle-collage-fab.show').wait_for(timeout=8000);click('.eagle-collage-fab');page.locator('.eagle-collage-stage canvas').wait_for();old=len(sent);click('.eagle-panel-mask button.eagle-btn.primary');page.locator('.eagle-panel-mask').wait_for(state='detached')
    page.wait_for_function("document.querySelector('.eagle-sp-thumb img')?.src.startsWith('data:image/png;base64,')&&document.querySelectorAll('.eagle-sp-thumb').length===1",timeout=12000)
    if success:
     page.wait_for_function("document.querySelector('.eagle-save-preview.show')?.dataset.previewState==='pending'");
     end=time.monotonic()+10
     while len(held)!=1 and time.monotonic()<end:page.wait_for_timeout(100)
     assert len(held)==1 and len(sent)==old+1,(len(held),len(sent),old);page.evaluate("document.body.style.minHeight='3000px';window.scrollTo(0,2300)");page.wait_for_function("!document.querySelector('.eagle-save-preview.show')",timeout=5000);rows[0:0]=held;held.clear();page.wait_for_function("document.querySelector('.eagle-save-preview.show')?.dataset.previewState==='confirmed'",timeout=12000)
    else:page.wait_for_function("document.querySelector('.eagle-save-preview.show')?.dataset.previewState==='failed'",timeout=12000);assert len(sent)==old+1
    v=page.evaluate("()=>{let p=document.querySelector('.eagle-save-preview.show'),i=p.querySelector('.eagle-sp-thumb img');return {state:p.dataset.previewState,thumb:i.src.length,width:i.naturalWidth,height:i.naturalHeight,slots:p.querySelectorAll('.eagle-sp-thumb').length}} ");assert v['slots']==1 and v['width']<=220 and v['height']<=220 and v['thumb']<1024*1024;print('PASS Edge collage actual small PNG preview + real terminal after scroll' if success else 'PASS Edge collage failure red terminal',v,flush=True)
   raise SystemExit(0)
  if os.environ.get("EAGLE_EDGE_CAMERA_PERMISSION_ONLY"):
   nav("101");old=len(sent);click("#card .eagle-native-snapshot");page.wait_for_timeout(700);assert len(sent)==old and not page.locator('.eagle-native-toast,.eagle-native-allow-capture').count()
   click("#card .eagle-gear");page.locator('.eagle-private-host').wait_for(state='attached');page.wait_for_timeout(250);frame=next(f for f in page.frames if f.url.endswith('/frame.html'));toggle=frame.locator('[data-eagle-capture-permission]');toggle.wait_for(state='attached');frame.wait_for_function("!document.querySelector('[data-eagle-capture-permission]').disabled");assert toggle.get_attribute('aria-checked')=='false'
   if not frame.locator('[data-section=capture]').evaluate('e=>e.open'):frame.locator('[data-section=capture] summary').click()
   limited=frame.evaluate("typeof chrome.permissions==='undefined'");print('EDGE embedded permission API restricted',limited,flush=True);toggle.click();page.wait_for_timeout(1400)
   if limited:
    opts=next(p for p in ctx.pages if p.url.endswith('/options.html'));toggle=opts.locator('#capture-permission-switch');opts.wait_for_function("!document.querySelector('#capture-permission-switch').disabled");assert toggle.get_attribute('aria-checked')=='false';toggle.click();opts.wait_for_timeout(1000)
   allowed=worker.evaluate("chrome.permissions.contains({origins:['<all_urls>']})");print('EDGE actual native options switch result',allowed,toggle.get_attribute('aria-checked'),flush=True)
   assert (toggle.get_attribute('aria-checked')=='true')==allowed and len(sent)==old
   print('PASS Edge no custom popup or false blue; actual native switch permission state; headless native approval may be unavailable',flush=True);raise SystemExit(0)
  if os.environ.get("EAGLE_EDGE_SPA_ONLY"):
   nav("101");cam="#card .eagle-native-snapshot"
   def route(path,id):page.evaluate("([path,id])=>{history.pushState({},'',path);document.querySelector('#card a:has(time)').href='https://x.com/fixture/status/'+id}",[path,id]);page.wait_for_timeout(300)
   def shoot(expected):
    old=len(sent);click(cam);page.wait_for_function("document.querySelector('.eagle-native-toast')?.dataset.nativeState==='receipt'||document.querySelector('.eagle-native-toast')?.dataset.nativeState==='error'",timeout=18000)
    if expected:assert len(sent)==old+1,(page.locator('.eagle-native-diagnostic').count(),page.locator('.eagle-native-diagnostic').all_text_contents())
    else:assert len(sent)==old;print('EDGE old SPA failure',page.locator('.eagle-native-diagnostic').all_text_contents(),flush=True)
    page.wait_for_timeout(1400)
   route('/fixture/profile','911');shoot(os.environ.get("EAGLE_EDGE_SPA_OLD")!="1")
   if os.environ.get("EAGLE_EDGE_SPA_OLD")!="1":
    route('/fixture/status/912','912');shoot(True);route('/home','913');shoot(True);page.evaluate("history.back();document.querySelector('#card a:has(time)').href='https://x.com/fixture/status/914'");page.wait_for_timeout(400);shoot(True)
    route('/fixture/status/915','915');old=len(sent);click(cam);page.wait_for_timeout(130);page.evaluate("history.pushState({},'', '/actual-mid-capture-navigation')");page.wait_for_timeout(1200);assert len(sent)==old
    route('/fixture/status/916','916');old=len(sent);click(cam);page.wait_for_timeout(130);other=ctx.new_page();other.bring_to_front();page.wait_for_timeout(1200);assert len(sent)==old
    print('PASS Edge mid-capture route/active-tab changes reject with zero writes',flush=True)
   print('EDGE actual SPA sender trace',worker.evaluate('globalThis.fixtureSPA||[]'),flush=True);raise SystemExit(0)
  if os.environ.get("EAGLE_EDGE_SNAPSHOT_STATUS_ONLY"):
   cam="#card .eagle-native-snapshot";rows.extend([{"id":"ordinary","name":"ordinary PNG","ext":"png","url":"https://x.com/fixture/status/101","isDeleted":False},{"id":"old-redraw","name":"@fixture 101 2026-01-03T00-00-00.000Z 可见内容快照","ext":"png","url":"https://x.com/fixture/status/101","isDeleted":False},{"id":"old-native","name":"@fixture 102 2026-01-03T00-00-00.000Z 原帖快照","ext":"png","url":"https://x.com/fixture/status/102","isDeleted":False}])
   def saved():page.locator(cam+".eagle-saved").wait_for(timeout=15000)
   def receipt():page.wait_for_function("document.querySelector('.eagle-native-toast')?.dataset.nativeState==='receipt'",timeout=20000)
   def existing():page.wait_for_function("document.querySelector('.eagle-native-toast')?.dataset.nativeState==='existing'",timeout=15000)
   nav("102");saved();old=len(sent);click(cam);existing();assert len(sent)==old
   nav("101");page.wait_for_timeout(900);assert not page.locator(cam+".eagle-saved").count();click(cam);receipt();saved();assert len(sent)==old+1
   row=next(r for r in rows if r['id']=="edge-"+str(len(sent)));assert row['url'].endswith('/101') and row['ext']=="png" and '原帖快照' in row['name']
   nav("101");saved();old=len(sent);click(cam);existing();assert len(sent)==old
   rows.remove(row);page.locator(cam+".eagle-saved").wait_for(state='detached',timeout=15000);click(cam);receipt();assert len(sent)==old+1;saved()
   library_path="other-fixture.library";rows.clear();page.locator(cam+".eagle-saved").wait_for(state='detached',timeout=15000);click(cam);receipt();assert len(sent)==old+2
   print("PASS Edge actual camera old native / ordinary PNG / redraw / verified receipt / revisit / deletion / library switch",flush=True);raise SystemExit(0)
  if os.environ.get("EAGLE_EDGE_MICRO_ONLY"):
   def micro(kind,expected):
    rows.clear();nav('101');g=page.evaluate("""kind=>{let a=document.querySelector('#card');a.style.marginTop='100.9375px';let r=a.getBoundingClientRect(),k=devicePixelRatio,x=Math.ceil((Math.ceil(r.left+scrollX)-scrollX)*k)/k,y=Math.ceil((Math.ceil(r.top+scrollY)-scrollY)*k)/k,e=document.createElement('div');e.style.cssText='position:absolute;z-index:9999;overflow:hidden;pointer-events:auto;background:rgb(255,0,255);font:0.4px sans-serif;line-height:0.4px;left:'+(kind==='inside'?x+50:x-.5)+'px;top:'+(kind==='inside'?y+30:y-.5)+'px;width:'+(kind==='large'?3:0.8)+'px;height:1px';e.textContent='x';if(kind==='fixed')e.style.position='fixed';if(kind==='border'){e.style.cssText='position:absolute;left:'+(x-2.5)+'px;top:'+(y-2.5)+'px;width:3px;height:3px;box-sizing:border-box;z-index:9999;border:1px solid #f0f;border-image:linear-gradient(magenta,magenta) 1 fill;border-image-outset:12;';e.textContent='';}if(kind==='translation'){e.style.top=(y-.3)+'px';e.style.height='.5px';e.textContent='';let sub=document.createElement('span');sub.style.cssText='font:.4px sans-serif;line-height:.4px;position:static';sub.textContent='T';e.append(sub);}if(kind==='shadow'){e.style.cssText='position:absolute;left:'+(x-2.5)+'px;top:'+(y-2.5)+'px;width:3px;height:3px;z-index:9999;background:#f0f;';e.textContent='';const sr=e.attachShadow({mode:'closed'}),ch=document.createElement('div');ch.style.cssText='position:absolute;left:0;top:0;width:32px;height:32px;background:#f0f;pointer-events:none';sr.append(ch);}if(kind==='child'){let sub=document.createElement('div');sub.style.cssText='position:absolute;left:-1px;top:-1px;width:2px;height:2px;background:#f0f';e.append(sub);}document.body.append(e);return [r.toJSON(),e.getBoundingClientRect().toJSON(),k]}""",kind);old=len(sent);click('#card .eagle-native-snapshot');page.wait_for_function("['receipt','error'].includes(document.querySelector('.eagle-native-toast')?.dataset.nativeState)",timeout=15000)
    if expected:
     assert len(sent)==old+1,g;im=Image.open(io.BytesIO(base64.b64decode(sent[-1]['url'].split(',',1)[1]))).convert('RGB');assert (255,0,255) not in {c for _,c in im.getcolors(im.width*im.height)};print('Edge micro exact PNG',im.size,g,flush=True)
    else:assert len(sent)==old;print('Edge micro refusal',kind,page.locator('.eagle-native-diagnostic').all_text_contents(),g,flush=True)
   micro('micro',os.environ.get('EAGLE_EDGE_MICRO_OLD')!='1')
   if os.environ.get('EAGLE_EDGE_MICRO_OLD')!='1':micro('inside',False);micro('large',False);micro('fixed',False);micro('border',False);micro('child',False);micro('shadow',False);micro('translation',True)
   raise SystemExit(0)
  if os.environ.get("EAGLE_EDGE_OCCLUSION_PRECISION_ONLY"):
   def run(kind,expected):
    rows.clear();nav('101');page.evaluate("""kind=>{const a=document.querySelector('#card');a.style.marginTop=kind==='touch'?'100.9375px':'100.390625px';const r=a.getBoundingClientRect(),e=document.createElement('div');e.id='tiny-obstruction';e.style.cssText='position:fixed;z-index:9999;pointer-events:none;background:rgb(255,0,255);left:'+(r.left+50)+'px;top:50px;width:200px;height:'+(kind==='touch'?r.top-50:kind==='outside'?50.640625:105)+'px';if(kind==='empty')e.style.clipPath='inset(0 100% 0 0)';if(kind==='composer'){a.style.marginTop='0';e.style.cssText='height:100.9375px;width:352px;margin:0 20px;background:rgb(255,0,255)';a.before(e)}else if(kind==='toplayer'){e.style.clipPath='inset(0 100% 0 0)';let child=document.createElement('div');child.setAttribute('popover','manual');child.style.cssText='position:fixed;inset:auto;left:'+(r.left+60)+'px;top:'+(r.top+40)+'px;width:40px;height:30px;background:#f0f;pointer-events:none';e.append(child);document.body.append(e);child.showPopover()}else document.body.append(e)}""",kind)
    g=page.evaluate("({card:document.querySelector('#card').getBoundingClientRect().toJSON(),overlay:document.querySelector('#tiny-obstruction').getBoundingClientRect().toJSON(),dpr:devicePixelRatio})");old=len(sent);click('#card .eagle-native-snapshot')
    if expected:
     page.wait_for_function("document.querySelector('.eagle-native-toast')?.dataset.nativeState==='receipt'",timeout=15000);assert len(sent)==old+1
     im=Image.open(io.BytesIO(base64.b64decode(sent[-1]['url'].split(',',1)[1]))).convert('RGB');assert (255,0,255) not in {c for _,c in im.getcolors(im.width*im.height)}
    else:
     page.wait_for_function("document.querySelector('.eagle-native-toast')?.dataset.nativeState==='error'",timeout=15000);assert len(sent)==old;msg=page.locator('.eagle-native-diagnostic').text_content();assert ('08.05' if kind=='toplayer' else '08.03') in msg and 'px' in msg,msg
    print('EDGE precision overlay',kind,expected,g,flush=True)
   run('outside',True);run('empty',True);run('overlap',False);run('toplayer',False);run('touch',True);run('composer',True);raise SystemExit(0)
  if os.environ.get("EAGLE_EDGE_EMBEDDED_ONLY"):
   nav("101");same=page.url;before=len(ctx.pages);click("#card .eagle-gear")
   page.locator('.eagle-private-host').wait_for(state='attached',timeout=5000)
   frame=next((f for f in page.frames if f.url.endswith('/frame.html')),None)
   if not frame:page.wait_for_timeout(500);frame=next((f for f in page.frames if f.url.endswith('/frame.html')),None)
   assert frame,[(f.url) for f in page.frames]
   print("EMBED frame",frame.evaluate("({href:location.href,ready:typeof EagleFrame,active:typeof EagleFrame!=='undefined'&&EagleFrame.active()})"),flush=True)
   frame.locator('.eagle-settings').wait_for(timeout=9000)
   assert frame.locator('[data-eagle-setting=hidePromoted]').is_checked(), 'fresh disclosed ad default must be ON'
   assert page.url==same and len(ctx.pages)==before and not page.locator('.eagle-settings').count()
   frame.locator('[data-section="organize"] summary').click();frame.locator('[data-eagle-setting="authorFolderEnabled"]').locator('xpath=..').click()
   frame.locator('.eagle-root-requirement').wait_for();frame.locator('.eagle-panel-foot .eagle-btn.primary').click();assert frame.locator('.eagle-settings').count()
   frame.locator('[data-eagle-setting=authorRootId] option',has_text='LOCAL_FOLDER_ONLY_E42').wait_for(state='attached');frame.locator('[data-eagle-setting=authorRootId]').select_option('root')
   def confirm_browser():
    page.wait_for_timeout(800)
    print('BROWSER POPUP pages',[(p.url) for p in ctx.pages],flush=True)
    cdp=ctx.browser.new_browser_cdp_session();targets=cdp.send('Target.getTargets')['targetInfos'];target=next((t for t in targets if t['url'].split('#',1)[0].endswith('/private-confirm.html')),None);print('BROWSER POPUP targets',[(t['type'],t['url']) for t in targets if 'private-confirm' in t['url']],flush=True);assert target
    messages={};cdp.on('Target.receivedMessageFromTarget',lambda e:messages.update({json.loads(e['message']).get('id'):json.loads(e['message'])}));sid=cdp.send('Target.attachToTarget',{'targetId':target['targetId'],'flatten':False})['sessionId'];seq=0
    def rpc(method,params):
     nonlocal seq;seq+=1;id=seq;cdp.send('Target.sendMessageToTarget',{'sessionId':sid,'message':json.dumps({'id':id,'method':method,'params':params})})
     for _ in range(60):
      if id in messages:break
      page.wait_for_timeout(50)
     out=messages.pop(id,None);assert out and 'error' not in out,(method,out);return out.get('result',{})
    point=None
    for _ in range(20):
     r=rpc('Runtime.evaluate',{'expression':"(()=>{const e=document.querySelector('#approve');if(!e||e.disabled)return null;e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2,document.querySelector('#heading').textContent,innerWidth,innerHeight,document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.id]})()",'returnByValue':True});point=r.get('result',{}).get('value');
     if point:break
     page.wait_for_timeout(150)
    assert point, 'actual browser popup did not receive a valid pending proposal'
    print('BROWSER POPUP actual review',point,flush=True);assert point[5]=='approve',point
    rpc('Input.dispatchMouseEvent',{'type':'mouseMoved','x':point[0],'y':point[1]});rpc('Input.dispatchMouseEvent',{'type':'mousePressed','x':point[0],'y':point[1],'button':'left','clickCount':1});rpc('Input.dispatchMouseEvent',{'type':'mouseReleased','x':point[0],'y':point[1],'button':'left','clickCount':1})
    cdp.detach();page.locator('.eagle-private-host').wait_for(state='detached',timeout=7000)
   frame.locator('[data-eagle-setting="askCategory"]').locator('xpath=..').click()
   frame.locator('.eagle-panel-foot .eagle-btn.primary').click();confirm_browser()
   assert page.url==same and len(ctx.pages)==before
   result=worker.evaluate("chrome.storage.local.get(['authorFolderEnabled','authorRootId','askCategory'])");print("FRAME TRACE",worker.evaluate("globalThis.fixturePrivateTrace"),flush=True);assert result=={'authorFolderEnabled':True,'authorRootId':'root','askCategory':True},result
   print("PASS actual Edge same page settings root and Done committed, no private DOM",result,flush=True)
   # No valid nonce or local read before a real trusted gear click. The host
   # can fetch/open only the empty static shell, not the privileged panel.
   old=len(sent);old_hits=len(hits);frameurl='chrome-extension://'+ext+'/frame.html'
   page.evaluate("""url=>{let f=document.createElement('iframe');f.id='hostile';f.src=url;document.body.append(f);f.onload=()=>{try{f.contentWindow.postMessage({kind:'eagle-private-frame-bootstrap',nonce:'00000000-0000-0000-0000-000000000000'},new URL(url).origin)}catch{}};document.querySelector('#card .eagle-gear').click()}""",frameurl)
   page.wait_for_timeout(500);h=next(f for f in page.frames if f.url==frameurl);assert not h.locator('.eagle-settings,.eagle-cat-mask').count()
   assert page.evaluate("document.querySelector('#hostile').contentDocument===null") and not page.locator('.eagle-private-host').count()
   assert not any(path in ('/api/folder/list','/api/tag/list') for path,q in hits[old_hits:]) and len(sent)==old
   page.evaluate("document.querySelector('#hostile').remove()")
   # The private draft must not commit when a host removes/changes the modal.
   click('#card .eagle-gear');page.locator('.eagle-private-host').wait_for(state='attached');page.wait_for_timeout(250);frame=next(f for f in page.frames if f.url==frameurl);frame.locator('.eagle-settings').wait_for()
   frame.locator('[data-section="organize"] summary').click();frame.locator('[data-eagle-setting="authorFolderEnabled"]').locator('xpath=..').click()
   page.evaluate("document.querySelector('.eagle-private-host').remove()");page.wait_for_timeout(400)
   assert worker.evaluate("chrome.storage.local.get(['authorFolderEnabled'])")=={'authorFolderEnabled':True}
   print("PASS Edge hostile shell denied read, synthetic gear ignored, host removal revokes draft",flush=True)
   # Actual category on same X tab with real mock receipt; no local names or tags in host DOM.
   click(direct);page.locator('.eagle-private-host').wait_for(state='attached');page.wait_for_timeout(250);cat=next(f for f in page.frames if f.url==frameurl);cat.locator('#eagle-cat-mask').wait_for(timeout=8000)
   cat.locator('.eagle-select-btn').click();cat.get_by_text('LOCAL_FOLDER_ONLY_E42',exact=True).click();cat.locator('.eagle-tag-input-field').fill('LOCAL_MANUAL_TAG_E42');cat.locator('.eagle-tag-input-field').press('Enter')
   cat.locator('.eagle-panel-foot .eagle-btn.primary').click();confirm_browser();state('confirmed',20)
   assert len(sent)==old+1 and sent[-1]['folderId']=='root' and 'LOCAL_MANUAL_TAG_E42' in sent[-1]['tags']
   assert page.url==same and len(ctx.pages)==before and not any(k in page.content() for k in ('LOCAL_FOLDER_ONLY_E42','LOCAL_MANUAL_TAG_E42','eagle-private-frame-bootstrap'))
   print("PASS Edge same-tab category exact mock receipt and private folder/tag excluded from host",flush=True);raise SystemExit(0)
  if os.environ.get("EAGLE_EDGE_PROFILE_ONLY"):
   page.goto(origin+"/fixture");page.bring_to_front();page.wait_for_function("document.querySelectorAll('.eagle-native-snapshot').length>=12",timeout=15000)
   def capture(id):
    g=page.evaluate("""id=>{let a=document.querySelector('#post-'+id),r=a.getBoundingClientRect();window.scrollTo(0,Math.floor(r.top+scrollY-80));return {id,top:a.getBoundingClientRect().top,bottom:a.getBoundingClientRect().bottom,viewport:innerHeight,scrollY,dpr:devicePixelRatio}}""",id)
    page.wait_for_timeout(250);old=len(sent);page.evaluate("delete document.documentElement.dataset.fixtureRemeasured");click("#post-"+str(id)+" .eagle-native-snapshot")
    page.wait_for_function("document.querySelector('.eagle-native-toast')?.dataset.nativeState==='receipt'||document.querySelector('.eagle-native-toast')?.dataset.nativeState==='error'",timeout=15000)
    trace=page.evaluate("({measure:document.documentElement.dataset.fixtureMeasured,verify:document.documentElement.dataset.fixtureVerified,remeasured:document.documentElement.dataset.fixtureRemeasured,error:document.querySelector('.eagle-native-toast .eagle-sp-cue')?.getAttribute('aria-label')})")
    print("EDGE PROFILE",g,trace,flush=True)
    if len(sent)>old:
     assert len(sent)==old+1;print("PASS EDGE profile",id,check_snapshot(sent[-1],id),flush=True);page.wait_for_timeout(1500);return True
    assert len(sent)==old;page.wait_for_timeout(2700);return False
   assert capture(9110) and capture(9104)
   page.evaluate("""let o=new MutationObserver(()=>{o.disconnect();document.querySelector('#row-9112').style.transform='translateY(3380px)'});o.observe(document.documentElement,{attributes:true,attributeFilter:['data-fixture-measured']})""")
   assert capture(9112),"single same-post reflow must recapture"
   page.evaluate("""let o=new MutationObserver(rs=>{for(const r of rs){if(r.attributeName==='data-fixture-measured')document.querySelector('#row-9106').style.transform='translateY(1692px)';if(r.attributeName==='data-fixture-remeasured'&&document.documentElement.dataset.fixtureRemeasured){o.disconnect();document.querySelector('#row-9106').style.transform='translateY(1695px)'}}});o.observe(document.documentElement,{attributes:true,attributeFilter:['data-fixture-measured','data-fixture-remeasured']})""")
   assert not capture(9106)
   page.evaluate("""let o=new MutationObserver(()=>{o.disconnect();document.querySelector('#post-9108 a[href*=status]').href='/fixture/status/9199'});o.observe(document.documentElement,{attributes:true,attributeFilter:['data-fixture-measured']})""")
   assert not capture(9108)
   page.evaluate("""let o=new MutationObserver(()=>{o.disconnect();let a=document.querySelector('#post-9114').getBoundingClientRect(),e=document.createElement('div');e.style.cssText='position:fixed;z-index:9999;pointer-events:none;background:#f0f;left:'+(a.left+60)+'px;top:'+(a.top+60)+'px;width:30px;height:30px';document.body.append(e)});o.observe(document.documentElement,{attributes:true,attributeFilter:['data-fixture-measured']})""")
   assert not capture(9114)
   print("PASS Edge profile multiple rows, reflow retry, continued movement/identity/occlusion refused zero writes",flush=True);raise SystemExit(0)
  if os.environ.get("EAGLE_EDGE_PRIVATE_ONLY"):
   nav("101")
   with ctx.expect_page() as opened:click("#card .eagle-gear")
   settings=opened.value;settings.locator(".eagle-settings").wait_for(timeout=12000)
   assert settings.url.startswith("chrome-extension://") and settings.url.endswith("private.html#settings"),settings.url
   assert not page.locator(".eagle-settings,.eagle-cat-mask").count()
   settings.locator('[data-section="organize"] summary').click()
   settings.locator('[data-eagle-setting="authorFolderEnabled"]').locator("xpath=..").click()
   settings.locator("[data-eagle-setting=authorRootId] option",has_text="LOCAL_FOLDER_ONLY_E42").wait_for(state="attached",timeout=8000)
   settings.locator('[data-eagle-setting="authorRootId"]').select_option("root")
   settings.locator('[data-eagle-setting="askCategory"]').locator("xpath=..").click()
   settings.locator(".eagle-panel-foot .eagle-btn.primary").click()
   page.bring_to_front()
   assert "LOCAL_FOLDER_ONLY_E42" not in page.content() and "LOCAL_TAG_ONLY_E42" not in page.content()
   old=len(sent)
   with ctx.expect_page() as opened:click(direct)
   category=opened.value;category.locator("#eagle-cat-mask").wait_for(timeout=12000)
   assert category.url.startswith("chrome-extension://") and "private.html#category-" in category.url
   category.locator(".eagle-select-btn").click()
   category.get_by_text("LOCAL_FOLDER_ONLY_E42",exact=True).click()
   category.locator(".eagle-tag-input-field").fill("LOCAL_MANUAL_TAG_E42")
   category.locator(".eagle-tag-input-field").press("Enter")
   category.locator(".eagle-panel-foot .eagle-btn.primary").click()
   page.bring_to_front();state("confirmed",20)
   assert len(sent)==old+1 and sent[-1]["folderId"]=="root" and "LOCAL_MANUAL_TAG_E42" in sent[-1]["tags"]
   assert not any(secret in page.content() for secret in ("LOCAL_FOLDER_ONLY_E42","LOCAL_TAG_ONLY_E42","LOCAL_MANUAL_TAG_E42"))
   print("PASS private settings/category origin, real manual routing/tag retained, no local fields in X DOM",flush=True)
   # Turn off askCategory via private options, then force mock error with a private marker.
   options=ctx.new_page();options.goto("chrome-extension://"+ext+"/options.html")
   options.locator("#json").fill(json.dumps({"schema":1,"values":{"askCategory":False,"authorFolderEnabled":False}}));options.locator("#import").click()
   options.locator("#result",has_text="2").wait_for();options.close()
   nav("111");old=len(sent);click(direct);state("failed")
   privateTitle=worker.evaluate("async()=>{let t=(await chrome.tabs.query({active:true,currentWindow:true}))[0];return chrome.action.getTitle({tabId:t.id})}")
   assert "LOCAL_FOLDER_ONLY_E42" in privateTitle,privateTitle
   assert not any(secret in page.content() for secret in ("LOCAL_FOLDER_ONLY_E42","C:/private/local-path","token-fixture-secret"))
   page.wait_for_timeout(3000)
   assert not any(secret in page.content() for secret in ("LOCAL_FOLDER_ONLY_E42","C:/private/local-path","token-fixture-secret"))
   print("PASS precise private toolbar failure, only fixed failure class in X DOM after expiry",flush=True)
   raise SystemExit(0)
  if os.environ.get("EAGLE_EDGE_PREVIEW_ONLY"):
   nav("110");page.wait_for_function("document.querySelectorAll('#gallery img').length===6&&[...document.querySelectorAll('#gallery img')].filter(x=>x.naturalWidth>0).length===5")
   old=len(sent);before=len(thumbnail_hits);click(direct);state("pending")
   initial=page.evaluate("""()=>{const p=document.querySelector('.eagle-save-preview.show');return {thumbs:p.querySelectorAll('.eagle-sp-thumb').length,badge:p.querySelector('.eagle-sp-more').textContent,
      loaded:p.querySelectorAll('.eagle-sp-thumb canvas').length,skeleton:p.querySelector('.eagle-sp-thumb[data-placeholder]').textContent}}""")
   assert initial=={"thumbs":3,"badge":"+3","loaded":2,"skeleton":""},initial
   deadline=time.monotonic()+5
   while len(sent)==old and time.monotonic()<deadline:page.wait_for_timeout(20)
   assert len(sent)>old and len(thumbnail_hits)==before,"Preview blocked submit or fetched thumbnail"
   page.evaluate("document.querySelectorAll('#gallery img')[2].src += '?fixture-reload=1'")
   page.wait_for_function("document.querySelectorAll('.eagle-save-preview.show .eagle-sp-thumb canvas').length===3",timeout=3000)
   assert len(thumbnail_hits)==before+1,"Extra thumbnail request beyond X-simulated load"
   print("PASS immediate skeleton, original submitted before missing thumbnail, 1 host load hydrates third tile; no extra fetch",initial,flush=True)
   page.evaluate("""()=>{document.body.style.minHeight='2500px';const box=document.querySelector('.eagle-save-preview.show');const start=performance.now();
    const spy=new MutationObserver(()=>{if(!box.classList.contains('show')){window.fadeStart=performance.now();spy.disconnect();}});spy.observe(box,{attributes:true,attributeFilter:['class']});
    box.addEventListener('transitionend',ev=>{if(ev.propertyName==='opacity'&&!box.classList.contains('show'))window.fadeMs=performance.now()-window.fadeStart;});
    window.scrollTo(0,1300);}""")
   page.wait_for_function("!document.querySelector('.eagle-save-preview.show:not(.eagle-native-toast)')",timeout=1000)
   page.wait_for_function("getComputedStyle(document.querySelector('.eagle-save-preview:not(.eagle-native-toast)')).visibility==='hidden'&&Number.isFinite(window.fadeMs)",timeout=2500)
   scroll_ms=round(page.evaluate("window.fadeMs"));assert 580<scroll_ms<1150,scroll_ms
   deadline=time.monotonic()+15
   while len(rows)<old+6 and time.monotonic()<deadline:page.wait_for_timeout(40)
   assert len(sent)==old+6 and len(rows)==old+6
   assert [x["url"] for x in sent[old:]]==[media_url("110",i)+"?name=orig" for i in range(1,7)]
   state("confirmed",10)
   pulse=page.evaluate("""()=>{const p=document.querySelector('.eagle-save-preview.show:not(.eagle-native-toast)');return [p.querySelectorAll('.eagle-sp-thumb canvas').length,p.querySelector('.eagle-sp-more').textContent]}""")
   assert pulse==[3,"+3"],pulse
   page.wait_for_function("!document.querySelector('.eagle-save-preview.show:not(.eagle-native-toast)')",timeout=3000)
   print("PASS scroll-away fade",scroll_ms,"ms, six originals continue, matching confirmed preview pulses and expires",flush=True)
   nav("101");old=len(sent);click(direct);state("confirmed")
   start=time.monotonic();page.wait_for_function("!document.querySelector('.eagle-save-preview.show:not(.eagle-native-toast)')",timeout=2500)
   success_ms=round((time.monotonic()-start)*1000);assert 850<success_ms<1600,success_ms
   assert len(sent)==old+1
   print("PASS true receipt check and short linger",success_ms,"ms",flush=True)
   nav("111");old=len(sent);click(direct);state("failed")
   failure_text=page.locator(".eagle-save-preview.show .eagle-sp-announcement").text_content()
   start=time.monotonic();page.wait_for_function("!document.querySelector('.eagle-save-preview.show:not(.eagle-native-toast)')",timeout=4000)
   failure_ms=round((time.monotonic()-start)*1000);assert 2100<failure_ms<3200,failure_ms
   page.wait_for_function("document.querySelector('#card .eagle-bar-btn:not(.eagle-gear):not(.eagle-native-snapshot)').dataset.eagleTip.includes('上次保存')",timeout=9000)
   assert len(sent)==old+1 and failure_text
   print("PASS failure cross",failure_ms,"ms, persistent per-post error tooltip",flush=True)
   raise SystemExit(0)
  if os.environ.get("EAGLE_EDGE_STANDARD_ONLY"):
   nav("101");old=len(sent)
   for attempt in range(2):
    click("#card .eagle-native-snapshot");snapshot_state("failed",12);assert len(sent)==old
    page.locator(".eagle-native-permission-tip").wait_for(timeout=5000)
    g=page.locator(".eagle-native-permission-tip").evaluate("""e=>{let r=e.getBoundingClientRect(),s=getComputedStyle(e),range=document.createRange();range.selectNodeContents(e);
       return {w:r.width,h:r.height,padding:parseFloat(s.paddingLeft)+parseFloat(s.paddingRight),longest:Math.max(...[...range.getClientRects()].map(x=>x.width)),text:e.textContent}}""")
    assert "右键" in g["text"] and "扩展选项" in g["text"] and "Alt+Shift+S" not in g["text"] and g["w"]-g["longest"]-g["padding"]<22,g
    print("PASS Edge permission hint repeated, compact",attempt,g,flush=True)
    page.keyboard.press("Escape")
   click(direct)
   page.wait_for_function("['confirmed','failed','duplicate'].includes(document.querySelector('.eagle-save-preview.show:not(.eagle-native-toast)')?.dataset.previewState)",timeout=15000)
   actual=page.locator(".eagle-save-preview.show:not(.eagle-native-toast)").get_attribute("data-preview-state")
   if actual!="confirmed":print("STANDARD MEDIA FAILURE",actual,page.locator(".eagle-save-preview.show:not(.eagle-native-toast) .eagle-sp-announcement").text_content(),len(sent)-old,[(p, len(q)) for p,q in hits if p.startswith("/api")],flush=True)
   assert actual=="confirmed" and len(sent)==old+1
   print("PASS Edge standard without all-sites permission refuses page camera but preserves ordinary original save",flush=True)
   if os.environ.get("EAGLE_EDGE_PERMISSION_FLOW"):
    options=ctx.new_page();options.goto("chrome-extension://"+ext+"/options.html")
    options.locator("#capture-enable").wait_for();options.locator("#capture-enable").click()
    deadline=time.monotonic()+8
    while time.monotonic()<deadline:
     result=options.locator("#capture-permission-result").inner_text()
     if result.strip():break
     options.wait_for_timeout(200)
    allowed=worker.evaluate("chrome.permissions.contains({origins:['<all_urls>']})")
    print("EDGE ACTUAL OPTION REQUEST",{"status":options.locator("#capture-permission-status").inner_text(),"result":result,"contains":allowed},flush=True)
    if not allowed:
     print("LIMIT Edge native browser permission dialog not confirmed in this headless test; no persistent grant claimed.",flush=True)
    else:
     fresh=ctx.new_page();fresh.goto(origin+"/?post=107");fresh.bring_to_front();fresh.locator("#card .eagle-native-snapshot").wait_for()
     old=len(sent);fresh.locator("#card .eagle-native-snapshot").click()
     fresh.wait_for_function("document.querySelector('.eagle-native-toast')?.dataset.previewState==='confirmed'",timeout=15000)
     assert len(sent)==old+1
     print("PASS Edge real granted one-click in new tab",flush=True)
     options.bring_to_front();options.locator("#capture-revoke").click()
     options.locator("#capture-permission-result",has_text="已撤销").wait_for(timeout=8000)
     assert not worker.evaluate("chrome.permissions.contains({origins:['<all_urls>']})")
     revoked=ctx.new_page();revoked.goto(origin+"/?post=108");revoked.bring_to_front();revoked.locator("#card .eagle-native-snapshot").click()
     revoked.locator(".eagle-native-permission-tip").wait_for(timeout=10000)
     print("PASS Edge revoke restores missing-permission prompt in fresh tab",flush=True)
   raise SystemExit(0)
  if not os.environ.get("EAGLE_EDGE_LARGE_ONLY"):
   if not os.environ.get("EAGLE_EDGE_SNAPSHOT_ONLY"):
    nav("101");page.locator(direct).wait_for();old=len(sent);click(direct);state("confirmed");assert len(sent)==old+1
    assert sent[-1]["url"]==media_url("101",1)+"?name=orig" and sent[-1]["website"]=="https://x.com/fixture/status/101/photo/1" and sent[-1]["notification"] is True
    assert sent[-1].get("tags")==["@fixture"],sent[-1]
    print("PASS actual ordinary original + V2 exact receipt",flush=True)
    page.wait_for_function("!document.querySelector('.eagle-save-preview.show:not(.eagle-native-toast)')",timeout=5000);old=len(sent);click(direct);state("duplicate");assert len(sent)==old
    print("PASS actual duplicate zero write",flush=True)
    nav("103");page.locator(direct).wait_for();page.wait_for_function("document.querySelectorAll('video').length===2&&[...document.querySelectorAll('video')].every(v=>v.readyState>=2)",timeout=10000)
    old=len(sent);click(direct);state("confirmed",25)
    assert [x["url"] for x in sent[old:]]==[gif_url("103",i) for i in range(1,6)] and page.evaluate("window.lazyActivated") ==0
    print("PASS Edge real 5 GIF originals through MAIN observer (two loaded three lazy)",flush=True)
    nav("102");page.locator("#gallery img").first.hover();page.locator(".eagle-collage-fab.show").wait_for(timeout=8000);click(".eagle-collage-fab");page.locator(".eagle-collage-stage canvas").wait_for()
    old=len(sent);click(".eagle-panel-mask button.eagle-btn.primary");state("confirmed",30);assert len(sent)==old+1
    image=Image.open(io.BytesIO(base64.b64decode(sent[-1]["url"].split(",",1)[1]))).convert("RGB")
    assert image.size==(256,64) and image.getpixel((2,2))==(223,41,49) and image.getpixel((250,2))==(31,135,214)
    print("PASS actual Edge ArrayBuffer chunk stream, lossless original collage",image.size,flush=True)
   nav("101");old=len(sent);info=page.locator("#card").evaluate("(e)=>{let r=e.getBoundingClientRect();return {rect:[r.left,r.top,r.right,r.bottom],dpr:devicePixelRatio,viewport:[innerWidth,innerHeight]}}")
   click("#card .eagle-native-snapshot")
   page.wait_for_function("['confirmed','failed'].includes(document.querySelector('.eagle-native-toast')?.dataset.previewState)",timeout=20000)
   actual=page.locator(".eagle-native-toast").get_attribute("data-preview-state")
   if actual!="confirmed":
    diagnostic=worker.evaluate("async()=>{let t=(await chrome.tabs.query({active:true,currentWindow:true}))[0];return {active:t?.active,focus:(await chrome.windows.get(t.windowId)).focused,title:await chrome.action.getTitle({tabId:t.id}),captureFailure:globalThis.fixtureCaptureFailure,captureGeometry:globalThis.fixtureCaptureGeometry}}")
    print("SNAPSHOT FAILURE",actual,page.locator(".eagle-native-toast").text_content(),diagnostic,info,flush=True)
   assert actual=="confirmed" and len(sent)==old+1
   image=Image.open(io.BytesIO(base64.b64decode(sent[-1]["url"].split(",",1)[1]))).convert("RGB")
   d=info["dpr"];l,t,r,b=info["rect"]
   expected=(math.floor(math.floor(r)*d)-math.ceil(math.ceil(l)*d),math.floor(math.floor(b)*d)-math.ceil(math.ceil(t)*d))
   assert image.size==expected,(image.size,expected,info)
   colors=set(image.get_flattened_data());assert (0,225,161) in colors and (207,17,0) not in colors and (17,34,204) not in colors
   stripe=page.locator("#stripes").evaluate("(e)=>{let r=e.getBoundingClientRect();return [r.left,r.top,r.right,r.bottom]}")
   screen=Image.open(io.BytesIO(page.screenshot())).convert("RGB")
   global_box=tuple(round(v*d) for v in stripe);crop_x=math.ceil(math.ceil(l)*d);crop_y=math.ceil(math.ceil(t)*d)
   relative=(global_box[0]-crop_x,global_box[1]-crop_y,global_box[2]-crop_x,global_box[3]-crop_y)
   assert ImageChops.difference(screen.crop(global_box),image.crop(relative)).getbbox() is None
   print("PASS Edge visible-tab native crop exact device pixels",info,"PNG",image.size,flush=True)
   for post in ("104","105"):
    nav(post);old=len(sent);click("#card .eagle-native-snapshot");snapshot_state("failed",12);assert len(sent)==old
    assert not page.locator(".eagle-native-permission-tip").count(),"Unrelated geometry incorrectly prompted permission"
    print("PASS Edge refuses tall/occluded post without permission prompt",post,flush=True)
   if os.environ.get("EAGLE_EDGE_SNAPSHOT_ONLY"):raise SystemExit(0)
   nav("101");click("#card .eagle-gear");page.locator(".eagle-settings").wait_for();assert page.locator(".eagle-settings-group").count()==4
   page.locator('[data-section="capture"] summary').click();toggle=page.locator('[data-eagle-setting="showNativeScreenshotIcon"]');assert toggle.is_checked();toggle.locator("xpath=..").click();assert not toggle.is_checked()
   page.reload();page.locator("#card .eagle-gear").wait_for();assert not page.locator("#card .eagle-native-snapshot").is_visible() and page.locator(direct).is_visible()
   print("PASS Edge actual settings storage camera-only switch",flush=True)
   options=ctx.new_page();options.goto("chrome-extension://"+ext+"/options.html");options.locator("#export").click()
   cfg=json.loads(options.locator("#json").input_value());assert cfg["values"]["showNativeScreenshotIcon"] is False
   options.locator("#json").fill(json.dumps({"schema":1,"values":{"showNativeScreenshotIcon":True,"authorTag":True}}));options.locator("#import").click()
   options.locator("#result",has_text="2").wait_for();options.close()
   page.reload();page.locator("#card .eagle-native-snapshot").wait_for();print("PASS Edge real settings export/import",flush=True)
   # Actual opt-in archive in the mock only, with an extension-private journal.
   options=ctx.new_page();options.goto("chrome-extension://"+ext+"/options.html")
   options.locator("#json").fill(json.dumps({"schema":1,"values":{"authorFolderEnabled":True,"authorRootId":"root","authorGroupEnabled":False,"authorQuarterEnabled":False}}));options.locator("#import").click();options.wait_for_function("document.querySelector('#result').textContent.includes('4')");options.close()
   nav("107");old=len(sent);click(direct);state("confirmed",25)
   assert len(sent)==old+1 and sent[-1].get("folderId")=="folder-1" and len(folderCreates)==1
   nav("108");old=len(sent);click(direct);state("confirmed",25)
   assert len(sent)==old+1 and sent[-1].get("folderId")=="folder-1" and len(folderCreates)==1
   assert worker.evaluate("async()=>((await chrome.storage.session.get('eagleArchiveActiveV1')).eagleArchiveActiveV1||[]).length===0")
   print("PASS Edge actual author-folder create/reuse with journal cleared after receipt",flush=True)
  if os.environ.get("EAGLE_EDGE_LARGE"):
   nav("109");page.locator("#gallery img").first.hover();page.locator(".eagle-collage-fab.show").wait_for();click(".eagle-collage-fab");page.locator(".eagle-collage-stage canvas").wait_for()
   click(".eagle-collage-mode[data-layout=grid]");old=len(sent);click(".eagle-panel-mask button.eagle-btn.primary")
   page.wait_for_function("['confirmed','failed'].includes(document.querySelector('.eagle-save-preview.show:not(.eagle-native-toast)')?.dataset.previewState)",timeout=80000)
   actual=page.locator(".eagle-save-preview.show:not(.eagle-native-toast)").get_attribute("data-preview-state")
   if actual!="confirmed":
    reason=page.locator(".eagle-sp-announcement").first.text_content();time.sleep(.8)
    print("LARGE UNCONFIRMED",reason,len(sent)-old,[q for p,q in hits if p=="/original"],page.evaluate("document.documentElement.dataset.fixtureReceiptDebug"),[(r["url"],r["ext"],r["name"]) for r in rows],flush=True)
   assert len(sent)==old+1,("Large output never reached the mock Eagle",actual,len(sent)-old)
   data=sent[-1]["url"];assert len(data)>64*1024*1024
   raw=base64.b64decode(data.split(",",1)[1]);image=Image.open(io.BytesIO(raw)).convert("RGB");assert image.size==(4000,4000)
   for pt,expected in zip(((100,100),(2100,100),(100,2100),(2100,2100)),((220,30,30),(30,200,30),(30,30,220),(220,170,20))):
    assert max(abs(a-b) for a,b in zip(image.getpixel(pt),expected))<=4
   print("EDGE 64MiB IPC boundary: one complete original PNG payload",len(raw),len(data),hashlib.sha256(raw).hexdigest(),"receipt",actual,flush=True)
   if actual!="confirmed":print("LIMIT large Edge receipt not verified; UI never marked success",flush=True)
  other=ctx.new_page();other.goto("http://localhost:"+str(server.server_address[1])+"/?post=101");time.sleep(.4);assert not other.locator(".eagle-native-snapshot").count()
  print("PASS unrelated origin no injection; no real Eagle/website used",flush=True)
 finally:
  ctx.close();server.shutdown();print("fixture directory",tmp,flush=True)
