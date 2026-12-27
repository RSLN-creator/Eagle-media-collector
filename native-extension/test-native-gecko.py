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
rows=[];sent=[];hits=[]
HTML='''<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';script-src 'unsafe-inline';connect-src 'self';img-src data:"><title>Native capture fixture</title>
<style>body{margin:0;background:#cf1100;color:black}article{box-sizing:border-box;width:352px;height:230px;margin:12px 20px;background:#fcfcfc;padding:13px;border:2px solid #000}#other{height:130px;background:#1122cc;color:white}.tile{width:120px;height:50px;background:#00e1a1;margin:6px 0}button{font-size:13px}a{color:black}.quote{background:#ffe882;padding:4px}.block{height:1200px}</style>
<article id="card"><div data-testid="User-Name"><a href="/fixture">Fixture author</a> <a href="/fixture">@fixture</a></div><a href="https://x.com/fixture/status/101"><time datetime="2026-01-02T12:00:00Z">Jan 2</time></a><div data-testid="tweetText">Real rendered card<br>Translated text</div><div class="tile">Media pixels</div><a href="https://x.com/fixture/status/101/photo/1"><img src="https://pbs.twimg.com/media/FixtureNative001.jpg"></a><div class="quote">Visible quote</div><div role="group"><button data-engagement-action="reply">Reply</button></div></article>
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
  if p.path in ("/api/folder/list","/api/tag/list"):return self.obj([])
  if p.path=="/api/item/info":
   id=urllib.parse.parse_qs(p.query).get("id",[""])[0]
   return self.obj(next((r for r in rows if r["id"]==id),None))
  if p.path=="/graphql":return self.obj({"rest_id":"101","legacy":{"id_str":"101","full_text":"Fixture GraphQL observed","extended_entities":{"media":[{"type":"photo","id_str":"123","expanded_url":"https://x.com/fixture/status/101/photo/1","media_url_https":"https://pbs.twimg.com/media/FixtureNative001.jpg"}]}}})
  return self.respond(HTML.encode(),"text/html; charset=utf-8")
 def do_POST(self):
  if self.path!="/api/item/addFromURL":self.send_error(404);return
  body=json.loads(self.rfile.read(int(self.headers["Content-Length"])));sent.append(body)
  rows.insert(0,{"id":"fixture-"+str(len(sent)),"name":body["name"],"ext":"png" if body["url"].startswith("data:") else "jpg","url":body["website"],"tags":body.get("tags",[])})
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
 print("navigation",m.js("return [location.href,document.title,document.body?.innerText,document.querySelectorAll('article').length,document.querySelector('#eagle-save-style')!==null]"),flush=True)
 print("server hits",hits,flush=True)
 print("collector boot",poll(lambda:m.js("return document.querySelectorAll('.eagle-bar-wrap').length"),10),flush=True)
 isolation=m.js("return [window.hasGM,window.hasEagleAdapter]");print("page isolation",isolation,flush=True);assert isolation==["undefined","undefined"]
 print("api hits",hits,flush=True)
 # Synthetic page .click() must be ignored, then real browser pointer works.
 m.js("document.querySelector('#card .eagle-bar-btn:not(.eagle-gear)').click()")
 time.sleep(.7);assert not sent,"Synthetic page action triggered real write"
 point=m.js("let r=document.querySelector('#card .eagle-bar-btn:not(.eagle-gear)').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]")
 m.click(*point)
 try:poll(lambda:len(sent)==1,10)
 except Exception:
  print("save diagnostics",hits, m.js("return [...document.querySelectorAll('.eagle-bar-btn,.eagle-sp-label,.eagle-collage-result')].map(e=>[e.className,e.title,e.getAttribute('aria-label'),e.textContent])"),flush=True)
  m.context("chrome");print("browser console",m.js("return Services.console.getMessageArray().map(e=>e.message||e.errorMessage||String(e)).slice(-40)"),flush=True)
  raise
 print("original import",sent[0]["url"],sent[0]["website"],flush=True)
 assert sent[0]["url"].startswith("https://pbs.twimg.com/media/")
 assert sent[0]["website"]=="https://x.com/fixture/status/101/photo/1"
 # Wait for prior collector notice to clear naturally; prove nonzero scroll.
 poll(lambda:m.js("return !document.querySelector('.eagle-save-preview.show')"),8)
 m.js("document.body.style.paddingTop='240px';window.scrollTo(0,200);")
 assert m.js("return window.scrollY")>=200
 time.sleep(.6)
 def native_menu():
  m.context("content")
  pt=m.js("let r=document.querySelector('#card .tile').getBoundingClientRect();return [r.x+20,r.y+20]")
  m.click(*pt,button=2)
  m.context("chrome")
  item=poll(lambda:m.js("let e=[...document.querySelectorAll('menuitem')].find(e=>/native post snapshot/i.test(e.label||''));return e?.id"),6)
  m.js("document.getElementById(arguments[0]).doCommand();document.getElementById('contentAreaContextMenu')?.hidePopup();",[item])
  m.context("content")
 native_menu()
 poll(lambda:len(sent)==2,10)
 snapshot=sent[1];print("snapshot import",snapshot["name"],snapshot["website"],len(snapshot["url"]),flush=True)
 data=base64.b64decode(snapshot["url"].split(",",1)[1]);assert data.startswith(b"\x89PNG\r\n\x1a\n")
 w,h=struct.unpack(">II",data[16:24]);print("native PNG dimensions",w,h,"nonzero scroll",flush=True)
 assert snapshot["website"]=="https://x.com/fixture/status/101"
 assert "原帖快照" in snapshot["name"] and not snapshot.get("tags")
 assert [w,h]==m.js("let a=document.querySelector('#card').getBoundingClientRect();return [Math.floor((a.right+scrollX))-Math.ceil(a.left+scrollX),Math.floor(a.bottom+scrollY)-Math.ceil(a.top+scrollY)].map(n=>Math.round(n*devicePixelRatio))")
 from PIL import Image
 im=Image.open(io.BytesIO(data)).convert("RGB")
 colors=im.getcolors(w*h)
 palette={rgb:count for count,rgb in colors}
 assert palette.get((252,252,252),0)>1000 and palette.get((0,225,161),0)>1000 and palette.get((255,232,130),0)>1000,"Actual card color tiles missing"
 assert palette.get((207,17,0),0)==0 and palette.get((17,34,204),0)==0,"Outside-card pixels appeared"
 (tmp/"synthetic-native-card.png").write_bytes(data)
 assert m.js("return ![...document.querySelectorAll('img')].some(e=>e.src.includes('data:image/png;base64,iVBORw0KGgo')&&e.src.length>5000)"),"PNG leaked into DOM"
 print("PASS native-region pixels, canonical identity, no other card, no DOM screenshot",flush=True)
 # The card must remain unobscured. Small pointer-events:none overlay cannot
 # be seen by regular elementFromPoint hit-testing but must still be rejected.
 poll(lambda:m.js("return !document.querySelector('.eagle-save-preview.show')"),8)
 m.js("let r=document.querySelector('#card').getBoundingClientRect();let e=document.createElement('div');e.id='fixture-overlay';e.style.cssText='position:fixed;pointer-events:none;z-index:9000;width:4px;height:4px;background:#f0f;left:'+(r.left+101)+'px;top:'+(r.top+87)+'px';document.body.append(e)")
 native_menu()
 poll(lambda:m.js("return /overlaps|intersects/i.test(document.querySelector('#eagle-collage-result')?.textContent||'')"),6)
 assert len(sent)==2,"Overlay incorrectly submitted"
 print("PASS pointer-events:none overlap rejected",flush=True)
 m.js("document.querySelector('#fixture-overlay').remove();document.querySelector('#card').style.transform='rotate(1deg)'")
 native_menu()
 poll(lambda:m.js("return /Transformed post geometry/i.test(document.querySelector('#eagle-collage-result')?.textContent||'')"),6)
 assert len(sent)==2,"Rotated card incorrectly submitted"
 print("PASS non-translation transform rejected",flush=True)
 m.js("document.querySelector('#card').style.transform='';window.scrollTo(0,275)")
 native_menu()
 poll(lambda:m.js("return /Entire post must be visible/i.test(document.querySelector('#eagle-collage-result')?.textContent||'')"),6)
 assert len(sent)==2,"Partially visible card incorrectly submitted"
 print("PASS partial viewport rejected",flush=True)
finally:
 server.shutdown()
 try:m.call("Marionette:Quit",{"flags":["eForceQuit"]})
 except Exception:pass
 try:p.wait(timeout=5)
 except subprocess.TimeoutExpired:p.terminate()
 log.close()
 print("disposable fixture logs:",tmp,flush=True)
 if sys.exc_info()[0]: print((tmp/"gecko.log").read_text(encoding="utf8",errors="replace")[-1800:],flush=True)
