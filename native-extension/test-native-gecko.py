import os,json,socket,sys,time,tempfile,shutil,subprocess,pathlib,threading,http.server,urllib.parse,base64,struct,io
# Isolated integration test. No real X or Eagle, no existing browser profile.
ROOT=pathlib.Path(__file__).resolve().parent.parent
GECKO=pathlib.Path(sys.argv[1])
tmp=pathlib.Path(tempfile.mkdtemp(prefix="eagle-native-fixture-",dir=ROOT.parent))
profile=tmp/"profile";profile.mkdir()
log=open(tmp/"gecko.log","w",encoding="utf8")
def poll(f,timeout=15):
 end=time.monotonic()+timeout
 while time.monotonic()<end:
  try:
   v=f()
   if v:return v
  except Exception:pass
  time.sleep(.15)
 raise RuntimeError("timed out")
class Marionette:
 def __init__(self,port):
  self.sock=poll(lambda:socket.create_connection(("127.0.0.1",port),.5),25)
  self.sock.settimeout(30);self.seq=0;print("Marionette",self.recv(),flush=True)
 def recv(self):
  size=b""
  while not size.endswith(b":"):
   c=self.sock.recv(1)
   if not c:raise RuntimeError("connection closed")
   size+=c
  remain=int(size[:-1]);chunks=[]
  while remain:
   data=self.sock.recv(remain)
   if not data:raise RuntimeError("connection closed")
   chunks.append(data);remain-=len(data)
  return json.loads(b"".join(chunks))
 def call(self,name,p=None):
  self.seq+=1;b=json.dumps([0,self.seq,name,p or {}]).encode()
  self.sock.sendall(str(len(b)).encode()+b":"+b)
  r=self.recv()
  if r[2]:raise RuntimeError(name+": "+str(r[2]))
  return r[3]
 def js(self,script,args=None,async_=False):
  r=self.call("WebDriver:ExecuteAsyncScript" if async_ else "WebDriver:ExecuteScript",{"script":script,"args":args or [],"newSandbox":True})
  return r.get("value") if isinstance(r,dict) else r
 def context(self,ctx):return self.call("Marionette:SetContext",{"value":ctx})
 def click(self,x,y,button=0):
  return self.call("WebDriver:PerformActions",{"actions":[{"type":"pointer","id":"mouse","parameters":{"pointerType":"mouse"},"actions":[{"type":"pointerMove","duration":0,"origin":"viewport","x":int(x),"y":int(y)},{"type":"pointerDown","button":button},{"type":"pointerUp","button":button}]}]})
rows=[];sent=[];hits=[];creates=[];folders=[{"id":"root","name":"Root","children":[]}];tree_lock=threading.Lock()
def find_folder(id,tree=folders):
 for f in tree:
  if f["id"]==id:return f
  child=find_folder(id,f.get("children",[]))
  if child:return child
 return None
HTML='''<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';script-src 'unsafe-inline';connect-src 'self';img-src data:"><title>Native capture fixture</title>
<style>body{margin:0;background:#cf1100;color:black}article{box-sizing:border-box;width:352px;height:250px;margin:12px 20px;background:#fcfcfc;padding:13px;border:2px solid #000}#other{height:130px;background:#1122cc;color:white}.tile{width:120px;height:50px;background:#00e1a1;margin:6px 0}button{font-size:13px}a{color:black}.quote{background:#ffe882;padding:4px}#quoted{height:auto;width:auto;margin:2px 0;padding:4px;border:0}.block{height:1200px}</style>
<article id="card"><div data-testid="User-Name"><a href="/fixture">Fixture author</a> <a href="/fixture">@fixture</a></div><a href="https://x.com/fixture/status/101"><time datetime="2026-01-02T12:00:00Z">Jan 2</time></a><div data-testid="tweetText">Real rendered card<br>Translated text</div><div class="tile">Media pixels</div><a href="https://x.com/fixture/status/101/photo/1"><img src="https://pbs.twimg.com/media/FixtureNative001.jpg"></a><article id="quoted" class="quote" data-testid="tweet"><a href="https://x.com/quoted/status/991"><time datetime="2026-01-01T00:00:00Z">Quote</time></a> Visible quote</article><div role="group"><button data-engagement-action="reply">Reply</button></div></article>
<article id="other">UNRELATED ADJACENT CARD</article><div class="block"></div>
<script>window.hasGM=typeof GM_getValue;window.hasEagleAdapter=typeof EagleAdapter;fetch("/graphql").catch(()=>{});</script>'''
class Handler(http.server.BaseHTTPRequestHandler):
 def log_message(self,*args):pass
 def respond(self,content,typ):
  self.send_response(200);self.send_header("Content-Type",typ);self.send_header("Content-Length",str(len(content)));self.end_headers();self.wfile.write(content)
 def obj(self,data):self.respond(json.dumps({"status":"success","data":data}).encode(),"application/json")
 def do_GET(self):
  p=urllib.parse.urlparse(self.path);hits.append(("GET",p.path+"?"+p.query if p.path=="/fixtureTrace" else p.path))
  if p.path in ("/api/v2/library/info","/api/library/info"):return self.obj({"path":"only-fixture.library"})
  if p.path=="/api/item/list":return self.obj(rows)
  if p.path=="/api/folder/list":
   with tree_lock:tree=json.loads(json.dumps(folders))
   return self.obj(tree)
  if p.path=="/api/tag/list":return self.obj([])
  if p.path=="/api/item/info":
   id=urllib.parse.parse_qs(p.query).get("id",[""])[0]
   return self.obj(next((r for r in rows if r["id"]==id),None))
  id=urllib.parse.parse_qs(p.query).get("post",["101"])[0]
  if p.path=="/graphql":return self.obj({"rest_id":id,"legacy":{"id_str":id,"full_text":"Fixture GraphQL observed","extended_entities":{"media":[{"type":"photo","id_str":"123"+id,"expanded_url":"https://x.com/fixture/status/"+id+"/photo/1","media_url_https":"https://pbs.twimg.com/media/FixtureNative"+id+".jpg"}]}}})
  page=HTML.replace("status/101","status/"+id).replace("FixtureNative001","FixtureNative"+id).replace('fetch("/graphql")','fetch("/graphql?post='+id+'")')
  return self.respond(page.encode(),"text/html; charset=utf-8")
 def do_POST(self):
  body=json.loads(self.rfile.read(int(self.headers["Content-Length"])))
  if self.path=="/api/folder/create":
   # Simulate delay so a second real tab can contend for the same parent.
   time.sleep(.65)
   with tree_lock:
    parent=find_folder(body["parent"])
    if parent is None:self.send_error(404);return
    creates.append(dict(body))
    child={"id":"folder-"+str(len(creates)),"name":body["folderName"],"children":[]};parent["children"].append(child)
   return self.obj(child)
  if self.path!="/api/item/addFromURL":self.send_error(404);return
  sent.append(body)
  rows.insert(0,{"id":"fixture-"+str(len(sent)),"name":body["name"],"ext":"png" if body["url"].startswith("data:") else "jpg","url":body["website"],"tags":body.get("tags",[]),"folders":[body["folderId"]] if body.get("folderId") else []})
  self.obj({})
server=http.server.ThreadingHTTPServer(("127.0.0.1",0),Handler);port=server.server_address[1]
threading.Thread(target=server.serve_forever,daemon=True).start()
origin=f"http://127.0.0.1:{port}"
with socket.socket() as s:s.bind(("127.0.0.1",0));marionette_port=s.getsockname()[1]
prefs={
 "marionette.port":marionette_port,"marionette.enabled":True,"browser.shell.checkDefaultBrowser":False,"browser.startup.page":0,
 "browser.startup.homepage":"about:blank","browser.startup.homepage_override.mstone":"ignore","browser.aboutwelcome.enabled":False,
 "browser.newtabpage.enabled":False,"browser.tabs.warnOnClose":False,"app.update.enabled":False,"app.update.auto":False,
 "datareporting.policy.dataSubmissionEnabled":False,"toolkit.telemetry.enabled":False,"browser.discovery.enabled":False,
 "extensions.update.enabled":False,"extensions.blocklist.enabled":False,"extensions.getAddons.cache.enabled":False,
 "network.captive-portal-service.enabled":False,"network.connectivity-service.enabled":False,"network.prefetch-next":False,
 "network.dns.disablePrefetch":True,"browser.region.update.enabled":False,"browser.safebrowsing.phishing.enabled":False,
 "browser.safebrowsing.malware.enabled":False,"browser.search.update":False,
 "network.proxy.type":1,"network.proxy.http":"127.0.0.1","network.proxy.http_port":9,"network.proxy.ssl":"127.0.0.1","network.proxy.ssl_port":9,
 "network.proxy.no_proxies_on":"127.0.0.1,localhost","network.proxy.allow_hijacking_localhost":False,
 "dom.disable_open_during_load":True,"extensions.webextensions.keepStorageOnUninstall":False
}
(profile/"user.js").write_text("\n".join("user_pref("+json.dumps(k)+","+json.dumps(v)+");" for k,v in prefs.items()),encoding="utf8")
addon=tmp/"addon";shutil.copytree(ROOT/"native-extension"/"dist",addon)
manifest=json.loads((addon/"manifest.json").read_text(encoding="utf8"))
manifest["host_permissions"]=["http://127.0.0.1/*"]
for content in manifest["content_scripts"]:content["matches"]=["http://127.0.0.1/*"]
(addon/"manifest.json").write_text(json.dumps(manifest),encoding="utf8")
policy=(addon/"policy.js").read_text(encoding="utf8").replace('const FIXTURE_ORIGIN = "";',f'const FIXTURE_ORIGIN = "{origin}";').replace('const API_ORIGIN = "http://localhost:41595";',f'const API_ORIGIN = "{origin}";')
(addon/"policy.js").write_text(policy,encoding="utf8")
collector=(addon/"collector.js").read_text(encoding="utf8").replace('const EAGLE_API = "http://localhost:41595";',f'const EAGLE_API = "{origin}";')
(addon/"collector.js").write_text(collector,encoding="utf8")
assert "http://localhost:41595" not in collector
# Only the fixture install receives these real extension storage settings.
bg=addon/"background.js";bg.write_text(bg.read_text(encoding="utf8")+'\n browser.runtime.onInstalled.addListener(()=>browser.storage.local.set({authorFolderEnabled:true,authorGroupEnabled:true,authorQuarterEnabled:true,authorRootId:"root",askCategory:false,rememberFolder:true,notificationMode:"both"}));\n',encoding="utf8")
p=subprocess.Popen([str(GECKO),"-headless","-no-remote","-new-instance","-profile",str(profile),"-marionette","-remote-allow-system-access","about:blank"],stdout=log,stderr=log,creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0),env={**os.environ,"MOZ_REMOTE_ALLOW_SYSTEM_ACCESS":"1"})
try:
 m=Marionette(marionette_port)
 print("session",m.call("WebDriver:NewSession",{"capabilities":{"alwaysMatch":{"acceptInsecureCerts":False},"firstMatch":[{}]}}),flush=True)
 m.context("chrome")
 print("install",m.call("Addon:Install",{"path":str(addon),"temporary":True}),flush=True)
 m.context("content")
 new=m.call("WebDriver:NewWindow",{"type":"tab"});print("new tab",new,flush=True)
 handle=new.get("handle") or new.get("value",{}).get("handle");m.call("WebDriver:SwitchToWindow",{"handle":handle})
 m.call("WebDriver:Navigate",{"url":origin+"/"})
 print("collector boot",poll(lambda:m.js("return document.querySelectorAll('.eagle-native-snapshot').length"),10),flush=True)
 isolation=m.js("return [window.hasGM,window.hasEagleAdapter]");print("page isolation",isolation,flush=True);assert isolation==["undefined","undefined"]
 def pointer(selector,button=0):
  pt=m.js("let r=document.querySelector(arguments[0]).getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]",[selector])
  m.click(*pt,button=button)
 def status_contains(text):
  return m.js("return document.querySelector('.eagle-native-toast')?.textContent||''").find(text)>=0
 # Real ordinary-save click and second same-author tab while folder operations
 # are active; verify the background coordinator, exact creates and reuse.
 direct="#card .eagle-bar-btn:not(.eagle-gear):not(.eagle-native-snapshot)"
 m.js("document.querySelector(arguments[0]).click()",[direct]);time.sleep(.4);assert not sent
 first=handle
 pointer(direct)
 second=m.call("WebDriver:NewWindow",{"type":"tab"}).get("handle")
 m.call("WebDriver:SwitchToWindow",{"handle":second});m.call("WebDriver:Navigate",{"url":origin+"/?post=102"})
 poll(lambda:m.js("return !!document.querySelector(arguments[0])",[direct]),8);pointer(direct)
 try:poll(lambda:len(sent)==2,22)
 except Exception:
  print("archive errors",creates,hits,m.js("return document.body.innerText"),flush=True);raise
 assert [c["folderName"] for c in creates]==["F","Fixture author (@fixture)","2026-Q1"],creates
 assert all(p["folderId"]=="folder-3" and p["url"].endswith("?name=orig") for p in sent),sent
 assert set(p["website"] for p in sent)=={"https://x.com/fixture/status/101/photo/1","https://x.com/fixture/status/102/photo/1"}
 print("PASS actual two-tab automatic folder routing, exactly F / author / 2026-Q1 creates",flush=True)
 # Fresh tab has no browser-native capture action granted. A direct trusted
 # camera click may either be genuinely supported by the browser, or refuse
 # with the explicit first-use instruction, but never silently post on denial.
 pointer("#card .eagle-native-snapshot")
 poll(lambda:m.js("return !!document.querySelector('.eagle-native-toast')"),8)
 poll(lambda:len(sent)>2 or m.js("return document.querySelector('.eagle-native-toast')?.dataset.nativeState==='error'"),8)
 if len(sent)==2:
  denial=m.js("return document.querySelector('.eagle-native-toast').textContent")
  assert "右键" in denial and "Alt+Shift+S" in denial,denial
  print("PASS first direct click denied safely with native menu/shortcut instruction",denial,flush=True)
 else:
  assert len(sent)==3 and sent[-1]["url"].startswith("data:image/png;base64,")
  poll(lambda:m.js("return document.querySelector('.eagle-native-toast')?.dataset.nativeState==='receipt'"),10)
  print("PASS browser supported direct native capture without prior context menu",flush=True)
 baseline=len(sent)
 m.call("WebDriver:SwitchToWindow",{"handle":first})
 # Enable the existing ask-category setting via trusted UI. Native screenshots
 # remain one-click and use configured author archive instead of showing a modal.
 pointer(direct,button=2)
 pointer("#card .eagle-gear")
 poll(lambda:m.js("return !!document.querySelector('[data-eagle-setting=askCategory]')"),6)
 assert m.js("return document.querySelector('[data-eagle-setting=askCategory]').checked"),"actual category setting did not change"
 m.call("WebDriver:PerformActions",{"actions":[{"type":"key","id":"key","actions":[{"type":"keyDown","value":"\ue00c"},{"type":"keyUp","value":"\ue00c"}]}]})
 poll(lambda:m.js("return !document.querySelector('.eagle-panel-mask')"),5)
 m.js("document.body.style.paddingTop='240px';window.scrollTo(0,200);")
 assert m.js("return window.scrollY")>=200
 def native_menu(selector="#card #quoted"):
  m.context("content");pointer(selector,button=2);m.context("chrome")
  result=poll(lambda:m.js("let e=[...document.querySelectorAll('menuitem')].find(e=>(e.label||'').includes('保存原帖截图到 Eagle'));return e?.id"),7)
  assert m.js("return ![...document.querySelectorAll('menuitem')].some(e=>(e.label||'').includes('Eagle 收藏设置'))"),"duplicate browser context entry"
  m.js("document.getElementById(arguments[0]).doCommand();document.getElementById('contentAreaContextMenu')?.hidePopup();",[result]);m.context("content")
 native_menu()
 try:poll(lambda:len(sent)==baseline+1,12)
 except Exception:print("native error",m.js("return document.querySelector('.eagle-native-toast')?.textContent"),flush=True);raise
 snapshot=sent[-1];data=base64.b64decode(snapshot["url"].split(",",1)[1]);w,h=struct.unpack(">II",data[16:24])
 assert snapshot["website"]=="https://x.com/fixture/status/101" and "原帖快照" in snapshot["name"] and snapshot["folderId"]=="folder-3"
 assert [w,h]==m.js("let a=document.querySelector('#card').getBoundingClientRect();return [Math.floor(a.right+scrollX)-Math.ceil(a.left+scrollX),Math.floor(a.bottom+scrollY)-Math.ceil(a.top+scrollY)].map(n=>Math.round(n*devicePixelRatio))")
 from PIL import Image
 def colors_of(data):
  im=Image.open(io.BytesIO(data)).convert("RGB");return {rgb:count for count,rgb in im.getcolors(im.width*im.height)}
 palette=colors_of(data)
 assert palette.get((252,252,252),0)>1000 and palette.get((0,225,161),0)>1000 and palette.get((255,232,130),0)>1000
 assert palette.get((207,17,0),0)==0 and palette.get((17,34,204),0)==0
 (tmp/"synthetic-native-card.png").write_bytes(data)
 poll(lambda:status_contains("快照已入库"),10)
 receipt=m.js("return document.querySelector('.eagle-native-toast')?.textContent")
 assert "Root / F / Fixture author (@fixture) / 2026-Q1" in receipt,receipt
 assert m.js("return !!document.querySelector('.eagle-native-toast-open')&&!document.querySelector('.eagle-panel-mask')")
 assert m.js("return ![...document.querySelectorAll('img')].some(e=>e.src.includes('data:image/png;base64,iVBORw0KGgo')&&e.src.length>5000)")
 print("PASS native",w,h,"nonzero scroll, one entry, no category; actual receipt",receipt,flush=True)
 # ActiveTab was granted through the browser menu. A physical camera click
 # can reuse it; synthetic page clicks must never trigger capture.
 m.js("document.querySelector('#card .eagle-native-snapshot').click()");time.sleep(.6);assert len(sent)==baseline+1
 pointer("#card .eagle-native-snapshot")
 try:poll(lambda:len(sent)==baseline+2,10)
 except Exception:print("inline error",m.js("return document.querySelector('.eagle-native-toast')?.textContent"),flush=True);raise
 poll(lambda:status_contains("快照已入库"),10)
 print("PASS trusted direct in-post click after browser activeTab grant",flush=True)
 # A tall card extending below the viewport must use native document rect,
 # capture distinctive below-viewport band, and not adjacent card pixels.
 dimensions=m.js("let a=document.querySelector('#card');a.style.height='1250px';let band=document.createElement('div');band.id='offscreen-band';band.style.cssText='position:absolute;left:16px;top:1040px;width:200px;height:110px;background:rgb(131,36,201)';a.style.position='relative';a.append(band);window.scrollTo(0,200);return [a.getBoundingClientRect().top,a.getBoundingClientRect().bottom,innerHeight,scrollY]")
 assert dimensions[0]>=0 and dimensions[1]>dimensions[2],dimensions
 native_menu()
 try:poll(lambda:len(sent)==baseline+3,12)
 except Exception:print("tall native error",m.js("return document.querySelector('.eagle-native-toast')?.textContent"),flush=True);raise
 tall_data=base64.b64decode(sent[-1]["url"].split(",",1)[1]);tw,th=struct.unpack(">II",tall_data[16:24]);tall=colors_of(tall_data)
 print("tall dimensions",tw,th,"offscreen color",tall.get((131,36,201),0),flush=True)
 assert (tw,th)==(352,1250) and tall.get((131,36,201),0)>10000,"Browser native offscreen band missing"
 assert tall.get((207,17,0),0)==0 and tall.get((17,34,204),0)==0,"Unrelated pixels in tall capture"
 assert m.js("return scrollY")==dimensions[3],"Screenshot moved browser scroll"
 (tmp/"synthetic-native-tall-card.png").write_bytes(tall_data)
 poll(lambda:status_contains("快照已入库"),10)
 print("PASS complete native tall card with actual offscreen pixels, no adjacent content or scrolling",flush=True)
 m.js("let a=document.querySelector('#card');a.style.height='250px';document.querySelector('#offscreen-band').remove();a.style.position='';let r=a.getBoundingClientRect();let e=document.createElement('div');e.id='fixture-overlay';e.style.cssText='position:fixed;pointer-events:none;z-index:9000;width:4px;height:4px;background:#f0f;left:'+(r.left+101)+'px;top:'+(r.top+87)+'px';document.body.append(e)")
 native_menu();poll(lambda:status_contains("遮挡"),6);assert len(sent)==baseline+3
 print("PASS pointer-events:none overlap rejected",flush=True)
 m.js("document.querySelector('#fixture-overlay').remove();document.querySelector('#card').style.transform='rotate(1deg)'")
 native_menu();poll(lambda:status_contains("旋转"),6);assert len(sent)==baseline+3
 print("PASS non-translation transform rejected",flush=True)
 m.js("document.querySelector('#card').style.transform='';window.scrollTo(0,275)")
 native_menu();poll(lambda:status_contains("顶部"),6);assert len(sent)==baseline+3
 print("PASS hidden card top rejected",flush=True)
finally:
 server.shutdown()
 try:m.call("Marionette:Quit",{"flags":["eForceQuit"]})
 except Exception:pass
 try:p.wait(timeout=5)
 except subprocess.TimeoutExpired:p.terminate()
 log.close()
 print("disposable fixture logs:",tmp,flush=True)
 if sys.exc_info()[0]: print((tmp/"gecko.log").read_text(encoding="utf8",errors="replace")[-1800:],flush=True)
