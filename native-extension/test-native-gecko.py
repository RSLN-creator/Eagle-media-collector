import os,json,socket,sys,time,tempfile,shutil,subprocess,pathlib,threading,http.server,urllib.parse,base64,struct,io
# Isolated integration test. No real X or Eagle, no existing browser profile.
from profile_fixture import timeline_html,check_snapshot,instrument_collector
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
decoded_fixtures={}
if os.environ.get("EAGLE_TEST_DECODE_STRESS_ONLY"):
 # Four bounded, independently generated originals: actual 20.25M total
 # source pixels, 16M-pixel output canvas, not padded low-resolution PNGs.
 from PIL import Image
 import numpy as np
 for i,color in enumerate(((220,30,30),(30,200,30),(30,30,220),(220,170,20)),1):
  rng=np.random.default_rng(408+i);pixels=rng.integers(0,256,(2250,2250,3),dtype=np.uint8)
  pixels[0:280,0:280]=color
  buf=io.BytesIO();Image.fromarray(pixels).save(buf,format="JPEG",quality=94,subsampling=0);decoded_fixtures[i]=buf.getvalue()
held=[];rows=[];sent=[];hits=[];creates=[];timings=[];v2_read_metrics=[];
library_path="only-fixture.library"

if os.environ.get("EAGLE_TEST_V2_BENCH"):
 rows.extend({"id":"v2-old-"+str(i),"name":"Synthetic history "+str(i),"url":"https://x.com/fixture/status/"+str(8000+i)+"/photo/1","ext":"jpg","annotation":"x"*4096,"isDeleted":False} for i in range(95))
snapshot_submit_gate=threading.Event();baseline_refuse=threading.Event();oversize_api_gate=threading.Event();folders=[{"id":"root","name":"Root","children":[]}];tree_lock=threading.Lock()
if os.environ.get("EAGLE_TEST_PRIVATE_ONLY") or os.environ.get("EAGLE_TEST_EMBEDDED_ONLY"):folders[0]["name"]="LOCAL_FOLDER_ONLY_GECKO"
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
<script>window.hasGM=typeof GM_getValue;window.hasEagleAdapter=typeof EagleAdapter;fetch("/i/api/graphql/fixture/TweetDetail").catch(()=>{});</script>'''
# Solid-color 32×32 one-second silent VP8/WebM, generated once by FFmpeg.
VIDEO_FIXTURE="GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAJEEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHYTbuMU6uEElTDZ1OsggElTbuMU6uEHFO7a1OsggIu7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsirXsYMPQkBNgI1MYXZmNjIuMTIuMTAxV0GNTGF2ZjYyLjEyLjEwMUSJiECPQAAAAAAAFlSua8iuAQAAAAAAAD/XgQFzxYhjTMA+rOTk15yBACK1nIN1bmSIgQCGhVZfVlA4g4EBI+ODhA7msoDgkLCBILqBIJqBAlWwhFW5gQESVMNn/HNzoGPAgGfImkWjh0VOQ09ERVJEh41MYXZmNjIuMTIuMTAxc3PWY8CLY8WIY0zAPqzk5NdnyKFFo4dFTkNPREVSRIeUTGF2YzYyLjI4LjEwMSBsaWJ2cHhnyKFFo4hEVVJBVElPTkSHkzAwOjAwOjAxLjAwMDAwMDAwMAAfQ7Z1QILngQCjuIEAAICQAgCdASogACAAAEcIhYWIhYSIAgICdaoCB/kiTCD+84d/UjDF2P/+djf/Oxv/nY3/nMgAo5WBAPoAsQEAARAQABgAGFgv9AAIcACjlYEB9ACxAQABEBAAGAAYWC/0AAhwAKOVgQLuALEBAAEQEAAYABhYL/QACHAAHFO7a5G7j7OBALeK94EB8YIBpvCBAw=="
def poster(id):return "https://pbs.twimg.com/ext_tw_video_thumb/300000000000000"+id+"/pu/img/fixture.jpg"
def video_url(id,quality="1280x720"):return "https://video.twimg.com/ext_tw_video/300000000000000"+id+"/pu/vid/avc1/"+quality+"/fixture.mp4?tag=12"
def video_graphql(id):
 result={"rest_id":id,"legacy":{"id_str":id,"full_text":"Synthetic video fixture","extended_entities":{"media":[{"type":"video","id_str":"300000000000000"+id,"expanded_url":"https://x.com/fixture/status/"+id+"/video/1","media_url_https":poster(id),"video_info":{"variants":[{"content_type":"application/x-mpegURL","url":"https://video.twimg.com/ext_tw_video/300000000000000"+id+"/pu/pl/fixture.m3u8"},{"content_type":"video/mp4","bitrate":256000,"url":video_url(id,"320x180")},{"content_type":"video/mp4","bitrate":2176000,"url":video_url(id)}]}}]}}}
 if id in ("304","307"):
  result["legacy"]["entities"]=result["legacy"].pop("extended_entities")
 return result
def video_page(page,id):
 page=page.replace("img-src data:","img-src data:;media-src blob: data:").replace('id="card"','id="card" style="height:360px"')
 start=page.index('<a href="https://x.com/fixture/status/'+id+'/photo/1">');end=page.index('</a>',start)+4
 if id in ("301","304","305","306","307","308"):
  player='<div data-testid="videoPlayer"><video id="fixture-player" controls preload="auto" width="160" height="80" poster="'+poster(id)+'"></video></div>'
  if id in ("304","305","306"):player=player.replace(' poster="'+poster(id)+'"','')
  elif id=="308":player=player.replace(poster(id),poster("999"))
  if id=="306":player=player.replace('</video></div>','</video><video controls preload="auto" width="160" height="80"></video></div>')
  script='for(const v of document.querySelectorAll("video")){v.src=URL.createObjectURL(new Blob([Uint8Array.from(atob("'+VIDEO_FIXTURE+'"),c=>c.charCodeAt(0))],{type:"video/webm"}));v.load();}'
 elif id=="302":
  player='<div data-testid="videoPlayer" style="height:60px"><img style="width:100px;height:40px" src="'+poster(id)+'"><button id="fake-play" aria-label="Play video">Play</button></div><button id="load-meta">Receive metadata</button>'
  script='document.getElementById("load-meta").onclick=()=>{const xhr=new XMLHttpRequest();xhr.open("GET","/i/api/graphql/fixture/TweetDetail?post=302");xhr.send();};'
  page=page.replace('fetch("/i/api/graphql/fixture/TweetDetail?post=302").catch(()=>{});','')
 else:
  player='<div data-testid="mediaWarning" style="height:60px">Sensitive content warning</div><div data-testid="videoPlayer" style="height:40px"><img src="'+poster(id)+'"></div>'
  script=''
 page=page[:start]+player+page[end:] if id!="302" else page.replace('<a href="https://x.com/fixture/status/302/photo/1"><img src="https://pbs.twimg.com/media/FixtureNative302.jpg"></a>',player)
 return page+'<script>'+script+'</script>'
def delayed_video_metadata(post):
 target="996" if post=="321" else post;handle="quoted" if post=="321" else "fixture"
 p="https://pbs.twimg.com/media/FixturePreview001.jpg" if post=="321" else poster(target)
 if os.environ.get("EAGLE_TEST_GATED_VIDEO_ONLY") and post=="323":p="https://pbs.twimg.com/media/HiddenFixture?format=jpg&name=orig"
 item={"rest_id":target,"legacy":{"id_str":target,"full_text":"Synthetic exact lazy video","extended_entities":{"media":[{"type":"video","id_str":"300000000000000"+target,"expanded_url":"https://x.com/"+handle+"/status/"+target+"/video/1","media_url_https":p,"video_info":{"variants":[{"content_type":"video/mp4","bitrate":100000,"url":video_url(target,"320x180")},{"content_type":"video/mp4","bitrate":2500000,"url":video_url(target,"1280x720")} ]}}]}}}
 return {"parent":{"rest_id":post,"legacy":{"id_str":post,"full_text":"Quote fixture"},"quoted_status_result":{"result":item}}} if post=="321" else item

def delayed_video_page(page,post):
 page=page.replace("img-src data:","img-src data: 'self' https://pbs.twimg.com").replace('id="card"','id="card" style="height:530px"')
 if post=="321":return page.replace('status/991','status/996').replace('Visible quote</article>','<div data-testid="tweetText">Visible single video quote</div><img style="width:110px;height:80px" src="https://pbs.twimg.com/media/FixturePreview001.jpg"><button aria-label="Play video" onclick="window.played++">Play</button></article>')+'<script>window.played=0</script>'
 gallery='<div data-testid="videoPlayer" style="width:120px;height:80px"><img width="120" height="60" src="'+poster(post)+'"><button aria-label="Play video" onclick="window.played++">Play</button></div>'
 start=page.index('<a href="https://x.com/fixture/status/'+post+'/photo/1">');end=page.index('</a>',start)+4;page=page[:start]+gallery+page[end:]
 page=page.replace('fetch("/i/api/graphql/fixture/TweetDetail?post='+post+'").catch(()=>{});','window.played=0;'+('setTimeout(()=>fetch("/i/api/graphql/fixture/TweetDetail?post='+post+'").catch(()=>{}),2200);' if post in ("322","324","325") else ''))
 return page

def gif_id(post,i):return "FixtureGif"+post+str(i)
def gif_poster(post,i):return "https://pbs.twimg.com/tweet_video_thumb/"+gif_id(post,i)+".jpg"
def gif_video(post,i):return "https://video.twimg.com/tweet_video/"+gif_id(post,i)+".mp4"
def gif_media(post,amount):
 return [{"type":"animated_gif","id_str":post+str(i),"expanded_url":"https://x.com/fixture/status/"+post+"/video/"+str(i),"media_url_https":gif_poster(post,i),"video_info":{"variants":[{"content_type":"video/mp4","url":gif_video(post,i)}]}} for i in range(1,amount+1)]
def stress_count(post):return (22,0) if post=="701" else (35,18) if post=="702" else (12,10)
def stress_image(post,i):return "https://pbs.twimg.com/media/FixtureStress"+post+str(i).zfill(3)+".jpg"
def stress_metadata(post):
 photos,gifs=stress_count(post)
 media=[{"type":"photo","id_str":post+"p"+str(i),"expanded_url":"https://x.com/fixture/status/"+post+"/photo/"+str(i),"media_url_https":stress_image(post,i)} for i in range(1,photos+1)]
 return gif_post_record(post,media+gif_media(post,gifs))
def stress_page(page,post):
 photos,gifs=stress_count(post)
 page=page.replace("img-src data:","img-src data: 'self' https://pbs.twimg.com;media-src blob: data:").replace('id="card"','id="card" style="height:auto"')
 gallery='<div id="stress-gallery" style="display:flex;flex-wrap:wrap;gap:2px">'
 for i in range(1,photos+1):
  gallery+='<a href="https://x.com/fixture/status/'+post+'/photo/'+str(i)+'"><img data-testid="tweetPhoto" style="width:45px;height:40px;object-fit:contain" src="'+stress_image(post,i)+'"></a>'
 for i in range(1,gifs+1):
  inner='<video controls width="60" height="40" poster="'+gif_poster(post,i)+'"></video>' if i<=2 else '<img width="60" height="40" src="'+gif_poster(post,i)+'"><button aria-label="Play video" onclick="window.lazyActivated++">Play</button>'
  gallery+='<a href="https://x.com/fixture/status/'+post+'/video/'+str(i)+'"><div data-testid="videoPlayer" style="width:60px;height:62px">'+inner+'</div></a>'
 gallery+='</div>'
 start=page.index('<a href="https://x.com/fixture/status/'+post+'/photo/1">');end=page.index('</a>',start)+4
 return page[:start]+gallery+page[end:]+'<script>window.lazyActivated=0;for(const v of document.querySelectorAll("video")){v.src=URL.createObjectURL(new Blob([Uint8Array.from(atob("'+VIDEO_FIXTURE+'"),c=>c.charCodeAt(0))],{type:"video/webm"}));v.load();}</script>'
def gif_metadata(post):
 if post=="315":
  return {"parent":gif_post_record("315",[gif_photo("315")]),"quote":gif_post_record("995",gif_media("995",5))}
 media=gif_media(post,2 if post in ("312","319","320") else 3 if post=="314" else 5)
 if post=="314":media.append(gif_photo(post))
 if post=="318":
  conflict=gif_media(post,6)[5];conflict["expanded_url"]="https://x.com/fixture/status/"+post+"/video/4";media.append(conflict)
 record=gif_post_record(post,media)
 if post in ("312","319"):record["legacy"]["entities"]=record["legacy"].pop("extended_entities")
 return record
def gif_photo(post):
 return {"type":"photo","id_str":post+"99","expanded_url":"https://x.com/fixture/status/"+post+"/photo/1","media_url_https":"https://pbs.twimg.com/media/FixtureNative"+post+".jpg"}
def gif_post_record(post,media):
 return {"rest_id":post,"legacy":{"id_str":post,"full_text":"Synthetic multi-GIF fixture","extended_entities":{"media":media}}}
def gif_page(page,post):
 base=page.replace("img-src data:","img-src data:;media-src blob: data:").replace('id="card"','id="card" style="height:680px"')
 target="995" if post=="315" else post
 players=[]
 for i in range(1,4 if post=="314" else 6):
  attrs=' style="display:none"' if post=="313" and i==5 else ""
  if i<=2:
   node='<video controls preload="auto" width="100" height="48" poster="'+gif_poster(target,i)+'"></video>'
  else:
   node='<img width="100" height="48" src="'+gif_poster(target,i)+'"><button aria-label="Play video" onclick="window.lazyActivated++">Play</button>'
  players.append('<div data-testid="videoPlayer"'+attrs+'>'+node+'</div>')
 gallery='<div id="gif-gallery">'+''.join(players)+'</div>'
 if post=="315":base=base.replace('status/991','status/995').replace('Visible quote</article>','<div data-testid="tweetText">Visible quote</div>'+gallery+'</article>')
 elif post=="314":base=base.replace('<div class="tile">Media pixels</div>',gallery)
 else:
  start=base.index('<a href="https://x.com/fixture/status/'+post+'/photo/1">');end=base.index('</a>',start)+4
  base=base[:start]+gallery+base[end:]
 return base+'<script>window.lazyActivated=0;for(const v of document.querySelectorAll("video")){v.src=URL.createObjectURL(new Blob([Uint8Array.from(atob("'+VIDEO_FIXTURE+'"),c=>c.charCodeAt(0))],{type:"video/webm"}));v.load();}</script>'

def gif_shared_page(page,post):
 base=page.replace("img-src data:","img-src data:;media-src blob: data:").replace('id="card"','id="card" style="height:680px"')
 players=[]
 for i in range(1,3):
  players.append('<video controls preload="auto" width="100" height="48" style="flex:none" poster="'+gif_poster(post,i)+'"></video>')
 def link(owner,ordinal,kind="visible"):
  style='display:block;flex:none;width:85px;height:48px;'
  button='display:block;width:80px;height:44px'
  if kind=="hidden":style+='display:none'
  if kind=="zero":button='display:block;width:0;height:0;overflow:hidden;padding:0;border:0'
  return '<a style="'+style+'" href="https://x.com/fixture/status/'+owner+'/video/'+str(ordinal)+'"><div role="button" aria-label="Play video" data-testid="playButton" style="'+button+'" onclick="window.lazyActivated++">Play</div></a>'
 if post=="316":
  players.extend(link(post,i) for i in (3,4,5,3)) # duplicate visible ordinal
 elif post=="317":
  clipped='<div id="zero-clip" style="flex:none;width:0;height:0;overflow:hidden">'+link(post,5)+'</div>'
  players.extend([link(post,3),link(post,0),link("999999",4),link(post,99),link(post,5,"zero"),link(post,5,"hidden"),clipped])
 elif post=="318":
  players.extend([link(post,3),link(post,4),link(post,5)])
 elif post=="319":
  players.extend(link(post,i) for i in (3,4,5))
 elif post=="320":
  players.extend(['<div role="button" data-testid="playButton" aria-label="Play video" style="flex:none;width:80px;height:44px" onclick="window.lazyActivated++">Unknown</div>' for _ in range(3)])
 gallery='<div id="gif-gallery" data-testid="videoPlayer" style="display:flex;overflow-x:auto;width:220px;gap:4px">'+''.join(players)+'</div>'
 start=base.index('<a href="https://x.com/fixture/status/'+post+'/photo/1">');end=base.index('</a>',start)+4
 base=base[:start]+gallery+base[end:]
 return base+'<script>window.lazyActivated=0;for(const v of document.querySelectorAll("video")){v.src=URL.createObjectURL(new Blob([Uint8Array.from(atob("'+VIDEO_FIXTURE+'"),c=>c.charCodeAt(0))],{type:"video/webm"}));v.load();}</script>'

def ui_page(page,id,layout):
 # Recorded live X geometry, synthetic labels/pixels, not an online X claim.
 def action(name,size,wrap=""):
  svg='<svg width="'+str(size)+'" height="'+str(size)+'" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="#536471"/></svg>'
  disk='<span class="fixture-native-disk" style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:'+str(size+16)+'px;height:'+str(size+16)+'px;border-radius:9999px;pointer-events:none"></span>'
  button='<button class="fixture-native-action" type="button" data-engagement-action="'+name+'" aria-label="'+name.title()+'" style="position:relative;display:flex;align-items:center;justify-content:center;padding:0;border:0;background:transparent;width:'+str(size)+'px;height:'+str(size)+'px">'+disk+svg+'</button>'
  return '<div style="'+wrap+'">'+button+'</div>' if wrap else button
 size=18.75 if layout=="timeline" else 22.5
 head=''.join(action(n,size,"flex:1;min-width:24px") for n in ["reply","retweet","like"])
 if layout=="timeline":
  tail='<div style="display:flex;align-items:center;gap:12.75px">'+''.join(action(n,size) for n in ["grok","bookmark","share"])+'</div>'
 else:
  tail=action("bookmark",size,"flex:1;min-width:24px")+action("share",size,"display:grid")
 group='<div id="native-row" role="group" style="display:flex;align-items:center;justify-content:space-between;column-gap:4px;height:48px;width:100%">'+head+tail+'</div>'
 page=page.replace('<div role="group"><button data-engagement-action="reply">Reply</button></div>',group).replace('id="card"','id="card" style="width:min(596px,calc(100vw - 40px));height:270px"')
 # Delayed non-role native tooltip fixture tests sampling rather than defaults.
 script="""<script>
 let t,tip;const native=document.querySelector('[data-engagement-action=bookmark]');
 native.addEventListener('pointerenter',()=>{t=setTimeout(()=>{const r=native.getBoundingClientRect();tip=document.createElement('div');tip.id='fixture-native-tip';tip.textContent='Bookmark';tip.style.cssText='position:fixed;pointer-events:none;z-index:5000;font:400 10.5px/13px Arial,sans-serif;border-radius:99px;padding:3px 8px;background:rgb(49,48,48);color:white;white-space:nowrap;left:'+(r.left+r.width/2)+'px;top:'+(r.top+r.height/2+(r.height+16)/2+5)+'px;transform:translateX(-50%)';document.body.append(tip)},450)});
 native.addEventListener('pointerleave',()=>{clearTimeout(t);tip?.remove()});
 </script>"""
 return page+'<style>.fixture-native-action:hover .fixture-native-disk{background:rgba(29,155,240,.1)}.fixture-native-action svg{position:relative}</style>'+script
def preview_page(page,id):
 page=page.replace("img-src data:","img-src data: 'self' https://pbs.twimg.com").replace('id="card"','id="card" style="height:440px"')
 page=page.replace('<a href="https://x.com/fixture/status/'+id+'/photo/1"><img src="https://pbs.twimg.com/media/FixtureNative'+id+'.jpg"></a>','<div id="fixture-album" style="display:flex;gap:5px;flex-wrap:wrap"></div>')
 script="""<script>let album=document.querySelector('#fixture-album');for(let i=1;i<=COUNT;i++){let link=document.createElement('a');link.href='https://x.com/fixture/status/POSTID/photo/'+i;let image=document.createElement('img');image.dataset.testid='tweetPhoto';image.style.cssText='width:65px;height:60px;object-fit:contain';image.src='https://pbs.twimg.com/media/FixturePreview00'+i+'.jpg';link.append(image);album.append(link)}</script>"""
 if id=="506":script=script.replace("width:65px;height:60px;object-fit:contain","width:82px;height:60px;object-fit:cover;object-position:50% 0%").replace("link.append(image)","if(i===2)image.style.objectPosition='100% 50%';link.append(image)")
 return page+script.replace("POSTID",id).replace("COUNT",str(7 if id=="501" else 5 if id=="506" else 3 if id=="604" else 4 if id=="706" else 2 if id in ("503","551") else 1))
def hover_page(page):
 page=preview_page(page,"551").replace('height:440px','height:530px')
 page=page.replace('Visible quote</article>','<div id="quote-text">Visible quote</div><a href="https://x.com/quoted/status/991/photo/1"><img id="quote-image" src="https://pbs.twimg.com/media/FixturePreview003.jpg" style="display:block;width:100px;height:70px"></a></article>')
 page=page.replace('<div id="fixture-album" style="display:flex;gap:5px;flex-wrap:wrap"></div>','<div id="fixture-album" style="display:flex;gap:5px;flex-wrap:wrap;position:relative"><button id="fixture-edit" aria-label="Edit image" style="position:absolute;right:0;bottom:0">Edit image</button></div>')
 return page+'<style>#fixture-edit{visibility:hidden}#fixture-album:hover #fixture-edit{visibility:visible}</style>'
class Handler(http.server.BaseHTTPRequestHandler):
 def log_message(self,*args):pass
 def respond(self,content,typ):
  self.send_response(200);self.send_header("Content-Type",typ);self.send_header("Content-Length",str(len(content)));self.end_headers();self.wfile.write(content)
 def obj(self,data):
  raw=json.dumps({"status":"success","data":data}).encode()
  if os.environ.get("EAGLE_TEST_V2_BENCH") and self.path.startswith(("/api/item/list","/api/v2/item/get")):
   v2_read_metrics.append((urllib.parse.urlparse(self.path).path,len(raw)))
  self.respond(raw,"application/json")
 def large_png(self,i):
  if os.environ.get("EAGLE_TEST_LARGE_REDIRECT"):
   self.send_response(302);self.send_header("Location","/forbidden-fixture");self.send_header("Content-Length","0");self.end_headers();return
  # Real PNG pixels with a large, ignorable ancillary chunk. Stream fixture
  # bytes in 1 MiB blocks; never allocate a giant server-side copy.
  from PIL import Image
  import zlib
  size=int(os.environ.get("EAGLE_TEST_LARGE_BYTES","37748736"))
  if i==2 and not os.environ.get("EAGLE_TEST_LARGE_BOTH"):size=0
  im=Image.new("RGB",(128,64),(30,130,200) if i==1 else (220,100,25));buf=io.BytesIO();im.save(buf,format="PNG");png=buf.getvalue()
  if size==0:return self.respond(png,"image/png")
  kind=b"rSLN";head=png[:-12]+struct.pack(">I",size)+kind;tail=png[-12:]
  self.send_response(200);self.send_header("Content-Type","image/png");self.send_header("Content-Length",str(len(png)+size+12));self.end_headers()
  block=b"\x00"*(1024*1024);crc=zlib.crc32(kind);remaining=size;sent_bytes=0
  try:
   self.wfile.write(head)
   while remaining:
    data=block[:min(remaining,len(block))];self.wfile.write(data);crc=zlib.crc32(data,crc);remaining-=len(data);sent_bytes+=len(data)
   self.wfile.write(struct.pack(">I",crc&0xffffffff)+tail)
   timings.append(("large-complete",str(i),sent_bytes))
  except OSError:
   timings.append(("large-cancel",str(i),sent_bytes))
 def do_GET(self):
  p=urllib.parse.urlparse(self.path);hits.append(("GET",p.path+"?"+p.query if p.path=="/fixtureTrace" else p.path))
  if p.path=="/fixture-decoded":
   i=int(urllib.parse.parse_qs(p.query)["i"][0]);timings.append(("decode_get_start",str(i),time.monotonic()))
   try:return self.respond(decoded_fixtures[i],"image/jpeg")
   finally:timings.append(("decode_get_end",str(i),time.monotonic()))
  if p.path=="/fixture-large-png":return self.large_png(int(urllib.parse.parse_qs(p.query)["i"][0]))
  if p.path=="/fixture-stress-png":
   # One tiny deterministic image for every distinct gallery identity.
   from PIL import Image
   buf=io.BytesIO();Image.new("RGB",(64,48),(20,130,220)).save(buf,format="PNG");return self.respond(buf.getvalue(),"image/png")
  if p.path=="/fixture-png":
   from PIL import Image,ImageDraw
   i=int(urllib.parse.parse_qs(p.query)["i"][0]);w,h=[(200,800),(800,200),(480,480),(400,300),(240,540),(840,240),(500,500)][i-1]
   im=Image.new("RGB",(w,h),(100,80,120));d=ImageDraw.Draw(im);edge=max(8,round(min(w,h)*.2))
   d.rectangle((0,0,w-1,edge-1),fill=(255,0,0));d.rectangle((0,h-edge,w-1,h-1),fill=(255,255,0))
   d.rectangle((0,edge,edge-1,h-edge-1),fill=(0,255,0));d.rectangle((w-edge,edge,w-1,h-edge-1),fill=(0,0,255))
   buf=io.BytesIO();im.save(buf,format="PNG");return self.respond(buf.getvalue(),"image/png")
  if p.path=="/fixture":return self.respond(timeline_html().encode(),"text/html; charset=utf-8")
  if p.path in ("/api/v2/library/info","/api/library/info"):return self.obj({"path":library_path})
  if p.path=="/api/v2/item/get" and (os.environ.get("EAGLE_TEST_V2_BENCH") or os.environ.get("EAGLE_TEST_SNAPSHOT_STATUS_ONLY") or os.environ.get("EAGLE_TEST_SPA_ONLY")):
   q=urllib.parse.parse_qs(p.query);limit=int(q.get("limit",["20"])[0]);exact=q.get("url",[None])[0];id=q.get("id",[None])[0]
   if os.environ.get("EAGLE_TEST_SPA_ONLY") and exact and any(exact.endswith('/'+x) for x in ('915','916')):time.sleep(.7)
   found=[dict(r,isDeleted=bool(r.get("isDeleted",False))) for r in rows if (r["url"]==exact if exact else r["id"]==id)]
   return self.obj({"data":found[:limit],"total":len(found),"offset":0,"limit":limit})
  if p.path=="/api/item/list":
   if baseline_refuse.is_set():return self.send_error(503)
   if oversize_api_gate.is_set():
    prefix=b'{"status":"success","data":[';suffix=b']}';block=b" "*(1024*1024)
    self.send_response(200);self.send_header("Content-Type","application/json");self.send_header("Content-Length",str(len(prefix)+33*len(block)+len(suffix)));self.end_headers()
    try:
     self.wfile.write(prefix)
     for _ in range(33):self.wfile.write(block)
     self.wfile.write(suffix)
    except OSError:pass
    return
   if os.environ.get("EAGLE_TEST_STRESS_ONLY") or os.environ.get("EAGLE_TEST_V2_BENCH"):
    q=urllib.parse.parse_qs(p.query);limit=int(q.get("limit",["100"])[0]);offset=int(q.get("offset",["0"])[0]);return self.obj(rows[offset*limit:(offset+1)*limit])
   return self.obj(rows)
  if p.path=="/api/folder/list":
   with tree_lock:tree=json.loads(json.dumps(folders))
   return self.obj(tree)
  if p.path=="/api/tag/list":return self.obj(["LOCAL_TAG_ONLY_GECKO"] if os.environ.get("EAGLE_TEST_PRIVATE_ONLY") else [])
  if p.path=="/api/item/info":
   id=urllib.parse.parse_qs(p.query).get("id",[""])[0];record=next((r for r in rows if r["id"]==id),None)
   if record is None and os.environ.get("EAGLE_TEST_SNAPSHOT_STATUS_ONLY"):return self.send_error(500)
   return self.obj(record)
  id=urllib.parse.parse_qs(p.query).get("post",["101"])[0]
  if p.path=="/i/api/graphql/fixture/TweetDetail" and id in ("701","702","703"):return self.obj(stress_metadata(id))
  if p.path=="/i/api/graphql/fixture/TweetDetail" and id in ("321","322","323","324","325"):return self.obj(delayed_video_metadata(id))
  if p.path=="/i/api/graphql/fixture/TweetDetail" and id in ("311","312","313","314","315","316","317","318","319","320"):return self.obj(gif_metadata(id))
  if p.path=="/i/api/graphql/fixture/TweetDetail" and id in ("301","302","303","304","305","306","307","308"):return self.obj(video_graphql(id))
  if p.path=="/i/api/graphql/fixture/TweetDetail":return self.obj({"rest_id":id,"legacy":{"id_str":id,"full_text":"Fixture GraphQL observed","extended_entities":{"media":[{"type":"photo","id_str":"123"+id,"expanded_url":"https://x.com/fixture/status/"+id+"/photo/1","media_url_https":"https://pbs.twimg.com/media/FixtureNative"+id+".jpg"}]}}})
  page=HTML.replace("status/101","status/"+id).replace("FixtureNative001","FixtureNative"+id).replace('fetch("/i/api/graphql/fixture/TweetDetail")','fetch("/i/api/graphql/fixture/TweetDetail?post='+id+'")')
  if id in ("301","302","303","304","305","306","307","308"):page=video_page(page,id)
  if id in ("321","322","323","324","325"):page=delayed_video_page(page,id)
  if id in ("311","312","313","314","315"):page=gif_page(page,id)
  if id in ("316","317","318","319","320"):page=gif_shared_page(page,id)
  layout=urllib.parse.parse_qs(p.query).get("layout",[""])[0]
  if layout in ("timeline","detail"):page=ui_page(page,id,layout)
  if id in ("501","502","503","504","506","601","602","603","604","706"):page=preview_page(page,id)
  if id=="551":page=hover_page(page)
  if id in ("701","702","703"):page=stress_page(page,id)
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
  clock=time.monotonic();site=body["website"];is_timing=any("/status/"+i+"/photo/" in site for i in ("601","602","603","604"))
  is_stress=any("/status/"+id+"/" in site for id in ("701","702","703"))
  if is_stress:
   timings.append(("stress_submit",site,clock));time.sleep(.04)
   if "/status/703/" in site and len([x for x in timings if x[0]=="stress_submit" and "/status/703/" in x[1]])==5:
    self.send_response(429);self.send_header("Retry-After","3");self.send_header("Content-Length","0");self.end_headers();return
  if is_timing:
   timings.append(("submit",site,clock));time.sleep(.20) # controlled client acceptance latency
  if "/status/502/photo/" in body["website"] or "/status/503/photo/2" in body["website"] or body["website"].endswith("/status/652"):
   time.sleep(.6);return self.respond(json.dumps({"status":"error","message":"fixture rejected media"}).encode(),"application/json")
  record={"id":"fixture-"+str(len(sent)),"name":body["name"],"ext":"png" if body["url"].startswith("data:") else "mp4" if ".mp4" in body["url"] else "jpg","url":body["website"],"isDeleted":False,"annotation":body.get("annotation",""),"tags":body.get("tags",[]),"folders":[body["folderId"]] if body.get("folderId") else []}
  if os.environ.get("EAGLE_TEST_COLLAGE_TERMINAL_ONLY") and body["url"].startswith("data:") and site.endswith("/status/506"):
   return self.respond(json.dumps({"status":"error","message":"fixture rejected collage"}).encode(),"application/json")
  if os.environ.get("EAGLE_TEST_MIXED_TERMINAL_ONLY"):held.append(record)
  elif os.environ.get("EAGLE_TEST_COLLAGE_TERMINAL_ONLY") and body["url"].startswith("data:") and site.endswith("/status/503"):held.append(record)
  elif "/status/501/photo/" in body["website"] or "/status/506/photo/" in body["website"] or body["website"].endswith("/status/651"):held.append(record)
  elif is_timing:
   def remote_and_index():
    timings.append(("mock_original_ready",site,time.monotonic()))
    def index():
     rows.insert(0,record);timings.append(("record",site,time.monotonic()))
    threading.Timer(.25,index).start()
   timings.append(("accepted",site,time.monotonic()))
   threading.Timer(.55,remote_and_index).start()
  elif is_stress:
   def stress_record():
    rows.insert(0,record);timings.append(("stress_record",site,time.monotonic()))
   timings.append(("stress_accept",site,time.monotonic()));threading.Timer(.12,stress_record).start()
  else:rows.insert(0,record)
  # Controlled first snapshot POST: keep the background reservation active
  # while real duplicate camera/menu gestures occur, then leave indexing
  # separately held to exercise both the busy and accepted-pending phases.
  if site.endswith("/status/651") and not os.environ.get("EAGLE_TEST_COLLAGE_TERMINAL_ONLY"):snapshot_submit_gate.wait(15)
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
if os.environ.get("EAGLE_TEST_ZOOM_ONLY"):
 prefs["layout.css.devPixelsPerPx"]=os.environ.get("EAGLE_TEST_DEVICE_SCALE","1.25")
(profile/"user.js").write_text("\n".join("user_pref("+json.dumps(k)+","+json.dumps(v)+");" for k,v in prefs.items()),encoding="utf8")
variant=os.environ.get("EAGLE_COMPARE_VARIANT","")
previous=os.environ.get("EAGLE_COMPARE_403_DIR")
source_dir=pathlib.Path(os.environ["EAGLE_TEST_TIMING_DIR"]) if os.environ.get("EAGLE_TEST_TIMING_DIR") else pathlib.Path(previous) if variant in ("legacy","403") and previous else ROOT/"native-extension"/"dist"
addon=tmp/"addon";shutil.copytree(source_dir,addon)
if variant=="legacy":
 # Compare *the exact stable preview CSS, show/status/anchor functions* in
 # the isolated native adapter. No prior production script or profile touched.
 old_css=subprocess.check_output(["git","show","d35443e74bc4e353710232210f52f4526962e317:native-extension/native-presentation.css"],cwd=ROOT).decode("utf8").replace("\r\n","\n")
 stable=(ROOT/"save-twitter-media-to-eagle.user.js").read_text(encoding="utf8")
 prior=(addon/"collector.js").read_text(encoding="utf8")
 assert old_css in prior
 prior=prior.replace(old_css,"",1)
 a=prior.index("  function placeSavePreview(");b=prior.index("  function nativeApplyCameraSetting(",a)
 x=stable.index("  function placeSavePreview(");y=stable.index("  function makeBarButton(",x)
 prior=prior[:a]+stable[x:y]+prior[b:]
 (addon/"collector.js").write_text(prior,encoding="utf8")
manifest=json.loads((addon/"manifest.json").read_text(encoding="utf8"))
required_personal="<all_urls>" in manifest.get("host_permissions",[])
manifest["host_permissions"]=["http://127.0.0.1/*","https://pbs.twimg.com/*"]+(["<all_urls>"] if required_personal else [])
if os.environ.get("EAGLE_TEST_PROFILE_ONLY") or os.environ.get("EAGLE_TEST_OCCLUSION_PRECISION_ONLY") or os.environ.get("EAGLE_TEST_SNAPSHOT_STATUS_ONLY") or os.environ.get("EAGLE_TEST_SPA_ONLY") or os.environ.get("EAGLE_TEST_MICRO_ONLY") or os.environ.get("EAGLE_TEST_COLLAGE_TERMINAL_ONLY") or os.environ.get("EAGLE_TEST_MIXED_TERMINAL_ONLY"):manifest["host_permissions"].append("<all_urls>");manifest.pop("optional_host_permissions",None)
# Only the disposable test manifest: redirect four synthetic img requests to
# local PNGs, retaining the actual DOM's requested CDN URL. Production does
# not have webRequest or blocking permissions; proxy denies all other hosts.
manifest["permissions"]+=["webRequest","webRequestBlocking"]
for content in manifest["content_scripts"]:content["matches"]=["http://127.0.0.1/*"]
for resource in manifest.get("web_accessible_resources",[]):resource["matches"]=["http://127.0.0.1/*"]
(addon/"manifest.json").write_text(json.dumps(manifest),encoding="utf8")
policy=(addon/"policy.js").read_text(encoding="utf8").replace('const FIXTURE_ORIGIN = "";',f'const FIXTURE_ORIGIN = "{origin}";').replace('const API_ORIGIN = "http://localhost:41595";',f'const API_ORIGIN = "{origin}";')
(addon/"policy.js").write_text(policy,encoding="utf8")
collector=(addon/"collector.js").read_text(encoding="utf8").replace('const EAGLE_API = "http://localhost:41595";',f'const EAGLE_API = "{origin}";')
if os.environ.get("EAGLE_TEST_PROFILE_ONLY"):collector=instrument_collector(collector)
if os.environ.get("EAGLE_TEST_CAMERA_PERMISSION_ONLY"):
 collector=collector.replace('catch{if(ended)return;enabled=null;', 'catch(error){document.body.dataset.permissionRefreshError=String(error?.message);if(ended)return;enabled=null;',1).replace('if(!event.isTrusted||busy||enabled===null)return;','document.body.dataset.permissionClick=JSON.stringify({trusted:event.isTrusted,busy,enabled,active:navigator.userActivation?.isActive});if(!event.isTrusted||busy||enabled===null)return;',1).replace('message=result?"":"未改变浏览器授权。";','document.body.dataset.permissionResult=String(result);message=result?"":"未改变浏览器授权。";',1).replace('}catch{message="浏览器未完成授权；','}catch(error){document.body.dataset.permissionError=String(error?.message);message="浏览器未完成授权；',1)
(addon/"collector.js").write_text(collector,encoding="utf8")
assert "http://localhost:41595" not in collector
# Only the fixture install receives these real extension storage settings.
bg=addon/"background.js"
if os.environ.get("EAGLE_TEST_SPA_ONLY"):
 code=bg.read_text(encoding="utf8");anchor='  if(message.kind==="native-inline-request"&&';idx=code.index(anchor);code=code[:idx]+'  if(message.kind==="native-inline-request")browser.tabs.get(sender.tab.id).then(t=>fetch("'+origin+'/fixtureTrace?spa="+encodeURIComponent(JSON.stringify({sender:sender.url,tab:sender.tab.url,live:t.url,page:message.page,doc:sender.documentId}))).catch(()=>{}));\n'+code[idx:];bg.write_text(code,encoding="utf8")
if os.environ.get("EAGLE_TEST_SETTINGS_PANEL_ONLY"):
 f=addon/"settings-popup.js";code=f.read_text(encoding="utf8");code+='\nsetInterval(async()=>{try{const out={};for(const [k,sel] of Object.entries({section:"[data-section=capture] summary",ad:"label:has([data-eagle-setting=hidePromoted])",permission:"[data-eagle-capture-permission]",done:".eagle-panel-foot .eagle-btn.primary"})){const n=document.querySelector(sel);if(n){const r=n.getBoundingClientRect();out[k]={x:r.x,y:r.y,w:r.width,h:r.height,checked:n.querySelector("input")?.checked??n.checked,aria:n.getAttribute("aria-checked"),disabled:n.disabled}}}out.permissionAPI=typeof browser.permissions;out.saved=(await browser.storage.local.get("hidePromoted")).hidePromoted;fetch("'+origin+'/fixtureTrace?settings="+encodeURIComponent(JSON.stringify(out))).catch(()=>{});}catch{}},200);\n';f.write_text(code,encoding="utf8")
if os.environ.get("EAGLE_TEST_EMBEDDED_ONLY"):
 source=bg.read_text(encoding="utf8");a='try{await browser.action.openPopup({windowId:record.source.sender.tab.windowId});}catch{/* User can open the actual action popup manually. Never commit automatically. */}'
 b='try{await browser.action.openPopup({windowId:record.source.sender.tab.windowId});fetch("'+origin+'/fixtureTrace?popup=opened").catch(()=>{});}catch(error){fetch("'+origin+'/fixtureTrace?popup="+encodeURIComponent(String(error.message))).catch(()=>{});}'
 assert a in source;source=source.replace(a,b,1)
 a='  function nativePrivateConfirmAttach(port){';source=source.replace(a,a+'fetch("'+origin+'/fixtureTrace?confirm="+encodeURIComponent(JSON.stringify({url:port.sender?.url,tab:!!port.sender?.tab}))).catch(()=>{});',1);bg.write_text(source,encoding="utf8")
 popup=addon/"native-private-confirm.js";source=popup.read_text(encoding="utf8");anchor='    approve.disabled=false;';assert anchor in source;source=source.replace(anchor,anchor+'setTimeout(()=>{let r=approve.getBoundingClientRect();fetch("'+origin+'/fixtureTrace?approve="+encodeURIComponent(JSON.stringify({x:r.x,y:r.y,w:r.width,h:r.height,viewport:innerHeight,heading:document.getElementById("heading").textContent}))).catch(()=>{});},100);',1);popup.write_text(source,encoding="utf8")
if not (os.environ.get("EAGLE_TEST_EMBEDDED_ONLY") or os.environ.get("EAGLE_TEST_PRIVATE_ONLY") or os.environ.get("EAGLE_TEST_DEFAULTS_ONLY") or os.environ.get("EAGLE_TEST_TIMING_ONLY") or os.environ.get("EAGLE_TEST_GIF_ONLY") or os.environ.get("EAGLE_TEST_RECEIPT_WAKE_ONLY") or os.environ.get("EAGLE_TEST_LARGE_BLOB_ONLY") or os.environ.get("EAGLE_TEST_STRESS_ONLY") or os.environ.get("EAGLE_TEST_DECODE_STRESS_ONLY")):bg.write_text(bg.read_text(encoding="utf8")+'\n browser.runtime.onInstalled.addListener(()=>browser.storage.local.set({authorFolderEnabled:true,authorGroupEnabled:true,authorQuarterEnabled:true,authorRootId:"root",askCategory:false,rememberFolder:true,notificationMode:"both",showSavePostIcon:false}));\n',encoding="utf8")
bg.write_text(bg.read_text(encoding="utf8")+'\n browser.webRequest.onBeforeRequest.addListener(d=>{const m=d.url.match(/FixturePreview00([1-7])\\.jpg$/);if(m)return {redirectUrl:"'+origin+'/fixture-png?i="+m[1]};return {};},{urls:["https://pbs.twimg.com/media/FixturePreview00*.jpg"],types:["image"]},["blocking"]);\n',encoding="utf8")
if os.environ.get("EAGLE_TEST_GATED_VIDEO_ONLY"):
 bg.write_text(bg.read_text(encoding="utf8")+'\n browser.webRequest.onBeforeRequest.addListener(()=>({redirectUrl:"'+origin+'/fixtureTrace?hiddenPoster=1"}),{urls:["https://pbs.twimg.com/media/HiddenFixture*"],types:["image"]},["blocking"]);\n',encoding="utf8")
if os.environ.get("EAGLE_TEST_VIDEO_RESOLUTION_ONLY"):
 bg.write_text(bg.read_text(encoding="utf8")+'\n browser.webRequest.onBeforeRequest.addListener(()=>({redirectUrl:"'+origin+'/fixture-png?i=1"}),{urls:["https://pbs.twimg.com/ext_tw_video_thumb/300000000000000*/pu/img/*"],types:["image"]},["blocking"]);\n',encoding="utf8")
if os.environ.get("EAGLE_TEST_STRESS_ONLY"):
 # Test-only instrumentation, neither production code nor page bridge. Count
 # actual hidden preview model work and extension storage serialization/ack.
 c=addon/"collector.js";code=c.read_text(encoding="utf8")
 old="  function previewModelForTarget(article, target) {"
 assert code.count(old)==1
 code=code.replace(old,old+'\n    document.documentElement.dataset.fixturePreviewModels=String(Number(document.documentElement.dataset.fixturePreviewModels||0)+1);')
 c.write_text(code,encoding="utf8")
 a=addon/"adapter.js";code=a.read_text(encoding="utf8")
 old="browser.storage.local.set({[key]:value}).catch"
 new='(key==="assetReceipts"?(document.documentElement.dataset.fixtureReceiptWrites=String(Number(document.documentElement.dataset.fixtureReceiptWrites||0)+1),document.documentElement.dataset.fixtureReceiptRows=String(value.length),browser.storage.local.set({[key]:value}).then(()=>{document.documentElement.dataset.fixtureReceiptAcks=String(Number(document.documentElement.dataset.fixtureReceiptAcks||0)+1)})):browser.storage.local.set({[key]:value})).catch'
 assert code.count(old)==1
 a.write_text(code.replace(old,new),encoding="utf8")
 bg.write_text(bg.read_text(encoding="utf8")+'\n browser.webRequest.onBeforeRequest.addListener(()=>({redirectUrl:"'+origin+'/fixture-stress-png"}),{urls:["https://pbs.twimg.com/media/FixtureStress*.jpg","https://pbs.twimg.com/tweet_video_thumb/FixtureGif70*.jpg"],types:["image"]},["blocking"]);\n',encoding="utf8")
if os.environ.get("EAGLE_TEST_LARGE_BLOB_ONLY") or os.environ.get("EAGLE_TEST_MEDIA_PERMISSION") or os.environ.get("EAGLE_TEST_DECODE_STRESS_ONLY") or os.environ.get("EAGLE_TEST_COLLAGE_TERMINAL_ONLY") or os.environ.get("EAGLE_TEST_MIXED_TERMINAL_ONLY"):
 # Only temporary test addon: policy still validates the original CDN URL;
 # redirect the privileged original read to the synthetic loopback fixture
 # after validation. No actual CDN, Eagle or extra production permission.
 source=bg.read_text(encoding="utf8")
 route='/fixture-large-png' if os.environ.get("EAGLE_TEST_LARGE_BLOB_ONLY") else '/fixture-decoded' if os.environ.get("EAGLE_TEST_DECODE_STRESS_ONLY") else '/fixture-png'
 old='const res=await fetch(req.url,{'
 new='const fixture=req.binary&&req.url.match(/FixturePreview00([1-7])\\.jpg(?:\\?|$)/);const res=await fetch(fixture?"'+origin+route+'?i="+fixture[1]:req.url,{'
 assert source.count(old)==1
 source=source.replace(old,new)
 if 'res.url!==req.url' in source:
  # The temporary route is still required to end at exactly its expected URL.
  source=source.replace('res.url!==req.url','res.url!==(fixture?"'+origin+route+'?i="+fixture[1]:req.url)')
 bg.write_text(source,encoding="utf8")
if os.environ.get("EAGLE_TEST_DECODE_STRESS_ONLY"):
 c=addon/"collector.js";code=c.read_text(encoding="utf8")
 old="  async function decodeImageBlob(blob) {"
 assert code.count(old)==1
 code=code.replace(old,old+'\n    const fixtureDecodeStart=performance.now();')
 old='      return {\n        source: bitmap,' # fixture-only profiling
 assert code.count(old)==1
 code=code.replace(old,'      const fixtureData=document.documentElement.dataset;\n      fixtureData.fixtureDecodeCount=String(Number(fixtureData.fixtureDecodeCount||0)+1);\n      fixtureData.fixtureDecodeMS=String(Number(fixtureData.fixtureDecodeMS||0)+performance.now()-fixtureDecodeStart);\n'+old)
 c.write_text(code,encoding="utf8")
if os.environ.get("EAGLE_TEST_API_CAP_ONLY"):
 code=bg.read_text(encoding="utf8");old='if(length>EaglePolicy.RESPONSE_LIMIT)throw sizeError("response-size");'
 assert code.count(old)==1
 bg.write_text(code.replace(old,'if(length>EaglePolicy.RESPONSE_LIMIT){fetch("'+origin+'/fixtureTrace?cap=response-size").catch(()=>{});throw sizeError("response-size");}'),encoding="utf8")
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
  pt=m.js("let e=document.querySelector(arguments[0]),r=e.getBoundingClientRect();if(r.top<0||r.bottom>innerHeight||r.left<0||r.right>innerWidth){e.scrollIntoView({block:'center',inline:'nearest'});r=e.getBoundingClientRect()}return [r.x+r.width/2,r.y+r.height/2]",[selector])
  m.click(*pt,button=button)
 def status_contains(text):
  return m.js("return document.querySelector('.eagle-native-toast')?.textContent||''").find(text)>=0
 direct="#card .eagle-bar-btn:not(.eagle-gear):not(.eagle-native-snapshot)"
 if os.environ.get("EAGLE_TEST_MIXED_TERMINAL_ONLY"):
  m.call('WebDriver:Navigate',{'url':origin+'/?post=503'});poll(lambda:m.js("return document.querySelector('#fixture-album img')?.naturalWidth>0&&!!document.querySelector('#card .eagle-native-snapshot')"),10)
  m.js("window.termTrace=[];let seen=new WeakSet();new MutationObserver(()=>{for(const n of document.querySelectorAll('.eagle-terminal-receipt.show'))if(!seen.has(n)){seen.add(n);window.termTrace.push({kind:n.dataset.receiptKind,state:n.dataset.previewState,count:n.querySelectorAll('.eagle-sp-thumb').length,pixels:!!n.querySelector('.eagle-sp-thumb :is(canvas,img,.eagle-native-snapshot-pixels)')});}}).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['class','data-preview-state']});")
  old=len(sent);pointer(direct);poll(lambda:len(sent)>=old+2,14);assert any('/photo/1' in p['website'] for p in sent[old:]);
  point=m.js("let r=document.querySelector('#fixture-album img').getBoundingClientRect();return [(r.left+r.right)/2,(r.top+r.bottom)/2]");m.call('WebDriver:PerformActions',{'actions':[{'type':'pointer','id':'mouse','parameters':{'pointerType':'mouse'},'actions':[{'type':'pointerMove','duration':0,'origin':'viewport','x':int(point[0]),'y':int(point[1])}]}]});poll(lambda:m.js("return !!document.querySelector('.eagle-collage-fab.show')"),8);pointer('.eagle-collage-fab');poll(lambda:m.js("return !!document.querySelector('.eagle-collage-stage canvas')"),8);pointer('.eagle-panel-mask button.eagle-btn.primary');poll(lambda:len(sent)==old+3,15)
  pointer('#card .eagle-native-snapshot');poll(lambda:len(sent)==old+4,18);poll(lambda:len(held)==3,5)
  snap=next(r for r in held if r['ext']=='png' and 'Native post screenshot' in r.get('annotation',''));collage=next(r for r in held if r['ext']=='png' and r is not snap);media=next(r for r in held if '/photo/' in r['url']);
  rows.insert(0,snap);poll(lambda:m.js("return window.termTrace.some(x=>x.kind==='snapshot'&&x.state==='confirmed')"),15);rows.insert(0,media);poll(lambda:m.js("return window.termTrace.some(x=>x.kind==='media'&&x.state==='failed')"),15);rows.insert(0,collage);poll(lambda:m.js("return window.termTrace.some(x=>x.kind==='collage'&&x.state==='confirmed')"),15)
  trace=m.js("return window.termTrace");assert [x['kind'] for x in trace]==['snapshot','media','collage'] and all(x['pixels'] and x['count']>=1 for x in trace),trace;print('PASS Zen concurrent actual A partial media, B collage, C snapshot out-of-order true terminal and thumb each',trace,flush=True);raise SystemExit(0)
 if os.environ.get("EAGLE_TEST_SETTINGS_PANEL_ONLY"):
  start=m.js("return location.href");handles=m.call('WebDriver:GetWindowHandles',{});m.context('chrome');m.js("document.getElementById('feature-callout')?.hidePopup()");m.context('content')
  def latest():
   return next((json.loads(urllib.parse.parse_qs(urllib.parse.urlparse(h[1]).query)['settings'][0]) for h in reversed(hits) if 'fixtureTrace?settings=' in h[1]),None)
  def open_panel():
   m.context('content');pointer('#card .eagle-gear');m.context('chrome');info=poll(lambda:m.js("let e=[...document.querySelectorAll('browser')].find(e=>(e.currentURI?.spec||e.getAttribute('src')||'').split('#')[0].endsWith('/settings-popup.html'));if(e){let r=e.getBoundingClientRect();return {rect:r.toJSON(),url:e.currentURI?.spec||e.getAttribute('src')}}return null"),10);poll(lambda:latest() and latest().get('section'),8);return info
  def panel_click(info,key):
   data=poll(lambda:(latest() or {}).get(key) if (latest() or {}).get(key,{}).get('h',0)>0 else None,8)
   if key!='done':
    for _ in range(8):
     if data['y']>55 and data['y']+data['h']<470:break
     m.call('WebDriver:PerformActions',{'actions':[{'type':'wheel','id':'wheel','actions':[{'type':'scroll','x':int(info['rect']['x']+250),'y':int(info['rect']['y']+380),'deltaX':0,'deltaY':(-60 if data['y']<55 else 60),'duration':150,'origin':'viewport'}]}]});time.sleep(.4);data=latest().get(key,data)
    assert data['y']>55 and data['y']+data['h']<470,(key,data)
   x=info['rect']['x']+data['x']+data['w']/2;y=info['rect']['y']+data['y']+data['h']/2
   try:m.click(x,y)
   except RuntimeError:m.js("window.windowUtils.sendMouseEvent('mousedown',arguments[0],arguments[1],0,1,0);window.windowUtils.sendMouseEvent('mouseup',arguments[0],arguments[1],0,1,0);",[x,y])
  info=open_panel();assert latest()['permissionAPI']=='object';panel_click(info,'section');poll(lambda:latest()['ad']['h']>0,5);print('ZEN popup geometry',info,latest(),flush=True);old=latest()['ad']['checked'];panel_click(info,'ad');poll(lambda:latest().get('saved')== (not old),5);print('PASS Zen actual browser-owned settings auto-save before Done',latest(),flush=True)
  panel_click(info,'permission');prompt=poll(lambda:m.js("let bs=[gBrowser.selectedBrowser,...document.querySelectorAll('browser')],n=bs.map(b=>PopupNotifications.getNotification('addon-webext-permissions',b)).find(Boolean);return n?{message:n.message,id:n.id}:null"),10);print('ZEN actual native direct settings permission browser prompt',prompt,flush=True);m.js("let bs=[gBrowser.selectedBrowser,...document.querySelectorAll('browser')],n=bs.map(b=>PopupNotifications.getNotification('addon-webext-permissions',b)).find(Boolean);n.mainAction.callback();PopupNotifications.remove(n)");time.sleep(.35)
  # Native permission may close the action popup. A fresh gear shows actual state.
  m.context('content');m.context('chrome');m.js("for(const p of document.querySelectorAll('panel'))if(p.state==='open'&&[...p.querySelectorAll('browser')].some(e=>(e.currentURI?.spec||'').includes('/settings-popup.html')))p.hidePopup()");m.context('content');time.sleep(.3);info=open_panel();panel_click(info,'section');poll(lambda:latest()['permission'].get('aria')=='true',8);panel_click(info,'permission');poll(lambda:latest()['permission'].get('aria')=='false',8);panel_click(info,'done');m.context('content');assert m.js("return location.href")==start and m.call('WebDriver:GetWindowHandles',{})==handles and not m.js("return !!document.querySelector('.eagle-private-host')");print('PASS Zen native grant/revoke in single browser-owned settings surface, original X tab unchanged',flush=True);raise SystemExit(0)
 if os.environ.get("EAGLE_TEST_GATED_VIDEO_ONLY"):
  m.call('WebDriver:Navigate',{'url':origin+'/?post=323'});poll(lambda:m.js("return !!document.querySelector('#card .eagle-native-snapshot')"),8);m.js("const p=document.querySelector('[data-testid=videoPlayer]');p.replaceChildren();let w=document.createElement('div');w.dataset.testid='mediaWarning';w.textContent='Sensitive content: reveal in X';w.style.cssText='width:120px;height:60px;background:#eee';p.replaceWith(w);window.played=0;fetch('/i/api/graphql/fixture/TweetDetail?post=323').catch(()=>{});");time.sleep(1);old=len(sent);pointer(direct);poll(lambda:m.js("return document.querySelector('.eagle-save-preview.show')?.dataset.previewState==='failed'"),10);assert len(sent)==old and m.js('return window.played===0&&!document.querySelector(".eagle-sp-thumb img,.eagle-sp-thumb canvas")') and not any('hiddenPoster=1' in h[1] for h in hits);print('PASS Zen actual gated authoritative singleton no concealed poster request, zero playback/POST',flush=True);raise SystemExit(0)
 if os.environ.get("EAGLE_TEST_VIDEO_RESOLUTION_ONLY"):
  def nav(id):
   m.call("WebDriver:Navigate",{"url":origin+"/?post="+id});poll(lambda:m.js("return !!document.querySelector('#card .eagle-native-snapshot')"),10)
  def confirm():
   actual=poll(lambda:m.js("let p=document.querySelector('.eagle-save-preview.show:not(.eagle-native-toast)');return ['confirmed','failed'].includes(p?.dataset.previewState)?[p.dataset.previewState,p.querySelector('.eagle-sp-announcement')?.textContent]:null"),15);print("ZEN video actual result",actual,[r["website"] for r in sent],flush=True);assert actual[0]=="confirmed",actual
  def move(sel):
   pt=m.js("let r=document.querySelector(arguments[0]).getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]",[sel]);m.call("WebDriver:PerformActions",{"actions":[{"type":"pointer","id":"mouse","parameters":{"pointerType":"mouse"},"actions":[{"type":"pointerMove","duration":0,"origin":"viewport","x":int(pt[0]),"y":int(pt[1])}]}]})
  nav("321");time.sleep(.5);move('#quoted img');poll(lambda:m.js("return !!document.querySelector('.eagle-quote-fab.show')"),8);old=len(sent);pointer('.eagle-quote-fab.show');poll(lambda:len(sent)==old+1,15);confirm();assert sent[-1]['website'].endswith('/996/video/1') and '/1280x720/' in sent[-1]['url'] and m.js('return window.played')==0
  print("PASS Zen single quote generic poster exact highest MP4 without playback",flush=True)
  nav("322");old=len(sent);pointer(direct);poll(lambda:m.js("return !![...document.querySelectorAll('.eagle-save-preview.show .eagle-sp-thumb :is(canvas,img)')].find(n=>n.tagName==='CANVAS'?n.width>0:n.naturalWidth>0)"),5);assert len(sent)==old;poll(lambda:len(sent)==old+1,15);confirm();assert sent[-1]['website'].endswith('/322/video/1') and '/1280x720/' in sent[-1]['url'] and m.js('return window.played')==0
  print("PASS Zen delayed standalone click resolves observed metadata without play",flush=True)
  nav("323");old=len(sent);pointer(direct);poll(lambda:m.js("return !!document.querySelector('.eagle-save-preview.show .eagle-sp-thumb')"),4);poll(lambda:m.js("return document.querySelector('.eagle-save-preview.show')?.dataset.previewState==='failed'"),38);assert len(sent)==old and m.js('return window.played')==0
  print("PASS Zen unavailable video expires honestly, zero submission",flush=True)
  nav("324");old=len(sent);pointer(direct);poll(lambda:m.js("return !!document.querySelector('.eagle-save-preview.show .eagle-sp-thumb')"),5);library_path="switched-during-resolution.library";rows.clear();poll(lambda:m.js("return document.querySelector('.eagle-save-preview.show')?.dataset.previewState==='failed'"),15);assert len(sent)==old
  nav("325");old=len(sent);pointer(direct);poll(lambda:m.js("return !!document.querySelector('.eagle-save-preview.show .eagle-sp-thumb')"),5);m.js("document.querySelector('#card a:has(time)').href='https://x.com/recycled/status/326'");time.sleep(3);assert len(sent)==old and not m.js("return !!document.querySelector('#card .eagle-bar-btn.eagle-busy')")
  print("PASS Zen actual delayed click cancels on library switch and recycled post, zero writes",flush=True);raise SystemExit(0)
 if os.environ.get("EAGLE_TEST_COLLAGE_TERMINAL_ONLY"):
  for post,success in [('503',True),('506',False)]:
   m.call('WebDriver:Navigate',{'url':origin+'/?post='+post});poll(lambda:m.js("return document.querySelector('#fixture-album img')?.naturalWidth>0"),12)
   point=m.js("let r=document.querySelector('#fixture-album img').getBoundingClientRect();return [(r.left+r.right)/2,(r.top+r.bottom)/2]");m.call('WebDriver:PerformActions',{'actions':[{'type':'pointer','id':'mouse','parameters':{'pointerType':'mouse'},'actions':[{'type':'pointerMove','duration':0,'origin':'viewport','x':int(point[0]),'y':int(point[1])}]}]});poll(lambda:m.js("return !!document.querySelector('.eagle-collage-fab.show')"),8);pointer('.eagle-collage-fab');poll(lambda:m.js("return !!document.querySelector('.eagle-collage-stage canvas')"),8)
   old=len(sent);pointer('.eagle-panel-mask button.eagle-btn.primary');poll(lambda:m.js("return !document.querySelector('.eagle-panel-mask')"),8)
   try:poll(lambda:len(sent)==old+1,15)
   except RuntimeError:print('collage terminal diagnostic',post,m.js("return {state:document.querySelector('.eagle-save-preview')?.dataset.previewState,why:document.querySelector('.eagle-sp-announcement')?.textContent,thumb:document.querySelector('.eagle-sp-thumb img')?.src.slice(0,64)}"),hits[-15:],flush=True);raise
   poll(lambda:m.js("return document.querySelector('.eagle-sp-thumb img')?.src.startsWith('data:image/png;base64,')&&document.querySelectorAll('.eagle-sp-thumb').length===1"),8)
   if success:
    assert len(held)==1 and m.js("return document.querySelector('.eagle-save-preview.show')?.dataset.previewState==='pending'");m.js("document.body.style.minHeight='3000px';window.scrollTo(0,2300)");poll(lambda:m.js("return !document.querySelector('.eagle-save-preview.show')"),5);rows[0:0]=held;held.clear();poll(lambda:m.js("return document.querySelector('.eagle-save-preview.show')?.dataset.previewState==='confirmed'"),12)
   else:poll(lambda:m.js("return document.querySelector('.eagle-save-preview.show')?.dataset.previewState==='failed'"),12)
   v=m.js("let p=document.querySelector('.eagle-save-preview.show'),i=p.querySelector('.eagle-sp-thumb img');return {state:p.dataset.previewState,thumb:i.src.length,width:i.naturalWidth,height:i.naturalHeight,slots:p.querySelectorAll('.eagle-sp-thumb').length}");assert v['slots']==1 and v['width']<=220 and v['height']<=220 and v['thumb']<1024*1024;print('PASS Zen collage real small PNG preview + actual terminal after scroll' if success else 'PASS Zen collage failure red terminal',v,flush=True)
  for post,success in [('651',True),('652',False)]:
   m.call('WebDriver:Navigate',{'url':origin+'/?post='+post});poll(lambda:m.js("return !!document.querySelector('#card .eagle-native-snapshot')"),8);old=len(sent);pointer('#card .eagle-native-snapshot');poll(lambda:len(sent)==old+1,15)
   if success:
    poll(lambda:m.js("return document.querySelector('.eagle-native-toast')?.dataset.nativeVisual==='pixels'"),8);m.js("document.body.style.minHeight='3000px';window.scrollTo(0,2300)");poll(lambda:m.js("return !document.querySelector('.eagle-native-toast.show')"),5);rows[0:0]=held;held.clear();poll(lambda:m.js("return document.querySelector('.eagle-native-toast.show')?.dataset.nativeState==='receipt'"),12)
   else:poll(lambda:m.js("return document.querySelector('.eagle-native-toast.show')?.dataset.nativeState==='error'"),12)
   print('PASS Zen actual snapshot terminal',post,m.js("return document.querySelector('.eagle-native-toast.show')?.dataset.nativeState"),flush=True)
  raise SystemExit(0)
 if os.environ.get("EAGLE_TEST_CAMERA_PERMISSION_ONLY"):
  cam="#card .eagle-native-snapshot";gear="#card .eagle-gear";switch='[data-eagle-capture-permission]';option='#capture-permission-switch'
  m.context("chrome");m.js("document.getElementById('feature-callout')?.hidePopup()");m.context("content")
  def open_settings():
   m.call('WebDriver:SwitchToFrame',{'id':None});pointer(gear);poll(lambda:m.js("return !!document.querySelector('.eagle-private-host')"),8);m.call('WebDriver:SwitchToFrame',{'id':0});poll(lambda:m.js("return !!document.querySelector('[data-eagle-capture-permission]')&&!document.querySelector('[data-eagle-capture-permission]').disabled"),8)
   if not m.js("return document.querySelector('[data-section=capture]').open"):pointer('[data-section=capture] summary')
  def native_prompt(allow):
   m.context('chrome');prompt=poll(lambda:m.js("let bs=[gBrowser.selectedBrowser,...document.querySelectorAll('browser')],n=bs.map(b=>PopupNotifications.getNotification('addon-webext-permissions',b)).find(Boolean);return n?{message:n.message,id:n.id}:null"),10);print('ZEN actual native permission prompt',prompt,flush=True)
   m.js("let bs=[gBrowser.selectedBrowser,...document.querySelectorAll('browser')],n=bs.map(b=>PopupNotifications.getNotification('addon-webext-permissions',b)).find(Boolean);if(arguments[0])n.mainAction.callback();else n.secondaryActions[0].callback();PopupNotifications.remove(n)",[allow]);m.context('content');time.sleep(.5)
  def state(selector,expected):poll(lambda:m.js("let e=document.querySelector(arguments[0]);return !!e&&!e.disabled&&e.getAttribute('aria-checked')===String(arguments[1])",[selector,expected]),8)
  old=len(sent);pointer(cam);time.sleep(.8);assert len(sent)==old and not m.js("return !!document.querySelector('.eagle-native-allow-capture,.eagle-native-toast')")
  source=m.call('WebDriver:GetWindowHandle',{});source=source.get('value',source) if isinstance(source,dict) else source
  open_settings();state(switch,False);limited=m.js("return typeof browser.permissions==='undefined'");print('ZEN embedded API restricted',limited,flush=True)
  if limited:
   pointer(switch);m.call('WebDriver:SwitchToFrame',{'id':None});time.sleep(.5);handles=m.call('WebDriver:GetWindowHandles',{});handles=handles.get('value',handles) if isinstance(handles,dict) else handles
   opts=None
   for handle in handles:
    m.call('WebDriver:SwitchToWindow',{'handle':handle});
    if m.js("return location.href.includes('/options.html')"):opts=handle;break
   assert opts is not None,'native extension options did not open';state(option,False);pointer(option);native_prompt(False);state(option,False);pointer(option);native_prompt(True);state(option,True)
   m.call('WebDriver:SwitchToWindow',{'handle':source});poll(lambda:m.js("return !document.querySelector('.eagle-private-host')"),8);pointer(cam);poll(lambda:m.js("return document.querySelector('.eagle-native-toast')?.dataset.nativeState==='receipt'"),20);assert len(sent)==old+1
   open_settings();state(switch,True);m.call('WebDriver:SwitchToFrame',{'id':None});m.call('WebDriver:SwitchToWindow',{'handle':opts});pointer(option);state(option,False)
  else:
   pointer(switch);native_prompt(False);state(switch,False);pointer(switch);native_prompt(True);state(switch,True);pointer('.eagle-panel-foot .eagle-btn.primary');m.call('WebDriver:SwitchToFrame',{'id':None});poll(lambda:m.js("return !document.querySelector('.eagle-private-host')"),10);pointer(cam);poll(lambda:m.js("return document.querySelector('.eagle-native-toast')?.dataset.nativeState==='receipt'"),20);assert len(sent)==old+1
   open_settings();state(switch,True);pointer(switch);state(switch,False)
  print('PASS Zen native deny/allow, true camera receipt, revoke and real switch state; no intermediary permission popup',flush=True);raise SystemExit(0)
 if os.environ.get("EAGLE_TEST_SPA_ONLY"):
  cam="#card .eagle-native-snapshot";old=len(sent)
  def route(path,id):
   m.js("history.pushState({},'',arguments[0]);document.querySelector('#card a:has(time)').href='https://x.com/fixture/status/'+arguments[1]",[path,id]);time.sleep(.3)
  def shoot(expected):
   before=len(sent);pointer(cam);poll(lambda:len(sent)>before or m.js("return document.querySelector('.eagle-native-toast')?.dataset.nativeState==='error'"),12)
   if expected:assert len(sent)==before+1,(m.js("return document.querySelector('.eagle-native-diagnostic')?.textContent"),hits[-5:]);poll(lambda:m.js("return document.querySelector('.eagle-native-toast')?.dataset.nativeState==='receipt'"),15)
   else:assert len(sent)==before;print('old SPA actual failure',m.js("return document.querySelector('.eagle-native-diagnostic')?.textContent"),flush=True)
   time.sleep(1.4)
  route('/fixture/profile','911');shoot(os.environ.get("EAGLE_TEST_SPA_OLD")!="1")
  if os.environ.get("EAGLE_TEST_SPA_OLD")!="1":
   route('/fixture/status/912','912');shoot(True);route('/home','913');shoot(True);m.js("history.back();document.querySelector('#card a:has(time)').href='https://x.com/fixture/status/914'");time.sleep(.4);shoot(True)
   route('/fixture/status/915','915');before=len(sent);pointer(cam);time.sleep(.13);m.js("history.pushState({},'', '/actual-mid-capture-navigation')");time.sleep(1.2);assert len(sent)==before
   route('/fixture/status/916','916');before=len(sent);pointer(cam);time.sleep(.13);other=m.call('WebDriver:NewWindow',{'type':'tab'})['handle'];m.call('WebDriver:SwitchToWindow',{'handle':other});time.sleep(1.2);assert len(sent)==before
   print('PASS Zen mid-capture route/active-tab changes reject with zero writes',flush=True)
  print('ZEN SPA sender trace',[h for h in hits if 'fixtureTrace?spa=' in h[1]],flush=True);raise SystemExit(0)
 if os.environ.get("EAGLE_TEST_SNAPSHOT_STATUS_ONLY"):
  cam="#card .eagle-native-snapshot"
  rows.extend([{"id":"ordinary","name":"ordinary PNG","ext":"png","url":"https://x.com/fixture/status/101","isDeleted":False},{"id":"old-redraw","name":"@fixture 101 2026-01-03T00-00-00.000Z 可见内容快照","ext":"png","url":"https://x.com/fixture/status/101","isDeleted":False},{"id":"old-native","name":"@fixture 102 2026-01-03T00-00-00.000Z 原帖快照","ext":"png","url":"https://x.com/fixture/status/102","isDeleted":False}])
  def nav(id):
   m.call("WebDriver:Navigate",{"url":origin+"/?post="+id});poll(lambda:m.js("return !!document.querySelector('#card .eagle-native-snapshot')"),10)
  def saved():return m.js("return document.querySelector('#card .eagle-native-snapshot')?.classList.contains('eagle-saved')")
  def receipt():return m.js("return document.querySelector('.eagle-native-toast')?.dataset.nativeState==='receipt'")
  nav("102");poll(saved,12);old=len(sent);pointer(cam);poll(lambda:m.js("return document.querySelector('.eagle-native-toast')?.dataset.nativeState==='existing'"),10);assert len(sent)==old
  nav("101");time.sleep(1);assert not saved();pointer(cam);poll(receipt,20);poll(saved,12);assert len(sent)==old+1,(sent,rows)
  row=next(r for r in rows if r['id']=="fixture-"+str(len(sent)));assert row['url'].endswith('/101') and row['ext']=="png" and '原帖快照' in row['name']
  nav("101");poll(saved,12);old=len(sent);pointer(cam);poll(lambda:m.js("return document.querySelector('.eagle-native-toast')?.dataset.nativeState==='existing'"),10);assert len(sent)==old
  rows.remove(row);poll(lambda:not saved(),14);pointer(cam);poll(receipt,20);assert len(sent)==old+1;poll(saved,12)
  # Exact library switch with same visible post: no cross-library green or duplicate.
  library_path="other-fixture.library";rows.clear();poll(lambda:not saved(),14);pointer(cam);poll(receipt,20);assert len(sent)==old+2
  print("PASS Zen actual camera old native / ordinary PNG / redraw / verified receipt / revisit / deletion / library switch",flush=True);raise SystemExit(0)
 if os.environ.get("EAGLE_TEST_MICRO_ONLY"):
  from PIL import Image
  def micro(kind,expected):
   rows.clear();m.call('WebDriver:Navigate',{'url':origin+'/?post=101'});poll(lambda:m.js("return !!document.querySelector('#card .eagle-native-snapshot')"),8)
   g=m.js("""let kind=arguments[0],a=document.querySelector('#card');a.style.marginTop='100.9375px';let r=a.getBoundingClientRect(),x=Math.ceil(r.left+scrollX)-scrollX,y=Math.ceil(r.top+scrollY)-scrollY,e=document.createElement('div');e.style.cssText='position:absolute;z-index:9999;overflow:hidden;pointer-events:auto;background:rgb(255,0,255);font:0.4px sans-serif;line-height:0.4px;left:'+(kind==='inside'?x+50:x-.5)+'px;top:'+(kind==='inside'?y+30:y-.5)+'px;width:'+(kind==='large'?3:0.8)+'px;height:1px';e.textContent='x';if(kind==='fixed')e.style.position='fixed';if(kind==='border'){e.style.cssText='position:absolute;left:'+(x-2.5)+'px;top:'+(y-2.5)+'px;width:3px;height:3px;box-sizing:border-box;z-index:9999;border:1px solid #f0f;border-image:linear-gradient(magenta,magenta) 1 fill;border-image-outset:12;';e.textContent='';}if(kind==='translation'){e.style.top=(y-.3)+'px';e.style.height='.5px';e.textContent='';let sub=document.createElement('span');sub.style.cssText='font:.4px sans-serif;line-height:.4px;position:static';sub.textContent='T';e.append(sub);}if(kind==='shadow'){e.style.cssText='position:absolute;left:'+(x-2.5)+'px;top:'+(y-2.5)+'px;width:3px;height:3px;z-index:9999;background:#f0f;';e.textContent='';const sr=e.attachShadow({mode:'closed'}),ch=document.createElement('div');ch.style.cssText='position:absolute;left:0;top:0;width:32px;height:32px;background:#f0f;pointer-events:none';sr.append(ch);}if(kind==='child'){let sub=document.createElement('div');sub.style.cssText='position:absolute;left:-1px;top:-1px;width:2px;height:2px;background:#f0f';e.append(sub);}document.body.append(e);return [r.toJSON(),e.getBoundingClientRect().toJSON(),devicePixelRatio];""",[kind]);old=len(sent);pointer('#card .eagle-native-snapshot');poll(lambda:m.js("return ['receipt','error'].includes(document.querySelector('.eagle-native-toast')?.dataset.nativeState)"),15)
   if expected:
    assert len(sent)==old+1,g;im=Image.open(io.BytesIO(base64.b64decode(sent[-1]['url'].split(',',1)[1]))).convert('RGB');assert (255,0,255) not in {c for _,c in im.getcolors(im.width*im.height)};print('Zen micro exact PNG',im.size,g,flush=True)
   else:assert len(sent)==old;print('Zen micro refusal',kind,m.js("return document.querySelector('.eagle-native-diagnostic')?.textContent"),g,flush=True)
  micro('micro',os.environ.get('EAGLE_TEST_MICRO_OLD')!='1')
  if os.environ.get('EAGLE_TEST_MICRO_OLD')!='1':micro('inside',False);micro('large',False);micro('fixed',False);micro('border',False);micro('child',False);micro('shadow',False);micro('translation',True)
  raise SystemExit(0)
 if os.environ.get("EAGLE_TEST_OCCLUSION_PRECISION_ONLY"):
  from PIL import Image
  def run(kind,expected):
   rows.clear();m.call('WebDriver:Navigate',{'url':origin+'/?post=101'});poll(lambda:m.js("return !!document.querySelector('#card .eagle-native-snapshot')"),8)
   g=m.js("""let kind=arguments[0],a=document.querySelector('#card');a.style.marginTop=kind==='touch'?'100.9375px':'100.390625px';const r=a.getBoundingClientRect(),e=document.createElement('div');e.id='tiny-obstruction';e.style.cssText='position:fixed;z-index:9999;pointer-events:none;background:rgb(255,0,255);left:'+(r.left+50)+'px;top:50px;width:200px;height:'+(kind==='touch'?r.top-50:kind==='outside'?50.640625:105)+'px';if(kind==='empty')e.style.clipPath='inset(0 100% 0 0)';if(kind==='composer'){a.style.marginTop='0';e.style.cssText='height:100.9375px;width:352px;margin:0 20px;background:rgb(255,0,255)';a.before(e)}else if(kind==='toplayer'){e.style.clipPath='inset(0 100% 0 0)';let child=document.createElement('div');child.setAttribute('popover','manual');child.style.cssText='position:fixed;inset:auto;left:'+ (r.left+60)+'px;top:'+(r.top+40)+'px;width:40px;height:30px;background:#f0f;pointer-events:none';e.append(child);document.body.append(e);child.showPopover()}else document.body.append(e);return {card:a.getBoundingClientRect().toJSON(),overlay:e.getBoundingClientRect().toJSON(),dpr:devicePixelRatio};""",[kind]);old=len(sent);pointer('#card .eagle-native-snapshot')
   if expected:
    poll(lambda:m.js("return document.querySelector('.eagle-native-toast')?.dataset.nativeState==='receipt'"),15);assert len(sent)==old+1;im=Image.open(io.BytesIO(base64.b64decode(sent[-1]['url'].split(',',1)[1]))).convert('RGB');assert (255,0,255) not in {c for _,c in im.getcolors(im.width*im.height)};assert not any(abs(r-b)<=8 and g<min(r,b)-8 for r,g,b in im.crop((0,0,im.width,4)).getdata()),'header antialias leaked into first rows'
   else:
    poll(lambda:m.js("return document.querySelector('.eagle-native-toast')?.dataset.nativeState==='error'"),10);assert len(sent)==old;msg=m.js("return document.querySelector('.eagle-native-diagnostic').textContent");assert ('08.05' if kind=='toplayer' else '08.03') in msg and 'px' in msg,msg
   print('ZEN precision overlay',kind,expected,g,flush=True)
  run('outside',True);run('empty',True);run('overlap',False);run('toplayer',False)
  run('touch',True);run('composer',True)
  raise SystemExit(0)
 if os.environ.get("EAGLE_TEST_EMBEDDED_ONLY"):
  # Disposable Zen developer-mode onboarding callout blocks any native action popup. Dismiss only this fixture chrome panel.
  m.context("chrome");m.js("document.getElementById('feature-callout')?.hidePopup()");m.context("content")
  m.call("WebDriver:Navigate",{"url":origin+"/?post=601"});poll(lambda:m.js("return !!document.querySelector('#card .eagle-gear')"),8)
  p0=m.js("return location.href");handles=m.call("WebDriver:GetWindowHandles");pointer('#card .eagle-gear')
  print("EMBED top",poll(lambda:m.js("return document.querySelector('.eagle-private-host')&&{url:location.href,frames:frames.length,rect:document.querySelector('.eagle-private-host').getBoundingClientRect().toJSON()}"),5),flush=True)
  m.call("WebDriver:SwitchToFrame",{"id":0});print("EMBED frame",m.js("return {href:location.href,ready:typeof EagleFrame,active:typeof EagleFrame!=='undefined'&&EagleFrame.active()}"),flush=True)
  poll(lambda:m.js("return !!document.querySelector('.eagle-settings')"),10)
  assert m.js("return document.querySelector('[data-eagle-setting=hidePromoted]').checked")
  print("PASS real Zen embedded panel",m.js("return {href:location.href,dom:!!document.querySelector('.eagle-settings'),local:document.body.textContent.includes('LOCAL_FOLDER_ONLY_GECKO')}"),flush=True)
  pointer('[data-section="organize"] summary');pointer('[data-eagle-setting="authorFolderEnabled"]');poll(lambda:m.js("return !document.querySelector('.eagle-root-requirement').hidden"),8)
  pointer('.eagle-panel-foot .eagle-btn.primary');assert m.js("return !!document.querySelector('.eagle-settings')")
  poll(lambda:m.js("return [...document.querySelector('[data-eagle-setting=authorRootId]').options].some(o=>o.textContent.includes('LOCAL_FOLDER_ONLY_GECKO'))"),8)
  # Actual native keyboard selection, not synthetic change, to test normal UI.
  el=m.call("WebDriver:FindElement",{"using":"css selector","value":"[data-eagle-setting=authorRootId]"});m.call("WebDriver:ElementSendKeys",{"id":list(el["value"].values())[0],"text":"\ue015\ue007"});
  poll(lambda:m.js("return document.querySelector('[data-eagle-setting=authorRootId]').value==='root'"),4)
  def confirm_browser():
   # Only actual browser-owned popup; no fake acknowledgement or injected event.
   time.sleep(.8);print('ZEN actual popup trace',[h for h in hits if 'fixtureTrace?' in h[1]],flush=True);m.context('chrome');print('ZEN chrome panel state',m.js("""return {title:document.title,panels:[...document.querySelectorAll('panel')].filter(p=>p.state==='open'||p.state==='showing').map(p=>({id:p.id,state:p.state,children:p.innerHTML.slice(0,400)})),browsers:[...document.querySelectorAll('browser')].map(e=>({id:e.id,src:e.getAttribute('src'),uri:e.currentURI?.spec}))}"""),flush=True)
   info=poll(lambda:m.js("""let e=[...document.querySelectorAll('browser')].find(e=>(e.currentURI?.spec||e.getAttribute('src')||'').split('#')[0].endsWith('/private-confirm.html'));if(e){e.setAttribute('fixture-popup','1');let r=e.getBoundingClientRect();return {url:e.currentURI?.spec||e.getAttribute('src'),rect:r.toJSON(),remote:e.isRemoteBrowser}}return null;"""),8);print('ZEN BROWSER POPUP',info,flush=True)
   # Marionette cannot switch into a remote XUL browser popup; click its
   # actual browser-chrome coordinates with native input instead. The popup
   # fixture reports only its measured actual button box (synthetic data).
   button=poll(lambda:next((json.loads(urllib.parse.parse_qs(urllib.parse.urlparse(h[1]).query)['approve'][0]) for h in reversed(hits) if 'fixtureTrace?approve=' in h[1]),None),8)
   x=info['rect']['x']+button['x']+button['w']/2;y=info['rect']['y']+button['y']+button['h']/2;print('ZEN native popup button',button,[x,y],flush=True)
   try:m.click(x,y)
   except RuntimeError:
    # Native Gecko chrome-window input, not DOM .click() or an approval message.
    m.js("window.windowUtils.sendMouseEvent('mousedown',arguments[0],arguments[1],0,1,0);window.windowUtils.sendMouseEvent('mouseup',arguments[0],arguments[1],0,1,0);",[x,y])
   m.context('content');m.call('WebDriver:SwitchToFrame',{'id':None});poll(lambda:m.js("return !document.querySelector('.eagle-private-host')"),8)
  def dismiss_fixture_callout():
   m.context('chrome');info=m.js("""let p=document.getElementById('feature-callout');if(!p||p.state!=='open')return null;let list=[...p.querySelectorAll('button')];let result=list.map(b=>({text:b.textContent,aria:b.getAttribute('aria-label'),class:b.className}));let b=list.find(b=>/dismiss|close|got it|understand|okay/i.test((b.textContent||'')+' '+(b.getAttribute('aria-label')||'')+' '+b.className));if(b)b.click();else p.hidePopup();return result;""");print('dismissed disposable developer callout',info,flush=True);time.sleep(.25);m.context('content')
  pointer('[data-eagle-setting=askCategory]');dismiss_fixture_callout();pointer('.eagle-panel-foot .eagle-btn.primary');confirm_browser()
  assert m.js("return location.href")==p0 and m.call("WebDriver:GetWindowHandles")==handles
  print("PASS Zen Done returns same original tab, no private DOM",flush=True)
  frameurl=None;m.context('chrome');frameurl=m.js("return WebExtensionPolicy.getByID(arguments[0]).getURL('frame.html')",[manifest['browser_specific_settings']['gecko']['id']]);m.context('content')
  old=len(sent);old_hits=len(hits);m.js("""let url=arguments[0],f=document.createElement('iframe');f.id='hostile';f.src=url;document.body.append(f);f.onload=()=>{try{f.contentWindow.postMessage({kind:'eagle-private-frame-bootstrap',nonce:'00000000-0000-0000-0000-000000000000'},url.slice(0,url.lastIndexOf('/')))}catch{}};document.querySelector('#card .eagle-gear').click();""",[frameurl]);time.sleep(.6)
  assert m.js("return !document.querySelector('.eagle-private-host')&&document.querySelector('#hostile').contentDocument===null")
  m.call("WebDriver:SwitchToFrame",{"id":0});assert not m.js("return !!document.querySelector('.eagle-settings,.eagle-cat-mask')");m.call("WebDriver:SwitchToFrame",{"id":None});m.js("document.querySelector('#hostile').remove()")
  assert not any(path in ('/api/folder/list','/api/tag/list') for _,path in hits[old_hits:]) and len(sent)==old
  pointer('#card .eagle-gear');poll(lambda:m.js("return !!document.querySelector('.eagle-private-host')"),5);time.sleep(.3);m.call("WebDriver:SwitchToFrame",{"id":0});poll(lambda:m.js("return !!document.querySelector('.eagle-settings')"),8)
  pointer('[data-section="organize"] summary');pointer('[data-eagle-setting=authorFolderEnabled]');m.call("WebDriver:SwitchToFrame",{"id":None});m.js("document.querySelector('.eagle-private-host').remove()");time.sleep(.5)
  print("PASS Zen hostile shell denied reads, synthetic gear ignored, frame removal revoked draft",flush=True)
  pointer(direct);poll(lambda:m.js("return !!document.querySelector('.eagle-private-host')"),6);time.sleep(.3);m.call("WebDriver:SwitchToFrame",{"id":0});poll(lambda:m.js("return !!document.querySelector('#eagle-cat-mask')"),8)
  pointer('.eagle-select-btn');poll(lambda:m.js("let f=[...document.querySelectorAll('.eagle-select-option')].find(x=>x.textContent==='LOCAL_FOLDER_ONLY_GECKO');if(!f)return false;f.dataset.fixtureChoice='1';return true"),8);pointer('[data-fixture-choice]')
  pointer('.eagle-tag-input-field');keys=list('LOCAL_MANUAL_TAG_GECKO')+['\ue007'];m.call('WebDriver:PerformActions',{'actions':[{'type':'key','id':'private-kbd','actions':[{'type':a,'value':c} for c in keys for a in ('keyDown','keyUp')]}]});dismiss_fixture_callout();pointer('.eagle-panel-foot .eagle-btn.primary');confirm_browser()
  poll(lambda:len(sent)==old+1,12);poll(lambda:m.js("return document.querySelector('.eagle-save-preview.show:not(.eagle-native-toast)')?.dataset.previewState==='confirmed'"),15)
  assert sent[-1]['folderId']=='root' and 'LOCAL_MANUAL_TAG_GECKO' in sent[-1]['tags'] and m.js("return !document.documentElement.outerHTML.includes('LOCAL_MANUAL_TAG_GECKO')&&!document.documentElement.outerHTML.includes('LOCAL_FOLDER_ONLY_GECKO')")
  assert m.js("return location.href")==p0 and m.call('WebDriver:GetWindowHandles')==handles
  print("PASS Zen same-tab category exact mock receipt and private folder/tag excluded from host",flush=True);raise SystemExit(0)
 if os.environ.get("EAGLE_TEST_PROFILE_ONLY"):
  m.call("WebDriver:Navigate",{"url":origin+"/fixture"});poll(lambda:m.js("return document.querySelectorAll('.eagle-native-snapshot').length>=12"),15)
  def place(id):
   return m.js("let a=document.querySelector('#post-'+arguments[0]),r=a.getBoundingClientRect();window.scrollTo(0,Math.floor(r.top+scrollY-80));return {id:arguments[0],top:a.getBoundingClientRect().top,bottom:a.getBoundingClientRect().bottom,viewport:innerHeight,scrollY,dpr:devicePixelRatio}",[id])
  def capture(id):
   g=place(id);time.sleep(.25);old=len(sent);selector="#post-"+str(id)+" .eagle-native-snapshot";
   m.js("delete document.documentElement.dataset.fixtureRemeasured");pointer(selector)
   poll(lambda:len(sent)>old or m.js("return document.querySelector('.eagle-native-toast')?.dataset.nativeState==='error'"),15)
   trace=m.js("return {measure:document.documentElement.dataset.fixtureMeasured,verify:document.documentElement.dataset.fixtureVerified,remeasured:document.documentElement.dataset.fixtureRemeasured,error:document.querySelector('.eagle-native-toast .eagle-sp-cue')?.getAttribute('aria-label')}")
   print("PROFILE",g,trace,flush=True)
   if len(sent)>old:
    assert len(sent)==old+1;print("PASS profile",id,check_snapshot(sent[-1],id),flush=True);poll(lambda:m.js("return document.querySelector('.eagle-native-toast')?.dataset.nativeState==='receipt'"),12);time.sleep(1.5);return True
   assert len(sent)==old;time.sleep(2.7);return False
  assert capture(9110),"stable scrolled profile row failed"
  assert capture(9104),"stable upward scroll profile row failed"
  # deterministic, one-time real virtual-row offset after initial native measurement
  m.js("""let obs=new MutationObserver(rs=>{if(rs.some(r=>r.attributeName==='data-fixture-measured')){obs.disconnect();let e=document.querySelector('#row-9112');e.style.transform='translateY(3380px)'}});obs.observe(document.documentElement,{attributes:true,attributeFilter:['data-fixture-measured']});""")
  result=capture(9112);print("PROFILE dynamic result",result,flush=True)
  assert result==bool(os.environ.get("EAGLE_PROFILE_EXPECT_FIXED")),result
  if os.environ.get("EAGLE_PROFILE_EXPECT_FIXED"):
   # Movement on both captures must fail, no third screenshot/write. Identity
   # change and painted external overlay must also remain fail-closed.
   m.js("""let o=new MutationObserver(rs=>{for(const r of rs){if(r.attributeName==='data-fixture-measured')document.querySelector('#row-9106').style.transform='translateY(1692px)';if(r.attributeName==='data-fixture-remeasured'&&document.documentElement.dataset.fixtureRemeasured){o.disconnect();document.querySelector('#row-9106').style.transform='translateY(1695px)'}}});o.observe(document.documentElement,{attributes:true,attributeFilter:['data-fixture-measured','data-fixture-remeasured']});""")
   assert not capture(9106),"continually drifting row falsely saved"
   m.js("""let o=new MutationObserver(rs=>{o.disconnect();document.querySelector('#post-9108 a[href*=status]').href='/fixture/status/9199'});o.observe(document.documentElement,{attributes:true,attributeFilter:['data-fixture-measured']});""")
   assert not capture(9108),"recycled identity falsely saved"
   m.js("""let o=new MutationObserver(rs=>{o.disconnect();let a=document.querySelector('#post-9114').getBoundingClientRect(),e=document.createElement('div');e.style.cssText='position:fixed;z-index:9999;pointer-events:none;background:#f0f;left:'+(a.left+60)+'px;top:'+(a.top+60)+'px;width:30px;height:30px';document.body.append(e)});o.observe(document.documentElement,{attributes:true,attributeFilter:['data-fixture-measured']});""")
   assert not capture(9114),"new external overlay falsely saved"
   print("PASS profile repeated reflow/identity/occlusion all zero writes",flush=True)
  raise SystemExit(0)
 if os.environ.get("EAGLE_TEST_PRIVATE_ONLY"):
  def handles():
   h=m.call("WebDriver:GetWindowHandles")
   return h.get("value",h) if isinstance(h,dict) else h
  def open_private(selector):
   before=set(handles());pointer(selector)
   fresh=poll(lambda:next((h for h in handles() if h not in before),None),10)
   m.call("WebDriver:SwitchToWindow",{"handle":fresh})
   poll(lambda:m.js("return location.protocol==='moz-extension:'&&!!document.querySelector('.eagle-panel')"),10)
   return fresh
  m.call("WebDriver:Navigate",{"url":origin+"/?post=601"})
  poll(lambda:m.js("return !!document.querySelector(arguments[0])",[direct]),8)
  settings=open_private("#card .eagle-gear")
  pointer('[data-section=organize] summary');pointer('[data-eagle-setting=authorFolderEnabled]')
  poll(lambda:m.js("return [...document.querySelectorAll('[data-eagle-setting=authorRootId] option')].some(o=>o.textContent==='LOCAL_FOLDER_ONLY_GECKO')"),8)
  m.js("let select=document.querySelector('[data-eagle-setting=authorRootId]');select.value='root';select.dispatchEvent(new Event('change',{bubbles:true}));")
  pointer('[data-eagle-setting=askCategory]');pointer(".eagle-panel-foot .eagle-btn.primary")
  poll(lambda:settings not in handles(),8)
  m.call("WebDriver:SwitchToWindow",{"handle":handle})
  assert m.js("return !document.querySelector('.eagle-settings,.eagle-cat-mask')&&!document.documentElement.outerHTML.includes('LOCAL_FOLDER_ONLY_GECKO')")
  before=len(sent);category=open_private(direct)
  poll(lambda:m.js("return !!document.querySelector('#eagle-cat-mask')"),6)
  pointer(".eagle-select-btn")
  poll(lambda:m.js("let f=[...document.querySelectorAll('.eagle-select-option')].find(x=>x.textContent==='LOCAL_FOLDER_ONLY_GECKO');if(!f)return false;f.dataset.fixtureChoice='1';return true"),8)
  pointer("[data-fixture-choice]")
  pointer(".eagle-tag-input-field")
  keys=[c for c in "LOCAL_MANUAL_TAG_GECKO"]+["\ue007"]
  m.call("WebDriver:PerformActions",{"actions":[{"type":"key","id":"private-kbd","actions":[{"type":action,"value":c} for c in keys for action in ("keyDown","keyUp")]}]})
  poll(lambda:m.js("return document.querySelector('.eagle-tag-input')?.textContent.includes('LOCAL_MANUAL_TAG_GECKO')"),5)
  pointer(".eagle-panel-foot .eagle-btn.primary")
  poll(lambda:category not in handles(),8);m.call("WebDriver:SwitchToWindow",{"handle":handle})
  poll(lambda:len(sent)==before+1,10)
  poll(lambda:m.js("return document.querySelector('.eagle-save-preview.show:not(.eagle-native-toast)')?.dataset.previewState==='confirmed'"),15)
  assert sent[-1]["folderId"]=="root" and "LOCAL_MANUAL_TAG_GECKO" in sent[-1]["tags"],sent[-1]
  assert m.js("return !['LOCAL_FOLDER_ONLY_GECKO','LOCAL_TAG_ONLY_GECKO','LOCAL_MANUAL_TAG_GECKO'].some(s=>document.documentElement.outerHTML.includes(s))")
  print("PASS Gecko actual private-origin settings and category, exact folder/tag write to mock, no X DOM fields",flush=True)
  raise SystemExit(0)
 if os.environ.get("EAGLE_TEST_DECODE_STRESS_ONLY"):
  import psutil
  from PIL import Image
  proc=psutil.Process(p.pid)
  def mem():
   return sum(q.memory_info().rss for q in [proc,*proc.children(recursive=True)] if q.is_running())
  m.call("WebDriver:Navigate",{"url":origin+"/?post=706"})
  poll(lambda:m.js("return [...document.querySelectorAll('#fixture-album img')].filter(i=>i.complete&&i.naturalWidth>0).length===4"),15)
  point=m.js("let r=document.querySelector('#fixture-album img').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]")
  m.call("WebDriver:PerformActions",{"actions":[{"type":"pointer","id":"mouse","parameters":{"pointerType":"mouse"},"actions":[{"type":"pointerMove","duration":0,"origin":"viewport","x":int(point[0]),"y":int(point[1])}]}]})
  poll(lambda:m.js("return !!document.querySelector('.eagle-collage-fab.show')"),8);pointer(".eagle-collage-fab")
  poll(lambda:m.js("return !!document.querySelector('.eagle-collage-stage canvas')"),8)
  pointer('.eagle-collage-mode[data-layout=grid]')
  m.js("window.fixtureTickGap=0;window.fixtureLastTick=performance.now();window.fixtureTimer=setInterval(()=>{let n=performance.now();window.fixtureTickGap=Math.max(window.fixtureTickGap,n-window.fixtureLastTick);window.fixtureLastTick=n},16)")
  before=len(sent);memory=[mem()];stop=threading.Event()
  def sample():
   while not stop.wait(.2):
    try:memory.append(mem())
    except (psutil.Error,OSError):pass
  worker=threading.Thread(target=sample,daemon=True);worker.start()
  start=time.monotonic()
  try:
   pointer(".eagle-panel-mask button.eagle-btn.primary")
   outcome=poll(lambda:m.js("let s=document.querySelector('.eagle-save-preview.show')?.dataset.previewState;return ['confirmed','failed'].includes(s)?s:''"),75)
   end=time.monotonic()
   stats=m.js("clearInterval(window.fixtureTimer);return {tickGapMS:window.fixtureTickGap,decodeCount:Number(document.documentElement.dataset.fixtureDecodeCount||0),decodeMS:Number(document.documentElement.dataset.fixtureDecodeMS||0),reason:document.querySelector('.eagle-sp-announcement')?.textContent}")
   reads=[x for x in timings if x[0].startswith("decode_get_")]
   assert sorted(x[1] for x in reads if x[0]=="decode_get_start")==["1","2","3","4"],reads
   active=peak=0
   for x in reads:
    active+=1 if x[0]=="decode_get_start" else -1;peak=max(peak,active)
   assert 1<=peak<=2 and active==0,reads
   actual={"version":manifest["version"],"outcome":outcome,"sourceBytes":sum(map(len,decoded_fixtures.values())),"originalReads":4,"peakOriginalGets":peak,"totalMs":round((end-start)*1000),"memoryStartMiB":round(memory[0]/2**20,1),"memoryPeakMiB":round(max(memory)/2**20,1),**stats}
   if outcome=="confirmed":
    assert len(sent)==before+1
    original=sent[-1]["url"];assert original.startswith("data:image/png;base64,")
    raw=base64.b64decode(original.split(",",1)[1]);pic=Image.open(io.BytesIO(raw)).convert("RGB")
    assert pic.size==(4000,4000),pic.size
    for point,expected in zip(((100,100),(2100,100),(100,2100),(2100,2100)),((220,30,30),(30,200,30),(30,30,220),(220,170,20))):
     color=pic.getpixel(point);assert max(abs(a-b) for a,b in zip(color,expected))<=4,(point,color,expected)
    import hashlib
    actual.update({"pngBytes":len(raw),"rgbPixelsSHA256":hashlib.sha256(pic.tobytes()).hexdigest(),"pngSHA256":hashlib.sha256(raw).hexdigest()})
   else:actual["posted"]=len(sent)-before
   print("DECODE_STRESS",json.dumps(actual,ensure_ascii=False),flush=True)
   assert outcome=="confirmed",actual
  finally:stop.set();worker.join(timeout=1)
  raise SystemExit(0)
 if os.environ.get("EAGLE_TEST_STRESS_ONLY"):
  import statistics,psutil
  proc=psutil.Process(p.pid)
  def mem():
   return sum(q.memory_info().rss for q in [proc,*proc.children(recursive=True)] if q.is_running())
  for post in ("701","702","703"):
   photos,gifs=stress_count(post);count=photos+gifs
   m.call("WebDriver:Navigate",{"url":origin+"/?post="+post})
   poll(lambda:m.js("return [...document.querySelectorAll('#stress-gallery img')].every(i=>i.complete&&i.naturalWidth>0)"),15)
   poll(lambda:m.js("return !!document.querySelector(arguments[0])",[direct]),10);time.sleep(.6)
   before=len(sent);source_reads=sum(h[1] in ("/fixture-stress-png","/fixture-png") for h in hits);api_before=sum(h[1].startswith("/api/") for h in hits)
   memory=[mem()];stop=threading.Event()
   def sample():
    while not stop.wait(.25):
     try:memory.append(mem())
     except (psutil.Error,OSError):pass
   worker=threading.Thread(target=sample,daemon=True);worker.start()
   start=time.monotonic();pointer(direct)
   expected=5 if post=="703" else count
   try:
    poll(lambda:len(sent)>=before+expected,75)
    poll(lambda:m.js("return document.querySelector('.eagle-save-preview.show')?.dataset.previewState===arguments[0]",["failed" if post=="703" else "confirmed"]),25)
    displayed=time.monotonic()
    metrics=m.js("""let d=document.documentElement.dataset;return {models:Number(d.fixturePreviewModels||0),writes:Number(d.fixtureReceiptWrites||0),acks:Number(d.fixtureReceiptAcks||0),rows:Number(d.fixtureReceiptRows||0),preview:document.querySelectorAll('.eagle-save-preview.show .eagle-sp-thumb').length,badge:document.querySelector('.eagle-save-preview.show .eagle-sp-more')?.textContent,activated:window.lazyActivated}""")
    got=sent[before:];assert len(got)==expected,(post,len(got),metrics)
    source="https://x.com/fixture/status/"+post
    intended={stress_image(post,i)+"?name=orig":source+"/photo/"+str(i) for i in range(1,photos+1)}
    intended.update({gif_video(post,i):source+"/video/"+str(i) for i in range(1,gifs+1)})
    assert len({p["url"] for p in got})==len(got) and set(p["url"] for p in got).issubset(intended)
    assert all(p["website"]==intended[p["url"]] for p in got),got
    if post!="703":
     receipts=[r for r in rows if "/status/"+post+"/" in r["url"]]
     assert set(p["url"] for p in got)==set(intended) and len(receipts)==count and {r["url"] for r in receipts}==set(intended.values()),(post,got,receipts)
    assert metrics["preview"]==3 and metrics["badge"]=="+"+str(count-3) and metrics["activated"]==0,metrics
    if manifest["version"]=="4.0.9":
     assert metrics["models"]<=6 and 0<metrics["writes"]<=3 and metrics["rows"]==(count if post=="701" else 75 if post=="702" else 79),metrics
    assert sum(h[1] in ("/fixture-stress-png","/fixture-png") for h in hits)==source_reads,"preview triggered a fetch"
    trace=[x for x in timings if "/status/"+post+"/" in x[1]]
    submits=[x[2] for x in trace if x[0]=="stress_submit"];gaps=[b-a for a,b in zip(submits,submits[1:])]
    assert min(gaps)>=.34,(post,gaps)
    if post=="703":time.sleep(.7);assert len(sent)==before+expected and len([x for x in trace if x[0]=="stress_accept"])==4
    else:poll(lambda:m.js("return Number(document.documentElement.dataset.fixtureReceiptAcks||0)===Number(document.documentElement.dataset.fixtureReceiptWrites||0)"),6)
    print("STRESS",manifest["version"],post,json.dumps({"count":count,"actualPosts":expected,"click_first_ms":round(1000*(submits[0]-start)),"total_ms":round(1000*(displayed-start)),"minSubmitGap_ms":round(1000*min(gaps)),"medianSubmitGap_ms":round(1000*statistics.median(gaps)),"apiCount":sum(h[1].startswith("/api/") for h in hits)-api_before,"memoryStartMiB":round(memory[0]/2**20,1),"memoryPeakMiB":round(max(memory)/2**20,1),**metrics}),flush=True)
   finally:stop.set();worker.join(timeout=1)
  raise SystemExit(0)
 if os.environ.get("EAGLE_TEST_GIF_ONLY"):
  for post,count,state in [("311",5,"confirmed"),("312",2,"failed"),("313",4,"failed"),("314",4,"confirmed")]:
   m.call("WebDriver:Navigate",{"url":origin+"/?post="+post})
   poll(lambda:m.js("return [...document.querySelectorAll('video')].length===2&&[...document.querySelectorAll('video')].every(v=>v.readyState>=2)"),12)
   poll(lambda:m.js("return !!document.querySelector(arguments[0])&&!document.querySelector(arguments[0]).classList.contains('eagle-waiting')",[direct]),10)
   # Let the native observer deliver the exact synthetic timeline response.
   time.sleep(.7)
   old=len(sent);pointer(direct)
   poll(lambda:len(sent)>=old+count,16)
   poll(lambda:m.js("return document.querySelector('.eagle-save-preview.show')?.dataset.previewState===arguments[0]",[state]),12)
   got=sent[old:];assert len(got)==count,(post,got)
   expected=[gif_video(post,i) for i in range(1,(4 if post=="314" else count+1))]
   if post=="314":expected.append("https://pbs.twimg.com/media/FixtureNative314.jpg?name=orig")
   assert [x["url"] for x in got]==expected,(post,got,expected)
   assert [x["website"] for x in got if ".mp4" in x["url"]]==["https://x.com/fixture/status/"+post+"/video/"+str(i) for i in range(1,(4 if post=="314" else count+1))],got
   assert m.js("return document.querySelectorAll('video').length===2&&window.lazyActivated===0"),post
   preview=m.js("let p=document.querySelector('.eagle-save-preview.show');return {count:p.querySelectorAll('.eagle-sp-thumb').length,badge:p.querySelector('.eagle-sp-more')?.textContent||'',state:p.dataset.previewState}")
   assert preview["count"]==min(3,count) and preview["badge"]==("+"+str(count-3) if count>3 else ""),preview
   if state=="failed":assert m.js("return Number(getComputedStyle(document.querySelector('.eagle-sp-cross')).opacity)>.95&&Number(getComputedStyle(document.querySelector('.eagle-sp-check')).opacity)<.05")
   if state=="failed":assert any(x in m.js("return document.querySelector('.eagle-sp-announcement')?.textContent||''") for x in ("媒体尚未就绪","原始媒体未全部就绪","媒体未全部就绪")),post
   print("PASS native GIF inventory",post,count,state,flush=True)
   if post=="311":
    old=len(sent);pointer(direct);poll(lambda:m.js("return document.querySelector('.eagle-save-preview.show')?.dataset.previewState==='duplicate'"),10);assert len(sent)==old
    print("PASS five-GIF exact duplicate saves nothing",flush=True)
  m.call("WebDriver:Navigate",{"url":origin+"/?post=315"})
  poll(lambda:m.js("return [...document.querySelectorAll('video')].length===2&&[...document.querySelectorAll('video')].every(v=>v.readyState>=2)"),12)
  poll(lambda:m.js("return !!document.querySelector(arguments[0])",[direct]),10)
  time.sleep(.7)
  old=len(sent);pointer(direct);poll(lambda:len(sent)==old+1,12)
  assert sent[-1]["url"]=="https://pbs.twimg.com/media/FixtureNative315.jpg?name=orig",sent[-1]
  poll(lambda:m.js("return document.querySelector('.eagle-save-preview.show')?.dataset.previewState==='confirmed'"),12)
  pt=m.js("let e=document.querySelector('#quoted [data-testid=tweetText]'),r=e.getBoundingClientRect();if(r.top<0||r.bottom>innerHeight){e.scrollIntoView({block:'center'});r=e.getBoundingClientRect()}return [r.x+r.width/2,r.y+r.height/2]")
  m.call("WebDriver:PerformActions",{"actions":[{"type":"pointer","id":"mouse","parameters":{"pointerType":"mouse"},"actions":[{"type":"pointerMove","duration":0,"origin":"viewport","x":int(pt[0]),"y":int(pt[1])}]}]})
  poll(lambda:m.js("return !!document.querySelector('.eagle-quote-fab.show')"),8)
  old=len(sent);pointer(".eagle-quote-fab");poll(lambda:len(sent)>=old+5,16)
  got=sent[old:];assert [x["url"] for x in got]==[gif_video("995",i) for i in range(1,6)],got
  assert [x["website"] for x in got]==["https://x.com/quoted/status/995/video/"+str(i) for i in range(1,6)],got
  assert m.js("return document.querySelectorAll('video').length===2&&window.lazyActivated===0")
  print("PASS exact quote scope five GIFs, outer click one independent photo",flush=True)
  # Shared wrapper with loaded concrete siblings plus posterless linked
  # lazy tiles. Each exact ordinal remains independent even when offscreen.
  for post,expected_ordinals,state in [("316",[1,2,3,4,5],"confirmed"),("317",[1,2,3],"failed"),("318",[1,2,3,5],"failed"),("319",[1,2],"failed"),("320",[1,2],"failed")]:
   m.call("WebDriver:Navigate",{"url":origin+"/?post="+post})
   poll(lambda:m.js("return document.querySelectorAll('video').length===2&&[...document.querySelectorAll('video')].every(v=>v.readyState>=2)"),12)
   poll(lambda:m.js("return !!document.querySelector(arguments[0])&&!document.querySelector(arguments[0]).classList.contains('eagle-waiting')",[direct]),10)
   time.sleep(.7)
   if post=="317":
    assert m.js("let e=document.querySelector('a[href$=\"/video/5\"] [data-testid=playButton]'),r=e.getBoundingClientRect(),c=document.querySelector('#zero-clip'),q=c.querySelector('[data-testid=playButton]').getBoundingClientRect();return r.width===0&&r.height===0&&c.getBoundingClientRect().width===0&&q.width>0&&q.height>0"),"zero area and zero clipping shell fixtures missing"
   if post=="318":
    rect=m.js("let e=document.querySelector('a[href$=\"/video/5\"] [data-testid=playButton]').getBoundingClientRect(),p=document.querySelector('#gif-gallery').getBoundingClientRect();return [e.width,e.height,e.left-p.right]")
    assert rect[0]>0 and rect[1]>0 and rect[2]>0,rect
   old=len(sent);pointer(direct);poll(lambda:len(sent)>=old+len(expected_ordinals),18)
   poll(lambda:m.js("return document.querySelector('.eagle-save-preview.show')?.dataset.previewState===arguments[0]",[state]),12)
   got=sent[old:]
   assert [x["url"] for x in got]==[gif_video(post,i) for i in expected_ordinals],(post,got)
   assert [x["website"] for x in got]==["https://x.com/fixture/status/"+post+"/video/"+str(i) for i in expected_ordinals],(post,got)
   assert m.js("return document.querySelectorAll('video').length===2&&window.lazyActivated===0"),post
   if state=="failed":
    why=m.js("return document.querySelector('.eagle-sp-announcement')?.textContent||''")
    assert "媒体尚未就绪" in why or "原始媒体未全部就绪" in why,why
    if post in ("319","320"):assert "3" in why,why
    assert m.js("return Number(getComputedStyle(document.querySelector('.eagle-sp-cross')).opacity)>.95&&Number(getComputedStyle(document.querySelector('.eagle-sp-check')).opacity)<.05")
   print("PASS shared-wrapper ordinal/anonymous GIF",post,expected_ordinals,state,flush=True)
  raise SystemExit(0)

 def native_menu(selector="#card #quoted"):
  m.context("content");pointer(selector,button=2);m.context("chrome")
  result=poll(lambda:m.js("let e=[...document.querySelectorAll('menuitem')].find(e=>(e.label||'').includes('保存原帖截图到 Eagle'));return e?.id"),7)
  assert m.js("return ![...document.querySelectorAll('menuitem')].some(e=>(e.label||'').includes('Eagle 收藏设置'))"),"duplicate browser context entry"
  m.js("document.getElementById(arguments[0]).doCommand();document.getElementById('contentAreaContextMenu')?.hidePopup();",[result]);m.context("content")
 if os.environ.get("EAGLE_TEST_API_CAP_ONLY"):
  m.call("WebDriver:Navigate",{"url":origin+"/?post=699"})
  poll(lambda:m.js("return !!document.querySelector('#card .eagle-native-snapshot')"),8)
  old=len(sent);oversize_api_gate.set()
  try:
   native_menu()
   poll(lambda:status_contains("无法读取 Eagle 入库基线"),12)
   poll(lambda:any(x[1]=="/fixtureTrace?cap=response-size" for x in hits),5)
   assert len(sent)==old,"oversized API read produced unsafe write"
  finally:oversize_api_gate.clear()
  native_menu();poll(lambda:len(sent)==old+1,15);poll(lambda:status_contains("快照已入库"),12)
  print("PASS generic 33 MiB JSON response rejected at actual 32 MiB threshold; zero unsafe writes; retry with normal library response confirms",flush=True)
  raise SystemExit(0)
 def media_permission_phase(phase,photo,gif,collage):
  # Test ordinary real user entry points in a fresh tab of the same
  # isolated browser before/after capture grant, not screenshot-only proof.
  prev=m.call("WebDriver:GetWindowHandle");prev=prev.get("value",prev) if isinstance(prev,dict) else prev
  fresh=m.call("WebDriver:NewWindow",{"type":"tab"})["handle"];m.call("WebDriver:SwitchToWindow",{"handle":fresh})
  m.call("WebDriver:Navigate",{"url":origin+"/?post="+photo})
  poll(lambda:m.js("return document.querySelector('#fixture-album img')?.naturalWidth>0"),12)
  poll(lambda:m.js("return !!document.querySelector(arguments[0])",[direct]),8)
  old=len(sent);pointer(direct);poll(lambda:len(sent)==old+1,12)
  poll(lambda:m.js("return document.querySelector('.eagle-save-preview.show')?.dataset.previewState==='confirmed'"),12)
  assert sent[-1]["url"].endswith("?name=orig") and sent[-1]["website"].endswith("/status/"+photo+"/photo/1")
  m.call("WebDriver:Navigate",{"url":origin+"/?post="+gif})
  poll(lambda:m.js("return [...document.querySelectorAll('video')].length===2&&[...document.querySelectorAll('video')].every(v=>v.readyState>=2)"),12)
  poll(lambda:m.js("return !!document.querySelector(arguments[0])&&!document.querySelector(arguments[0]).classList.contains('eagle-waiting')",[direct]),10)
  time.sleep(.7);old=len(sent);pointer(direct);count=4 if gif=="314" else 5
  poll(lambda:len(sent)==old+count,18)
  poll(lambda:m.js("return document.querySelector('.eagle-save-preview.show')?.dataset.previewState==='confirmed'"),12)
  got=sent[old:]
  assert [x["url"] for x in got[:3 if gif=="314" else 5]]==[gif_video(gif,i) for i in range(1,4 if gif=="314" else 6)]
  assert m.js("return window.lazyActivated===0&&document.querySelectorAll('video').length===2")
  m.call("WebDriver:Navigate",{"url":origin+"/?post="+collage})
  count=2 if collage=="503" else 5 if collage=="506" else 7
  poll(lambda:m.js("return [...document.querySelectorAll('#fixture-album img')].filter(i=>i.complete&&i.naturalWidth>0).length===arguments[0]",[count]),15)
  pos=m.js("let r=document.querySelector('#fixture-album img').getBoundingClientRect();return [(r.left+r.right)/2,(r.top+r.bottom)/2]")
  m.call("WebDriver:PerformActions",{"actions":[{"type":"pointer","id":"mouse","parameters":{"pointerType":"mouse"},"actions":[{"type":"pointerMove","duration":0,"origin":"viewport","x":int(pos[0]),"y":int(pos[1])}]}]})
  poll(lambda:m.js("return !!document.querySelector('.eagle-collage-fab.show')"),8);pointer(".eagle-collage-fab")
  poll(lambda:m.js("return !!document.querySelector('.eagle-collage-stage canvas')&&document.querySelector('.eagle-collage-stage canvas').width>1"),8)
  old=len(sent);pointer(".eagle-panel-mask button.eagle-btn.primary")
  try:
   poll(lambda:len(sent)==old+1,15)
   poll(lambda:m.js("return document.querySelector('.eagle-save-preview.show')?.dataset.previewState==='confirmed'"),12)
  except RuntimeError:
   print("fixture collage diagnostics",phase,m.js("return {panel:document.querySelector('.eagle-panel-mask')?.textContent?.slice(0,200),state:document.querySelector('.eagle-save-preview.show')?.dataset.previewState,why:document.querySelector('.eagle-sp-announcement')?.textContent,detached:document.querySelector('.eagle-collage-result')?.textContent}"),hits[-15:],flush=True);raise
  assert sent[-1]["url"].startswith("data:image/png;base64,") and sent[-1]["website"].endswith("/status/"+collage)
  print("PASS permission/media phase",phase,"original photo, complete GIF inventory, original collage PNG all verified receipt",flush=True)
  m.call("WebDriver:SwitchToWindow",{"handle":prev})
 if os.environ.get("EAGLE_TEST_PERSONAL_ONLY"):
  assert required_personal and "<all_urls>" not in manifest.get("optional_host_permissions",[]),"test must use actual personal package"
  # New temporary install, no browser-menu/toolbar/shortcut activation and
  # no options button. Required grant is the browser's installation decision.
  old=len(sent);pointer("#card .eagle-native-snapshot")
  poll(lambda:len(sent)==old+1,15)
  poll(lambda:m.js("return document.querySelector('.eagle-native-toast')?.dataset.nativeState==='receipt'"),12)
  assert sent[-1]["url"].startswith("data:image/png;base64,")
  assert not m.js("return !!document.querySelector('.eagle-native-diagnostic')")
  print("PASS actual personal package: fresh direct camera after browser install grant, no right-click or options",flush=True)
  if os.environ.get("EAGLE_TEST_MEDIA_PERMISSION"):media_permission_phase("personal required", "601","311","503")
  m.context("chrome");url=m.js("return WebExtensionPolicy.getByID(arguments[0]).getURL('options.html')",[manifest["browser_specific_settings"]["gecko"]["id"]]);m.context("content")
  opt=m.call("WebDriver:NewWindow",{"type":"tab"})["handle"];m.call("WebDriver:SwitchToWindow",{"handle":opt});m.call("WebDriver:Navigate",{"url":url})
  poll(lambda:m.js("return document.querySelector('#capture-permission-status').textContent.includes('个人版：浏览器安装已授予')"),8)
  assert m.js("return document.querySelector('#capture-enable').disabled&&document.querySelector('#capture-revoke').disabled")
  # A different origin at the same synthetic loopback server must not
  # receive camera/menu/content scripts or a write despite the broad grant.
  nonx=m.call("WebDriver:NewWindow",{"type":"tab"})["handle"];m.call("WebDriver:SwitchToWindow",{"handle":nonx});m.call("WebDriver:Navigate",{"url":origin.replace("127.0.0.1","localhost")+"/?post=645"})
  time.sleep(.35);old=len(sent);assert m.js("return !document.querySelector('.eagle-native-snapshot')&&typeof EagleAdapter==='undefined'")
  pointer("#card",button=2);m.context("chrome")
  assert not m.js("return [...document.querySelectorAll('menuitem')].some(e=>(e.label||'').includes('保存原帖截图到 Eagle')&&!e.hidden&&getComputedStyle(e).display!=='none')")
  m.js("document.getElementById('contentAreaContextMenu')?.hidePopup()");m.context("content");assert len(sent)==old
  print("PASS personal mode options need no second grant and unrelated origin has no injection/menu or write",flush=True)
  raise SystemExit(0)
 if os.environ.get("EAGLE_TEST_PERMISSION_ONLY"):
  # Fresh installed profile/exact host permission only. The extension has not
  # been invoked through a browser action, context menu or command.
  old=len(sent);cam="#card .eagle-native-snapshot"
  # Synthetic ancestor-width restriction reproduces the reported two-character
  # strip in the old child tooltip. It is not a claim about actual X CSS.
  if os.environ.get("EAGLE_TEST_HINT_CONSTRAINED"):
   m.js("let s=document.createElement('style');s.textContent='.eagle-native-toast .eagle-native-permission-tip {max-width:100% !important;}';document.head.append(s)")
  pointer(cam)
  poll(lambda:m.js("return document.querySelector('.eagle-native-toast')?.dataset.nativeState==='error'"),8)
  assert len(sent)==old,"direct capture unexpectedly accepted before optional grant"
  first=m.js("let t=document.querySelector('.eagle-native-permission-tip'),c=document.querySelector('.eagle-native-toast .eagle-sp-cue');return {tip:t?.textContent,detail:c?.getAttribute('aria-label')||c?.title,hit:getComputedStyle(c).pointerEvents}")
  assert first["tip"] and "右键" in first["tip"] and "扩展选项" in first["tip"] and "Alt+Shift+S" not in first["tip"] and first["hit"]=="auto",first
  print("PASS fresh exact host alone cannot capture; repeatable hint and actionable cross",first,flush=True)
  def hint_geometry():
   return m.js("""let t=document.querySelector('.eagle-native-diagnostic,.eagle-native-permission-tip'),p=document.querySelector('.eagle-native-toast'),r=t.getBoundingClientRect(),q=p.getBoundingClientRect(),s=getComputedStyle(t);let range=document.createRange();range.selectNodeContents(t);let lines=[...range.getClientRects()].filter(x=>x.width>0);return {hint:[r.left,r.top,r.right,r.bottom],card:[q.left,q.top,q.right,q.bottom],rect:[r.width,r.height],viewport:[innerWidth,innerHeight],font:s.fontSize,cssWidth:s.width,maxWidth:s.maxWidth,position:s.position,body:t.parentElement===document.body,text:t.textContent,padding:(parseFloat(s.paddingLeft)||0)+(parseFloat(s.paddingRight)||0),longest:Math.max(0,...lines.map(x=>x.width))}""")
  print("First-use hint geometry",hint_geometry(),flush=True)
  if os.environ.get("EAGLE_TEST_HINT_BASELINE"):
   raise SystemExit(0)
  def assert_hint():
   g=hint_geometry();x,y,r,b=g["hint"];w,h=g["rect"];vw,vh=g["viewport"]
   assert g["body"] and g["position"]=="fixed" and w<=min(238,vw-16)+1 and w-g["longest"]-g["padding"]<22,g
   assert 7<=x<r<=vw-7 and 7<=y<b<=vh-7 and h<=125,g
   assert abs((x+r)/2-vw/2)<1 and g["card"][2]-g["card"][0]<=49,g
   return g
  original_window=m.call("WebDriver:GetWindowRect");wide=assert_hint()
  for window_width in (440,310):
   m.call("WebDriver:SetWindowRect",{"width":window_width,"height":580})
   time.sleep(.3);small=assert_hint();print("PASS portal independently wraps in narrow viewport",small,flush=True)
  m.call("WebDriver:SetWindowRect",{"width":original_window["width"],"height":original_window["height"]});time.sleep(.25);assert_hint()
  def move_to(selector):
   x,y=m.js("let r=document.querySelector(arguments[0]).getBoundingClientRect();return [(r.left+r.right)/2,(r.top+r.bottom)/2]",[selector])
   m.call("WebDriver:PerformActions",{"actions":[{"type":"pointer","id":"mouse","parameters":{"pointerType":"mouse"},"actions":[{"type":"pointerMove","duration":0,"origin":"viewport","x":int(x),"y":int(y)}]}]})
  def escape_diagnostic():
   m.call("WebDriver:PerformActions",{"actions":[{"type":"key","id":"key","actions":[{"type":"keyDown","value":"\ue00c"},{"type":"keyUp","value":"\ue00c"}]}]})
   poll(lambda:m.js("return !document.querySelector('.eagle-native-diagnostic')"),3)
  escape_diagnostic()
  move_to(".eagle-native-toast .eagle-sp-cue");poll(lambda:m.js("return !!document.querySelector('.eagle-native-diagnostic')"),3);assert_hint()
  move_to(".eagle-native-diagnostic");time.sleep(.55);assert_hint()
  move_to("#card [data-testid=tweetText]");poll(lambda:m.js("return !document.querySelector('.eagle-native-diagnostic')"),3)
  m.js("document.querySelector('.eagle-native-toast .eagle-sp-cue').focus()");poll(lambda:m.js("return !!document.querySelector('.eagle-native-diagnostic')"),3);assert_hint()
  escape_diagnostic();m.js("document.querySelector('.eagle-native-toast .eagle-sp-cue').blur()")
  print("PASS hover/focus diagnostic is independently positioned, hoverable and dismissible; no visible second platform title",wide,flush=True)
  # Every fresh permission failure in this document repeats the compact guidance.
  pointer(cam);poll(lambda:m.js("return document.querySelector('.eagle-native-toast')?.dataset.nativeState==='error'"),8)
  poll(lambda:m.js("return !!document.querySelector('.eagle-native-permission-tip')"),6);assert len(sent)==old
  # Native one-level menu really grants activeTab after the first camera error.
  native_menu();poll(lambda:len(sent)==old+1,15)
  poll(lambda:m.js("return document.querySelector('.eagle-native-toast')?.dataset.nativeState==='receipt'"),12)
  print("PASS first genuine menu works after declined camera, receipt",flush=True)
  old=len(sent);pointer(cam);poll(lambda:len(sent)==old+1,15)
  poll(lambda:m.js("return document.querySelector('.eagle-native-toast')?.dataset.nativeState==='receipt'"),12)
  print("PASS same-tab direct camera after native right-click grant",flush=True)
  if os.environ.get("EAGLE_TEST_MEDIA_PERMISSION"):media_permission_phase("before optional grant","601","311","503")
  # The options page is the only code path requesting wider browser access.
  # All of this is in a temporary local-only test profile with mock Eagle.
  m.context("chrome");url=m.js("return WebExtensionPolicy.getByID(arguments[0]).getURL('options.html')",[manifest["browser_specific_settings"]["gecko"]["id"]]);m.context("content")
  opts=m.call("WebDriver:NewWindow",{"type":"tab"})["handle"];m.call("WebDriver:SwitchToWindow",{"handle":opts});m.call("WebDriver:Navigate",{"url":url})
  poll(lambda:m.js("return !document.querySelector('#capture-enable').disabled"),8)
  pointer("#export");poll(lambda:m.js("return document.querySelector('#json').value.startsWith('{')"),5)
  baseline=json.loads(m.js("return document.querySelector('#json').value"))
  assert baseline["schema"]==1 and "optional_host_permissions" not in baseline["values"]
  m.js("document.querySelector('#json').value=JSON.stringify({schema:1,values:{authorTag:'not boolean',catchImage:false}})")
  pointer("#import");poll(lambda:m.js("return document.querySelector('#result').textContent.startsWith('未修改')"),5)
  pointer("#export");assert json.loads(m.js("return document.querySelector('#json').value"))==baseline
  m.js("document.querySelector('#json').value=JSON.stringify({schema:1,values:{authorTag:false,optional_host_permissions:['<all_urls>']}})")
  pointer("#import");poll(lambda:m.js("return document.querySelector('#result').textContent.includes('已导入 1 项')"),5)
  pointer("#export");after=json.loads(m.js("return document.querySelector('#json').value"))
  assert after["values"]=={**baseline["values"],"authorTag":False} and not m.js("return document.querySelector('#capture-enable').disabled"),after
  # Restore the original synthetic setting before the capture test.
  if "authorTag" in baseline["values"]:
   m.js("document.querySelector('#json').value=arguments[0]",[json.dumps(baseline)]);pointer("#import")
  print("PASS options real invalid import atomic, partial import preserved unrelated config, permission never imported",flush=True)
  m.js("document.querySelector('#json').value=JSON.stringify({schema:1,values:{actionLanguage:'en'}})");pointer("#import")
  poll(lambda:m.js("return document.querySelector('#result').textContent.includes('1')"),5)
  english=m.call("WebDriver:NewWindow",{"type":"tab"})["handle"];m.call("WebDriver:SwitchToWindow",{"handle":english});m.call("WebDriver:Navigate",{"url":origin+"/?post=645"})
  poll(lambda:m.js("return !!document.querySelector('#card .eagle-native-snapshot')"),8)
  old=len(sent);pointer(cam);poll(lambda:m.js("return !!document.querySelector('.eagle-native-permission-tip')"),8)
  en=assert_hint();assert "Options" in en["text"] and "Right-click" in en["text"] and len(sent)==old,en
  print("PASS English first-use hint fits content and viewport",en,flush=True)
  m.call("WebDriver:SwitchToWindow",{"handle":opts})
  m.js("document.querySelector('#json').value=JSON.stringify({schema:1,values:{actionLanguage:'zh-CN'}})");pointer("#import")
  poll(lambda:m.js("return document.querySelector('#result').textContent.includes('1')"),5)
  # Test rejection through the page's actual request button and native browser prompt.
  def permission_prompt(allow):
   pointer("#capture-enable");m.context("chrome")
   state=poll(lambda:m.js("""let n=PopupNotifications.getNotification('addon-webext-permissions',gBrowser.selectedBrowser);return n?{id:n.id,message:n.message}:null"""),8)
   print("native optional permission prompt",state,flush=True)
   m.js("""let n=PopupNotifications.getNotification('addon-webext-permissions',gBrowser.selectedBrowser);if(arguments[0])n.mainAction.callback();else n.secondaryActions[0].callback();PopupNotifications.remove(n)""",[allow])
   m.context("content")
  permission_prompt(False);poll(lambda:m.js("return document.querySelector('#capture-permission-result').textContent.includes('未授权')"),8)
  assert not m.js("return document.querySelector('#capture-enable').disabled")
  permission_prompt(True);poll(lambda:m.js("return !document.querySelector('#capture-revoke').disabled"),8)
  assert m.js("return document.querySelector('#capture-permission-status').textContent.includes('已确认长期')")
  # Unlike the original menu-authorized tab, this brand new tab has never
  # received a transient activeTab grant. Direct camera must now work.
  fresh=m.call("WebDriver:NewWindow",{"type":"tab"})["handle"];m.call("WebDriver:SwitchToWindow",{"handle":fresh});m.call("WebDriver:Navigate",{"url":origin+"/?post=645"})
  poll(lambda:m.js("return !!document.querySelector('#card .eagle-native-snapshot')"),8)
  old=len(sent);pointer(cam);poll(lambda:len(sent)==old+1,15)
  poll(lambda:m.js("return document.querySelector('.eagle-native-toast')?.dataset.nativeState==='receipt'"),12)
  print("PASS optional permission from real private options prompt enables first direct camera in new tab",flush=True)
  if os.environ.get("EAGLE_TEST_MEDIA_PERMISSION"):media_permission_phase("after optional grant","602","316","506")
  # The same loopback server under a DIFFERENT origin is outside fixture
  # allowlist and content injection patterns (never visit external sites).
  outside=m.call("WebDriver:NewWindow",{"type":"tab"})["handle"];m.call("WebDriver:SwitchToWindow",{"handle":outside});m.call("WebDriver:Navigate",{"url":origin.replace("127.0.0.1","localhost")+"/?post=645"})
  time.sleep(.35);old=len(sent);assert m.js("return !document.querySelector('.eagle-native-snapshot')&&typeof EagleAdapter==='undefined'")
  pointer("#card",button=2);m.context("chrome")
  assert not m.js("return [...document.querySelectorAll('menuitem')].some(e=>(e.label||'').includes('保存原帖截图到 Eagle')&&!e.hidden&&getComputedStyle(e).display!=='none')")
  m.js("document.getElementById('contentAreaContextMenu')?.hidePopup()");m.context("content");assert len(sent)==old
  print("PASS optional broad grant does not inject UI/menu or submit on a different origin",flush=True)
  # Repeat a temporary developer add-on reload in the same disposable profile;
  # normal browser restart still unloads an unsigned temporary installation.
  m.context("chrome");m.call("Addon:Install",{"path":str(addon),"temporary":True});url=m.js("return WebExtensionPolicy.getByID(arguments[0]).getURL('options.html')",[manifest["browser_specific_settings"]["gecko"]["id"]]);m.context("content")
  opts=m.call("WebDriver:NewWindow",{"type":"tab"})["handle"];m.call("WebDriver:SwitchToWindow",{"handle":opts});m.call("WebDriver:Navigate",{"url":url})
  poll(lambda:m.js("return !document.querySelector('#capture-revoke').disabled"),8)
  rel=m.call("WebDriver:NewWindow",{"type":"tab"})["handle"];m.call("WebDriver:SwitchToWindow",{"handle":rel});m.call("WebDriver:Navigate",{"url":origin+"/?post=645"})
  poll(lambda:m.js("return !!document.querySelector('#card .eagle-native-snapshot')"),8);old=len(sent);pointer(cam);poll(lambda:len(sent)==old+1,15)
  poll(lambda:m.js("return document.querySelector('.eagle-native-toast')?.dataset.nativeState==='receipt'"),12)
  print("PASS optional permission survives developer reinstall/reload within same profile; no new right-click",flush=True)
  # Revocation from actual options without touching existing menu grants.
  m.call("WebDriver:SwitchToWindow",{"handle":opts});pointer("#capture-revoke");poll(lambda:m.js("return !document.querySelector('#capture-enable').disabled"),8)
  revoked=m.call("WebDriver:NewWindow",{"type":"tab"})["handle"];m.call("WebDriver:SwitchToWindow",{"handle":revoked});m.call("WebDriver:Navigate",{"url":origin+"/?post=645"})
  poll(lambda:m.js("return !!document.querySelector('#card .eagle-native-snapshot')"),8)
  if os.environ.get("EAGLE_TEST_MEDIA_PERMISSION"):media_permission_phase("after revoke","603","314","501")
  old=len(sent);pointer(cam)
  poll(lambda:m.js("return document.querySelector('.eagle-native-toast')?.dataset.nativeState==='error'"),8)
  assert len(sent)==old
  native_menu();poll(lambda:len(sent)==old+1,15)
  print("PASS revoke restores transient grant requirement for a fresh tab; right-click still works",flush=True)
  raise SystemExit(0)
 def move(selector):
  pt=m.js("let r=document.querySelector(arguments[0]).getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]",[selector])
  m.call("WebDriver:PerformActions",{"actions":[{"type":"pointer","id":"mouse","parameters":{"pointerType":"mouse"},"actions":[{"type":"pointerMove","duration":0,"origin":"viewport","x":int(pt[0]),"y":int(pt[1])}]}]})
 def test_hover():
  # Real mouse/scroll/recycling checks with a parent album plus a quote.
  # CSS :hover reference represents a native-style control, not X source.
  m.call("WebDriver:Navigate",{"url":origin+"/?post=551"})
  poll(lambda:m.js("return document.querySelector('#quote-image')?.naturalWidth>0&&[...document.querySelectorAll('#fixture-album img')].filter(i=>i.complete&&i.naturalWidth>0).length===2"),15)
  poll(lambda:m.js("return !!document.querySelector(arguments[0])",[direct]),8)
  def shown(kind):return m.js("return !!document.querySelector('.eagle-'+arguments[0]+'-fab.show')",[kind])
  def hidden(kind):
   return m.js("let e=document.querySelector('.eagle-'+arguments[0]+'-fab');return !e||(!e.classList.contains('show')&&getComputedStyle(e).visibility==='hidden'&&getComputedStyle(e).pointerEvents==='none')",[kind])
  move('#quote-image');poll(lambda:shown("quote"),5);assert hidden("collage")
  move('#card [data-testid=tweetText]');assert hidden("quote"),"quote stayed on outer post text"
  move('#quote-text');m.js("window.scrollTo(0,15)");time.sleep(.25);assert hidden("quote")
  m.js("window.scrollTo(0,0)");time.sleep(.2);assert hidden("quote")
  move('#quote-image');poll(lambda:shown("quote"),5)
  m.js("window.scrollTo(0,50)");poll(lambda:hidden("quote"),2);time.sleep(.3);assert hidden("quote")
  m.js("window.scrollTo(0,0)");time.sleep(.3);assert hidden("quote"),"stationary pointer re-armed on scroll return"
  move('#quote-text');poll(lambda:shown("quote"),5)
  # A still-hovered quote button after its target recycles must vanish.
  m.js("document.querySelector('#quoted a').href='https://x.com/quoted/status/992';document.querySelector('#quote-image').parentElement.href='https://x.com/quoted/status/992/photo/1'")
  poll(lambda:hidden("quote"),2);time.sleep(.35);assert hidden("quote")
  move('#quote-image');poll(lambda:shown("quote"),5)
  old=len(sent);pointer('.eagle-quote-fab');poll(lambda:len(sent)==old+1,12)
  assert sent[-1]["website"]=="https://x.com/quoted/status/992/photo/1",sent[-1]
  # A nested scroller cancels reveal even if the card stays below the pointer.
  m.js("let a=document.querySelector('#card'),sc=document.createElement('div');sc.id='fixture-scroll';sc.style.cssText='height:570px;overflow:auto';a.before(sc);sc.append(a);let spacer=document.createElement('div');spacer.style.height='400px';sc.append(spacer)")
  move('#quote-image');poll(lambda:shown("quote"),5)
  m.js("document.querySelector('#fixture-scroll').scrollTop=15");poll(lambda:hidden("quote"),2)
  m.js("document.querySelector('#fixture-scroll').scrollTop=0");time.sleep(.25);assert hidden("quote")
  move('#quote-text');poll(lambda:shown("quote"),5);m.js("document.querySelector('#quoted').remove()");poll(lambda:hidden("quote"),2)
  move('#fixture-album img');poll(lambda:shown("collage"),5)
  assert m.js("return getComputedStyle(document.querySelector('#fixture-edit')).visibility==='visible'") and hidden("quote")
  move('#card [data-testid=tweetText]');assert hidden("collage")
  move('#fixture-album a:nth-of-type(2) img');poll(lambda:shown("collage"),5)
  m.js("document.querySelector('#fixture-scroll').scrollTop=20");poll(lambda:hidden("collage"),2)
  m.js("document.querySelector('#fixture-scroll').scrollTop=0");time.sleep(.25);assert hidden("collage")
  m.js("document.querySelector('#fixture-album').style.minHeight='90px'")
  move('#fixture-album img');poll(lambda:shown("collage"),5)
  # Same post ID and same connected media container; React can remove one
  # or both images in place, not necessarily delete/recycle the outer root.
  m.js("window.secondTile=document.querySelector('#fixture-album a:nth-of-type(2)');window.secondTile.remove()")
  assert m.js("return document.querySelector('#fixture-album').isConnected&&document.querySelectorAll('#fixture-album img').length===1")
  poll(lambda:hidden("collage"),2)
  m.js("document.querySelector('#fixture-album').append(window.secondTile)")
  move('#fixture-album a:nth-of-type(2) img');poll(lambda:shown("collage"),5)
  m.js("window.firstTile=document.querySelector('#fixture-album a:nth-of-type(1)');window.firstTile.remove();window.secondTile.remove()")
  assert m.js("return document.querySelector('#fixture-album').isConnected&&document.querySelectorAll('#fixture-album img').length===0")
  poll(lambda:hidden("collage"),2)
  m.js("document.querySelector('#fixture-album').append(window.firstTile,window.secondTile)")
  move('#fixture-album img');poll(lambda:shown("collage"),5)
  # Still two tiles; a URL/source replacement in place also invalidates the
  # prior hover selection, until a genuine movement finds the fresh album.
  m.js("document.querySelector('#fixture-album a:nth-of-type(2) img').src='https://pbs.twimg.com/media/FixturePreview004.jpg'")
  poll(lambda:hidden("collage"),2)
  time.sleep(.25);assert hidden("collage")
  move('#fixture-album a:nth-of-type(2) img');poll(lambda:shown("collage"),5)
  m.js("document.querySelector('#fixture-album').remove()");poll(lambda:hidden("collage"),2)
  print("PASS same-ID connected collage container 2 to 1, 2 to 0, 2 to 2 URL replacement",flush=True)
  print("PASS real quote and collage pointer/outer-card leave; scrolling cancels stationary marker; exact recycled quote target, removal, nested scroll, new movement",flush=True)
 if os.environ.get("EAGLE_TEST_HOVER_ONLY"):
  test_hover();raise SystemExit(0)
 def test_clip_guard():
  from PIL import Image
  # Outside overflow-hidden carrier, with a painted descendant layout box
  # geometrically on top of the post but provably clipped off-card.
  m.call("WebDriver:Navigate",{"url":origin+"/?post=655"})
  poll(lambda:m.js("return !!document.querySelector('#card .eagle-native-snapshot')"),8)
  proof=m.js("""let a=document.querySelector('#card'),r=a.getBoundingClientRect(),o=document.createElement('div'),c=document.createElement('div');o.id='clip-fixture';o.style.cssText='position:fixed;z-index:9900;pointer-events:none;overflow:hidden;width:24px;height:30px;left:'+(r.right+40)+'px;top:'+(r.top+72)+'px';c.id='clip-child';c.style.cssText='position:absolute;left:'+(-r.width-20)+'px;top:0;width:35px;height:22px;background:#ff00ff';o.append(c);document.body.append(o);let cr=c.getBoundingClientRect(),or=o.getBoundingClientRect();return {card:[r.left,r.right],child:[cr.left,cr.right],carrier:[or.left,or.right]}""")
  assert proof["child"][0]<proof["card"][1] and proof["child"][1]>proof["card"][0] and proof["carrier"][0]>proof["card"][1],proof
  old=len(sent);native_menu()
  if os.environ.get("EAGLE_TEST_CLIP_BASELINE"):
   poll(lambda:status_contains("遮挡"),8);assert len(sent)==old
   print("BASELINE false occlusion from clipped external descendant",proof,flush=True);return
  poll(lambda:len(sent)==old+1,12);poll(lambda:status_contains("快照已入库"),10)
  im=Image.open(io.BytesIO(base64.b64decode(sent[-1]["url"].split(",",1)[1]))).convert("RGB")
  assert (255,0,255) not in {color for count,color in im.getcolors(im.width*im.height)},"clipped foreign pixels captured"
  print("PASS actual clipped external descendant no longer blocks, zero foreign pixels",proof,flush=True)
  # An escaping fixed child (or visible overflow) under the same carrier
  # actually paints onto selected card and must still be refused.
  m.js("""let a=document.querySelector('#card'),r=a.getBoundingClientRect(),c=document.querySelector('#clip-child');c.style.cssText='position:fixed;z-index:9999;pointer-events:none;left:'+(r.left+43)+'px;top:'+(r.top+90)+'px;width:35px;height:22px;background:#ff00ff'""")
  hit=m.js("""let c=document.querySelector('#clip-child'),o=c.parentElement,r=c.getBoundingClientRect();o.style.pointerEvents='auto';c.style.pointerEvents='auto';let hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)?.id;o.style.pointerEvents='none';c.style.pointerEvents='none';return hit""")
  assert hit=="clip-child",hit
  native_menu();poll(lambda:status_contains("遮挡"),8);assert len(sent)==old+1
  m.js("""let o=document.querySelector('#clip-fixture'),c=document.querySelector('#clip-child'),a=document.querySelector('#card'),r=a.getBoundingClientRect();o.style.overflow='visible';c.style.cssText='position:absolute;left:'+(-r.width-20)+'px;top:0;width:35px;height:22px;background:#ff00ff'""")
  native_menu();poll(lambda:status_contains("遮挡"),8);assert len(sent)==old+1
  print("PASS escaping fixed and visible overflow remain genuinely obstructed and produce no write",flush=True)
  m.js("document.querySelector('#clip-fixture').remove()")
  # Known preflight error after the PNG exists must be safely identified,
  # not masked by a generic unconfirmed label, and never submit a write.
  baseline_refuse.set()
  try:
   native_menu();poll(lambda:status_contains("基线"),10);assert len(sent)==old+1
   assert m.js("return document.querySelector('.eagle-native-toast .eagle-sp-cue').getAttribute('aria-label').includes('尚未提交')")
   print("PASS baseline refusal after native PNG identified accurately, zero write",flush=True)
  finally:baseline_refuse.clear()
  native_menu();poll(lambda:len(sent)==old+2,15);poll(lambda:status_contains("快照已入库"),12)
  print("PASS retry after mock Eagle baseline recovers confirms actual receipt",flush=True)
 if os.environ.get("EAGLE_TEST_CLIP_ONLY"):
  test_clip_guard();raise SystemExit(0)
 def test_notice_center(selector=".eagle-save-preview.show"):
  result=m.js("""let p=document.querySelector(arguments[0]),r=p.getBoundingClientRect(),f=p.querySelector('.eagle-sp-footer').getBoundingClientRect(),l=p.querySelector('.eagle-sp-status').getBoundingClientRect(),c=p.querySelector('.eagle-sp-cue').getBoundingClientRect();let tiles=[...p.querySelectorAll('.eagle-sp-thumb,.eagle-sp-more')].map(t=>t.getBoundingClientRect());return {state:p.dataset.previewState,frame:[r.left,r.top,r.right,r.bottom],loader:[(l.left+l.right)/2,(l.top+l.bottom)/2],cue:[(c.left+c.right)/2,(c.top+c.bottom)/2],footer:[(f.left+f.right)/2,(f.top+f.bottom)/2],insets:[Math.min(...tiles.map(t=>t.left))-r.left,r.right-Math.max(...tiles.map(t=>t.right))],topInset:Math.min(...tiles.map(t=>t.top))-r.top,bottomInset:r.bottom-f.bottom,contentBottom:Math.max(...tiles.map(t=>t.bottom),p.querySelector(".eagle-sp-origin")?.getBoundingClientRect().bottom??-Infinity),cueMidpoint:(r.bottom+Math.max(...tiles.map(t=>t.bottom),p.querySelector(".eagle-sp-origin")?.getBoundingClientRect().bottom??-Infinity))/2 }""",[selector])
  assert max(abs(result["loader"][i]-result["cue"][i]) for i in (0,1))<.1,result
  assert abs(result["cue"][0]-result["footer"][0])<.1,result
  assert abs(result["cue"][1]-result["cueMidpoint"])<.15,result
  print("PASS exact vertical cue midpoint",selector,result["state"],result["cue"][1]-result["contentBottom"],result["frame"][3]-result["cue"][1],flush=True)
  assert abs((result["frame"][0]+result["frame"][2])/2-result["cue"][0])<.1,result
  assert abs(result["insets"][0]-result["insets"][1])<=1 and min(result["insets"])>=7.5 and abs(result["topInset"]-8)<.1 and abs(result["bottomInset"]-5)<.1,result
  return result
 def test_snapshot_notice():
  from PIL import Image
  def geom():
   return m.js("""let n=document.querySelector('.eagle-native-toast'),r=n.getBoundingClientRect(),t=n.querySelector('.eagle-sp-thumb').getBoundingClientRect();return {state:n.dataset.nativeState,visual:n.dataset.nativeVisual,previewState:n.dataset.previewState,dpr:devicePixelRatio,center:(r.left+r.right)/2-innerWidth/2,bottom:innerHeight-r.bottom-innerHeight*.05,frame:[r.left,r.top,r.right,r.bottom],thumb:[t.left,t.top,t.right,t.bottom],text:n.textContent,open:!!n.querySelector('.eagle-native-toast-open')}""")
  m.call("WebDriver:Navigate",{"url":origin+"/?post=651"})
  poll(lambda:m.js("return !!document.querySelector('#card .eagle-native-snapshot')"),8);old=len(sent)
  native_menu();poll(lambda:len(sent)==old+1 and len(held)==1,15)
  poll(lambda:m.js("return document.querySelector('.eagle-native-toast')?.dataset.nativeVisual==='pixels'"),8)
  before=geom();cue_before=test_notice_center(".eagle-native-toast");assert before["state"]=="pending" and before["previewState"]=="pending" and not before["open"],before
  assert max(abs(before["center"]),abs(before["bottom"]))<=2,before
  assert m.js("return !document.querySelector('.eagle-native-toast .eagle-native-snapshot-pixels').shadowRoot&&!document.querySelector('.eagle-native-toast img[src^=data]')&&document.querySelector('.eagle-native-toast .eagle-sp-status').textContent===''")
  raw=sent[-1]["url"];image=Image.open(io.BytesIO(base64.b64decode(raw.split(",",1)[1]))).convert("RGB")
  tw=before["thumb"][2]-before["thumb"][0];th=before["thumb"][3]-before["thumb"][1]
  assert abs(tw/th-image.width/image.height)<.02,(before,image.size)
  viewport=m.call("WebDriver:TakeScreenshot",{"full":False});viewport=Image.open(io.BytesIO(base64.b64decode(viewport.get("value") if isinstance(viewport,dict) else viewport))).convert("RGB")
  crop=viewport.crop(tuple(round(v*before["dpr"]) for v in before["thumb"]))
  colors={rgb for count,rgb in crop.getcolors(crop.width*crop.height)}
  assert {(252,252,252),(0,225,161),(255,232,130)}.issubset(colors),(before,colors)
  assert (207,17,0) not in colors and (17,34,204) not in colors
  # Trusted click and actual one-level context menu while the first
  # request is held before HTTP acceptance, then again after acceptance
  # but before its actual library row. Both attempts must leave the
  # first pixel preview/token untouched, and make zero duplicate writes.
  m.js("window.fixtureFirstNativeToast=document.querySelector('.eagle-native-toast');window.fixtureFirstNativePixels=document.querySelector('.eagle-native-snapshot-pixels')")
  def intact():
   return m.js("return document.querySelector('.eagle-native-toast')===window.fixtureFirstNativeToast&&document.querySelector('.eagle-native-snapshot-pixels')===window.fixtureFirstNativePixels&&window.fixtureFirstNativeToast.dataset.nativeState==='pending'") and len(sent)==old+1
  pointer('#card .eagle-native-snapshot');time.sleep(.3);assert intact(),"busy camera discarded first capture"
  native_menu();time.sleep(.3);assert intact(),"busy menu discarded first capture"
  snapshot_submit_gate.set()
  poll(lambda:m.js("return document.querySelector('.eagle-native-toast .eagle-sp-announcement')?.textContent.includes('快照入库中')"),8)
  assert intact()
  pointer('#card .eagle-native-snapshot');time.sleep(.35);assert intact(),"accepted-pending camera discarded first capture"
  native_menu();time.sleep(.35);assert intact(),"accepted-pending menu discarded first capture"
  rows[0:0]=held;held.clear();poll(lambda:m.js("return document.querySelector('.eagle-native-toast')?.dataset.nativeState==='receipt'"),10)
  assert len(sent)==old+1 and m.js("return document.querySelector('.eagle-native-toast')===window.fixtureFirstNativeToast&&document.querySelector('.eagle-native-snapshot-pixels')===window.fixtureFirstNativePixels"),"first true receipt replaced or duplicated"
  print("PASS actual busy and accepted-pending camera/menu duplicates preserve first pixel preview and receipt; exactly one write",flush=True)
  after=geom();cue_after=test_notice_center(".eagle-native-toast");assert cue_before["cue"]==cue_after["cue"];assert after["frame"]==before["frame"] and after["thumb"]==before["thumb"] and after["open"],(before,after)
  assert "快照已入库" in after["text"] and "Root /" not in after["text"] and sent[-1]["name"] not in after["text"]
  assert m.js("return !document.querySelector('.eagle-native-toast').outerHTML.includes('folder-3')&&!document.querySelector('.eagle-native-toast').outerHTML.includes('eagle://item/')&&getComputedStyle(document.querySelector('.eagle-native-toast .eagle-sp-spin')).animationIterationCount==='1'")
  time.sleep(.65);assert m.js("return Number(getComputedStyle(document.querySelector('.eagle-native-toast .eagle-sp-check')).opacity)>.95")
  # Do not invoke the real registered Eagle protocol; untrusted page clicks
  # cannot open it, and no private ID is exposed as href or data attribute.
  m.js("document.querySelector('.eagle-native-toast-open').click()");assert m.js("return location.pathname==='/'")
  print("PASS actual private snapshot visual/receipt same 5% fixed frame, exact PNG payload and no private folder/ID DOM",before,after,flush=True)
  m.call("WebDriver:Navigate",{"url":origin+"/?post=652"});poll(lambda:m.js("return !!document.querySelector('#card .eagle-native-snapshot')"),8)
  old=len(sent);native_menu();poll(lambda:len(sent)==old+1,12);poll(lambda:m.js("return document.querySelector('.eagle-native-toast')?.dataset.nativeState==='error'"),8)
  fail=geom();test_notice_center(".eagle-native-toast");assert fail["previewState"]=="failed" and not fail["open"] and fail["visual"]=="pixels",fail
  assert m.js("return Number(getComputedStyle(document.querySelector('.eagle-native-toast .eagle-sp-cross')).opacity)>.95&&Number(getComputedStyle(document.querySelector('.eagle-native-toast .eagle-sp-check')).opacity)<.05")
  assert m.js("return document.querySelector('.eagle-native-toast .eagle-sp-cue').getAttribute('aria-label').includes('Eagle')")
  print("PASS accepted native capture but Eagle rejects: same thumbnail/cross only, safe failure reason",fail,flush=True)
  # Move modes by real isolated settings panel; only "official" suppresses
  # the web card, "custom" sends no official notification request.
  def set_mode(mode):
   pointer("#card .eagle-gear");poll(lambda:m.js("return !!document.querySelector('.eagle-settings')"),5);pointer('[data-section=organize] summary')
   ref=m.call("WebDriver:FindElement",{"using":"css selector","value":"[data-eagle-setting=notificationMode] option[value='"+mode+"']"})
   # Marionette follows the actual HTML option selection algorithm, dispatching
   # the real change event instead of modifying a cross-world DOM wrapper.
   element=next(iter(ref.get("value",ref).values()))
   m.call("WebDriver:ElementClick",{"id":element})
   assert m.js("return document.querySelector('[data-eagle-setting=notificationMode]').value===arguments[0]",[mode]),m.js("return document.querySelector('[data-eagle-setting=notificationMode]').value")
   m.call("WebDriver:PerformActions",{"actions":[{"type":"key","id":"key","actions":[{"type":"keyDown","value":"\ue00c"},{"type":"keyUp","value":"\ue00c"}]}]});poll(lambda:m.js("return !document.querySelector('.eagle-panel-mask')"),5)
   # Reopen to verify the isolated storage, not just the live select.
   pointer("#card .eagle-gear");poll(lambda:m.js("return !!document.querySelector('.eagle-settings')"),5)
   assert m.js("return document.querySelector('[data-eagle-setting=notificationMode]').value===arguments[0]",[mode]),"notification mode did not persist"
   m.call("WebDriver:PerformActions",{"actions":[{"type":"key","id":"key","actions":[{"type":"keyDown","value":"\ue00c"},{"type":"keyUp","value":"\ue00c"}]}]});poll(lambda:m.js("return !document.querySelector('.eagle-panel-mask')"),5)
  m.call("WebDriver:Navigate",{"url":origin+"/?post=653"});poll(lambda:m.js("return !!document.querySelector('#card .eagle-native-snapshot')"),8);set_mode("official")
  old=len(sent);native_menu();poll(lambda:len(sent)==old+1,12);time.sleep(1.8)
  assert sent[-1]["notification"] is True and m.js("return !document.querySelector('.eagle-native-toast')"),("official-only leaked own notice",sent[-1]["notification"],m.js("return document.querySelector('.eagle-native-toast')?.dataset.nativeState"))
  m.call("WebDriver:Navigate",{"url":origin+"/?post=654"});poll(lambda:m.js("return !!document.querySelector('#card .eagle-native-snapshot')"),8);set_mode("custom")
  old=len(sent);native_menu();poll(lambda:len(sent)==old+1,12);poll(lambda:m.js("return document.querySelector('.eagle-native-toast')?.dataset.nativeState==='receipt'"),10)
  assert sent[-1]["notification"] is False
  print("PASS snapshot modes official-only suppresses preview; custom-only renders without Eagle notification",flush=True)
 if os.environ.get("EAGLE_TEST_SNAPSHOT_NOTICE_ONLY"):
  test_snapshot_notice();raise SystemExit(0)
 def test_inline_preview():
  from PIL import Image
  m.call("WebDriver:Navigate",{"url":origin+"/?post=506"});poll(lambda:m.js("return [...document.querySelectorAll('#fixture-album img')].filter(i=>i.complete&&i.naturalWidth>0).length===5"),15)
  poll(lambda:m.js("return !!document.querySelector(arguments[0])",[direct]),8)
  old=len(sent);cached_reads=len([h for h in hits if h[1]=="/fixture-png"]);pointer(direct)
  poll(lambda:m.js("return document.querySelector('.eagle-save-preview.show')?.querySelectorAll('.eagle-sp-thumb canvas').length===3"),8)
  result=m.js("""let p=document.querySelector('.eagle-save-preview.show'),thumbs=[...p.querySelectorAll('.eagle-sp-thumb')].map(e=>{let r=e.getBoundingClientRect(),c=e.querySelector('canvas');return {rect:[r.left,r.top,r.right,r.bottom],dim:[c.width,c.height]}}),b=p.querySelector('.eagle-sp-more'),r=b.getBoundingClientRect();return {thumbs,badge:[r.left,r.top,r.right,r.bottom],text:b.textContent,dpr:devicePixelRatio}""")
  assert result["text"]=="+2" and len(result["thumbs"])==3,result
  for t in result["thumbs"]:
   assert abs(t["dim"][0]/t["dim"][1]-82/60)<.03,t
  last=result["thumbs"][-1]["rect"];badge=result["badge"]
  assert abs(last[2]-badge[0]-(badge[2]-badge[0])/2)<.3 and badge[2]>last[2],result
  assert all(5.8<=t["rect"][2]-result["thumbs"][i+1]["rect"][0]<=7.2 for i,t in enumerate(result["thumbs"][:-1])),result
  time.sleep(.25) # wait for real opacity transition, not just DOM presence
  raw=m.call("WebDriver:TakeScreenshot",{"full":False});image=Image.open(io.BytesIO(base64.b64decode(raw.get("value") if isinstance(raw,dict) else raw))).convert("RGB")
  colors=[]
  for i,t in enumerate(result["thumbs"][:2]):
   # Inspect this tile's non-overlapped area; later stacked tiles have their
   # own unrelated edge colors and deliberately paint above the right seam.
   rect=list(t["rect"]);rect[2]=min(rect[2],result["thumbs"][i+1]["rect"][0])
   crop=image.crop(tuple(round(x*result["dpr"]) for x in rect));colors.append({rgb for _,rgb in crop.getcolors(crop.width*crop.height)})
  assert (255,0,0) in colors[0] and (255,255,0) not in colors[0],("portrait crop should match inline TOP",result,[(c,c in colors[0]) for c in [(255,0,0),(255,255,0),(0,0,255),(0,255,0)]],m.js("return [...document.querySelectorAll('#fixture-album img')].map(i=>[getComputedStyle(i).objectFit,getComputedStyle(i).objectPosition,i.naturalWidth,i.naturalHeight])"))
  assert any(b>r+90 and b>g+90 for r,g,b in colors[1]) and not any(g>r+90 and g>b+90 for r,g,b in colors[1]),("landscape crop should match inline RIGHT under the intentional seam shadow",result,[(r,g,b) for r,g,b in colors[1] if b>r+90 and b>g+90][:10])
  poll(lambda:len(sent)==old+5 and len(held)==5,15)
  assert len([h for h in hits if h[1]=="/fixture-png"])==cached_reads and all(p["url"].endswith("?name=orig") for p in sent[old:])
  rows[0:0]=list(reversed(held));held.clear();poll(lambda:m.js("return document.querySelector('.eagle-save-preview.show')?.dataset.previewState==='confirmed'"),10)
  print("PASS actual five-media inline rendered cover crop top/right, +2 half over last, slight overlaps, original URLs/no extra fetch",result,flush=True)
 if os.environ.get("EAGLE_TEST_INLINE_ONLY"):
  test_inline_preview();raise SystemExit(0)
 if os.environ.get("EAGLE_TEST_LARGE_BLOB_ONLY"):
  m.call("WebDriver:Navigate",{"url":origin+"/?post=503"})
  poll(lambda:m.js("return [...document.querySelectorAll('#fixture-album img')].filter(i=>i.complete&&i.naturalWidth>0).length===2"),12)
  poll(lambda:m.js("return !!document.querySelector(arguments[0])",[direct]),8)
  point=m.js("let r=document.querySelector('#fixture-album img').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]")
  m.call("WebDriver:PerformActions",{"actions":[{"type":"pointer","id":"mouse","parameters":{"pointerType":"mouse"},"actions":[{"type":"pointerMove","duration":0,"origin":"viewport","x":int(point[0]),"y":int(point[1])}]}]})
  poll(lambda:m.js("return !!document.querySelector('.eagle-collage-fab.show')"),8);pointer(".eagle-collage-fab")
  poll(lambda:m.js("return !!document.querySelector('.eagle-collage-stage canvas')"),8)
  before=len(sent);pointer(".eagle-panel-mask button.eagle-btn.primary")
  expected=os.environ.get("EAGLE_TEST_LARGE_EXPECT","confirmed")
  poll(lambda:m.js("return document.querySelector('.eagle-save-preview.show')?.dataset.previewState===arguments[0]",[expected]),40)
  if expected=="confirmed":
   from PIL import Image
   assert len(sent)==before+1 and sent[-1]["url"].startswith("data:image/png;base64,")
   picture=Image.open(io.BytesIO(base64.b64decode(sent[-1]["url"].split(",",1)[1]))).convert("RGB")
   assert picture.size==(256,64),picture.size
   assert picture.getpixel((5,5))==(30,130,200) and picture.getpixel((250,5))==(220,100,25)
   assert any(x[0]=="large-complete" and x[2]>32*1024*1024 for x in timings),timings
  else:
   assert len(sent)==before,"incomplete collage was saved"
   reason=m.js("return document.querySelector('.eagle-sp-announcement')?.textContent||''")
   if os.environ.get("EAGLE_TEST_LARGE_REASON"):assert os.environ["EAGLE_TEST_LARGE_REASON"] in reason,reason
   if os.environ.get("EAGLE_TEST_LARGE_REDIRECT"):assert not any(h[1]=="/forbidden-fixture" for h in hits)
   print("LIMIT",reason,flush=True)
  print("PASS large original collage fixture",expected,timings,flush=True)
  raise SystemExit(0)
 if os.environ.get("EAGLE_TEST_RECEIPT_WAKE_ONLY"):
  for id in ("601","602","603"):
   m.call("WebDriver:Navigate",{"url":origin+"/?post="+id})
   poll(lambda:m.js("return document.querySelector('#fixture-album img')?.naturalWidth>0"),15)
   poll(lambda:m.js("return !!document.querySelector(arguments[0])",[direct]),8)
   time.sleep(.3)
   before=len(sent);before_reads=sum(h[1]=="/api/item/list" for h in hits);start=time.monotonic();pointer(direct)
   poll(lambda:len(sent)==before+1,10)
   # A fresh library row exists. Fire the same visible-page resume event that
   # normally invokes tickLibraryAndButtons; do not call a test-only save API.
   record=poll(lambda:next((x[2] for x in timings if x[0]=="record" and "/status/"+id+"/photo/" in x[1]),0),8)
   assert m.js("return document.querySelector('.eagle-save-preview.show')?.dataset.previewState==='pending'")
   m.js("document.dispatchEvent(new Event('visibilitychange'))")
   poll(lambda:m.js("return document.querySelector('.eagle-save-preview.show')?.dataset.previewState==='confirmed'"),8)
   displayed=time.monotonic();reads=sum(h[1]=="/api/item/list" for h in hits)-before_reads
   assert sent[-1]["url"].endswith("?name=orig")
   print("RECEIPT_WAKE",id,json.dumps({"click_to_check_ms":round(1000*(displayed-start)),"record_to_check_ms":round(1000*(displayed-record)),"reads_until_check":reads}),flush=True)
  raise SystemExit(0)
 if os.environ.get("EAGLE_TEST_TIMING_ONLY"):
  for id in ("601","602","603","604"):
   m.call("WebDriver:Navigate",{"url":origin+"/?post="+id})
   n=3 if id=="604" else 1
   poll(lambda:m.js("return [...document.querySelectorAll('#fixture-album img')].filter(i=>i.complete&&i.naturalWidth>0).length===arguments[0]",[n]),15)
   poll(lambda:m.js("return !!document.querySelector(arguments[0])",[direct]),8)
   time.sleep(.5)
   start=time.monotonic();before=len(sent);before_metrics=len(v2_read_metrics);pointer(direct)
   poll(lambda:len(sent)==before+n,12)
   poll(lambda:m.js("return document.querySelector('.eagle-save-preview.show')?.dataset.previewState==='confirmed'||document.querySelector('.eagle-save-preview.show .eagle-sp-status')?.textContent.includes('已保存到 Eagle')"),12)
   displayed=time.monotonic()
   trace=[x for x in timings if "/status/"+id+"/photo/" in x[1]]
   first=min(x[2] for x in trace if x[0]=="submit");last=max(x[2] for x in trace if x[0]=="accepted");record=max(x[2] for x in trace if x[0]=="record")
   phase={k:round(v*1000) for k,v in {"click_to_first_submit":first-start,"first_submit_to_last_accept":last-first,"last_accept_to_last_record":record-last,"last_record_to_observed_check":displayed-record,"total":displayed-start}.items()}
   assert len([x for x in trace if x[0]=="mock_original_ready"])==n
   assert all(p["url"].endswith("?name=orig") for p in sent[before:])
   metrics=v2_read_metrics[before_metrics:];phase.update({"listReads":sum(path=="/api/item/list" for path,_ in metrics),"v2ExactReads":sum(path=="/api/v2/item/get" for path,_ in metrics),"itemResponseBytes":sum(size for _,size in metrics)})
   print("TIMING",manifest["version"],id,n,json.dumps(phase),flush=True)
  raise SystemExit(0)
 if os.environ.get("EAGLE_TEST_DEFAULTS_ONLY"):
  pointer("#card .eagle-gear");poll(lambda:m.js("return !!document.querySelector('.eagle-settings')"),5)
  names=["authorFolderEnabled","authorGroupEnabled","authorQuarterEnabled","authorTag"]
  def values():return m.js("return arguments[0].map(k=>document.querySelector('[data-eagle-setting='+k+']').checked)",[names])
  assert values()==[False,False,False,True],values()
  geometry=m.js("return [...document.querySelectorAll('.eagle-settings-group summary')].map(e=>{let r=e.getBoundingClientRect();return [e.textContent,r.width,r.height,e.parentElement.open]})")
  assert [x[0] for x in geometry]==["浏览收藏","通知归档","标签命名","原文备注"] and len({(x[1],x[2]) for x in geometry})==1 and not any(x[3] for x in geometry),geometry
  pointer('[data-section=organize] summary');pointer('[data-eagle-setting=authorGroupEnabled]');pointer('[data-eagle-setting=authorFolderEnabled]');pointer('[data-eagle-setting=authorQuarterEnabled]')
  pointer('[data-section=names] summary');pointer('[data-eagle-setting=authorTag]')
  assert values()==[True,True,True,False],values()
  m.call("WebDriver:Navigate",{"url":origin+"/?post=102"});poll(lambda:m.js("return !!document.querySelector('#card .eagle-gear')"),8)
  pointer("#card .eagle-gear");poll(lambda:m.js("return !!document.querySelector('.eagle-settings')"),5)
  assert values()==[True,True,True,False],values()
  print("PASS fresh unset defaults, four identical closed disclosure headers, stored opt-in/OFF preserved after reload",geometry,flush=True)
  raise SystemExit(0)
 if os.environ.get("EAGLE_COMPARE_SNAPSHOT_ONLY"):
  from PIL import Image
  m.call("WebDriver:Navigate",{"url":origin+"/?post=645"});poll(lambda:m.js("return !!document.querySelector('#card .eagle-native-snapshot')"),8)
  native_menu();poll(lambda:m.js("return document.querySelector('.eagle-native-toast')?.dataset.nativeState==='receipt'"),15);time.sleep(.65)
  info=m.js("let r=document.querySelector('.eagle-native-toast').getBoundingClientRect();return {rect:[r.left,r.top,r.right,r.bottom],dpr:devicePixelRatio,viewport:[innerWidth,innerHeight]}")
  data=m.call("WebDriver:TakeScreenshot",{"full":False});png=base64.b64decode(data.get("value") if isinstance(data,dict) else data)
  target=pathlib.Path(os.environ["EAGLE_COMPARE_OUT"]);target.mkdir(parents=True,exist_ok=True)
  v=manifest["version"];Image.open(io.BytesIO(png)).convert("RGB").crop(tuple(round(x*info["dpr"]) for x in info["rect"])).save(target/("snapshot-"+v+".png"))
  (target/("snapshot-viewport-"+v+".png")).write_bytes(png);(target/("snapshot-metrics-"+v+".json")).write_text(json.dumps(info),encoding="utf8")
  print("PASS real snapshot comparison",v,info,flush=True);raise SystemExit(0)
 if variant:
  from PIL import Image
  compare_id=os.environ.get("EAGLE_COMPARE_POST","501");count=5 if compare_id=="506" else 7
  m.call("WebDriver:Navigate",{"url":origin+"/?post="+compare_id})
  poll(lambda:m.js("return [...document.querySelectorAll('#fixture-album img')].filter(i=>i.complete&&i.naturalWidth>0).length===arguments[0]",[count]),15)
  poll(lambda:m.js("return !!document.querySelector(arguments[0])",[direct]),8)
  pointer(direct)
  poll(lambda:m.js("return document.querySelector('.eagle-save-preview.show')?.querySelectorAll('.eagle-sp-thumb canvas').length===3"),8);time.sleep(.24)
  meta=m.js("""let p=document.querySelector('.eagle-save-preview.show'),r=p.getBoundingClientRect(),ts=[...p.querySelectorAll('.eagle-sp-thumb')].map(e=>{let q=e.getBoundingClientRect(), c=e.querySelector('canvas');return {w:q.width,h:q.height,x:q.x,y:q.y,fit:getComputedStyle(c).objectFit}});return {rect:[r.left,r.top,r.right,r.bottom],dpr:devicePixelRatio,viewport:[innerWidth,innerHeight],thumbs:ts,badge:p.querySelector('.eagle-sp-more').textContent,badgeRect:(()=>{let b=p.querySelector('.eagle-sp-more').getBoundingClientRect();return [b.left,b.top,b.right,b.bottom]})()}""")
  raw=m.call("WebDriver:TakeScreenshot",{"full":False});png=base64.b64decode(raw.get("value") if isinstance(raw,dict) else raw)
  out=pathlib.Path(os.environ.get("EAGLE_COMPARE_OUT",str(tmp)));out.mkdir(parents=True,exist_ok=True)
  Image.open(io.BytesIO(png)).convert("RGB").crop(tuple(round(v*meta["dpr"]) for v in meta["rect"])).save(out/("preview-"+variant+".png"))
  (out/("viewport-"+variant+".png")).write_bytes(png)
  (out/("metrics-"+variant+".json")).write_text(json.dumps(meta,ensure_ascii=False),encoding="utf8")
  if os.environ.get("EAGLE_COMPARE_RECEIPT"):
   poll(lambda:len(held)==count,15);rows[0:0]=list(reversed(held));held.clear()
   poll(lambda:m.js("return document.querySelector('.eagle-save-preview.show')?.dataset.previewState==='confirmed'"),10);time.sleep(.65)
   terminal=m.js("""let p=document.querySelector('.eagle-save-preview.show'),r=p.getBoundingClientRect(),c=p.querySelector('.eagle-sp-cue').getBoundingClientRect();return {rect:[r.left,r.top,r.right,r.bottom],cue:[(c.left+c.right)/2,(c.top+c.bottom)/2],dpr:devicePixelRatio}""")
   assert terminal["rect"]==meta["rect"],(meta,terminal)
   raw=m.call("WebDriver:TakeScreenshot",{"full":False});received=base64.b64decode(raw.get("value") if isinstance(raw,dict) else raw)
   Image.open(io.BytesIO(received)).convert("RGB").crop(tuple(round(v*terminal["dpr"]) for v in terminal["rect"])).save(out/("receipt-"+variant+".png"))
   (out/("receipt-metrics-"+variant+".json")).write_text(json.dumps(terminal),encoding="utf8")
   print("PASS comparison receipt geometry",terminal,flush=True)
  print("PASS actual comparison",variant,meta,flush=True)
  raise SystemExit(0)
 if os.environ.get("EAGLE_TEST_PIXEL_ONLY"):
  from PIL import Image,ImageChops
  import math
  # Exact native post capture vs the browser viewport's actual raster of the
  # same synthetic fine stripe target. No original image resampling.
  m.call("WebDriver:Navigate",{"url":origin+"/?post=645"})
  poll(lambda:m.js("return !!document.querySelector('#card .eagle-native-snapshot')"),8)
  info=m.js("""let a=document.querySelector('#card');a.style.position='relative';let target=document.createElement('div');target.id='sharpness';target.style.cssText='position:absolute;left:120px;top:72px;width:100px;height:32px;background:repeating-linear-gradient(to right,#000 0px,#000 1px,#fff 1px,#fff 2px);';a.append(target);let r=a.getBoundingClientRect(),t=target.getBoundingClientRect();return {card:[r.left,r.top,r.right,r.bottom],target:[t.left,t.top,t.right,t.bottom],dpr:devicePixelRatio,scrollX,scrollY}""")
  raw=m.call("WebDriver:TakeScreenshot",{"full":False});viewport=Image.open(io.BytesIO(base64.b64decode(raw.get("value") if isinstance(raw,dict) else raw))).convert("RGB")
  old=len(sent);native_menu();poll(lambda:len(sent)==old+1,15)
  native=Image.open(io.BytesIO(base64.b64decode(sent[-1]["url"].split(",",1)[1]))).convert("RGB")
  d=info["dpr"];l,t,r,b=info["card"];x,y,xx,yy=info["target"];origin_x=math.ceil(l+info["scrollX"])-info["scrollX"];origin_y=math.ceil(t+info["scrollY"])-info["scrollY"]
  box_a=tuple(round(v*d) for v in (x,y,xx,yy))
  box_b=tuple(round(v*d) for v in (x-origin_x,y-origin_y,xx-origin_x,yy-origin_y))
  a=viewport.crop(box_a);b=native.crop(box_b)
  assert a.size==b.size and ImageChops.difference(a,b).getbbox() is None,(info,viewport.size,native.size,box_a,box_b)
  assert {(0,0,0),(255,255,255)}.issubset({rgb for _,rgb in b.getcolors(b.width*b.height)})
  print("PASS pixel-exact native PNG vs actual viewport raster for fine stripes",info,"viewport",viewport.size,"native",native.size,"patch",b.size,flush=True)
  raise SystemExit(0)
 if os.environ.get("EAGLE_TEST_ZOOM_ONLY"):
  from PIL import Image
  # Device scale is configured only inside this disposable browser profile.
  # The capture itself uses the real trusted native menu, not instrumentation.
  for index,(zoom,height) in enumerate([(1,251.4),(1.1,251.4),(1.25,1251.4),(1.1,2601.4),(1.33,1251.4),(.9,1251.4),(.8,1251.4),(.7,1251.4),(1.5,251.4)]):
   id=str(620+index)
   m.call("WebDriver:Navigate",{"url":origin+"/?post="+id})
   poll(lambda:m.js("return !!document.querySelector('#card .eagle-native-snapshot')"),8)
   m.context("chrome");applied=m.js("let b=gBrowser.selectedBrowser;ZoomManager.setZoomForBrowser(b,arguments[0]);return b.fullZoom",[zoom]);m.context("content")
   assert abs(applied-zoom)<.01,(zoom,applied)
   info=m.js("""let a=document.querySelector('#card');document.body.style.paddingTop='181.6px';a.style.cssText='position:relative;width:353.4px;height:'+arguments[0]+'px;margin-left:20.3px;margin-top:12.3px';let band=document.createElement('div');band.style.cssText='position:absolute;left:17px;bottom:25px;width:130px;height:14px;background:rgb(131,36,201)';a.append(band);window.scrollTo(0,160);let r=a.getBoundingClientRect();return {dpr:devicePixelRatio,rect:[r.left,r.top,r.right,r.bottom],scrollX,scrollY,innerHeight}""",[height])
   old=len(sent);native_menu()
   try:poll(lambda:len(sent)==old+1,15)
   except Exception:print("zoom error",zoom,info,m.js("return document.querySelector('.eagle-native-toast')?.textContent"),flush=True);raise
   import math
   l,t,r,b=info["rect"];sw=info["scrollX"];sy=info["scrollY"];dpr=info["dpr"]
   ew=(math.floor(r+sw)-math.ceil(l+sw))*dpr;eh=(math.floor(b+sy)-math.ceil(t+sy))*dpr
   record=sent[-1];data=base64.b64decode(record["url"].split(",",1)[1]);w,h=struct.unpack(">II",data[16:24])
   colors={rgb:n for n,rgb in Image.open(io.BytesIO(data)).convert("RGB").getcolors(w*h)}
   assert abs(w-ew)<=1 and abs(h-eh)<=1,(zoom,dpr,ew,eh,w,h)
   assert colors.get((207,17,0),0)==0 and colors.get((17,34,204),0)==0 and colors.get((131,36,201),0)>100
   assert record["website"]=="https://x.com/fixture/status/"+id and m.js("return scrollY")==sy
   poll(lambda:status_contains("快照已入库"),10)
   print("PASS native zoom",zoom,"device DPR",dpr,"expected",(round(ew,2),round(eh,2)),"PNG",(w,h),"inside band",colors[(131,36,201)],flush=True)
  print("PASS all nine native zoom/HiDPI/long fractional-rect captures, no adjacent pixels or scroll movement",flush=True)
  raise SystemExit(0)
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
  assert "右键" in denial and "Alt+Shift+S" not in denial,denial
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
 assert "快照已入库" in receipt and "Root / F /" not in receipt and snapshot["name"] not in receipt,receipt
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
 # The old guard refused any visually painted overlapping sibling even behind
 # an opaque card. Browser pixel capture must accept the actual behind-layer
 # case while excluding its distinct magenta pixels.
 m.js("window.scrollTo(0,200);let a=document.querySelector('#card');a.style.position='relative';a.style.zIndex='1';let r=a.getBoundingClientRect();let b=document.createElement('div');b.id='behind';b.style.cssText='position:absolute;z-index:0;background:#f0f;width:160px;height:110px;left:'+(r.left+50)+'px;top:'+(r.top+scrollY+40)+'px';document.body.insertBefore(b,a)")
 native_menu();poll(lambda:len(sent)==baseline+4,12)
 behind=colors_of(base64.b64decode(sent[-1]["url"].split(",",1)[1]));assert behind.get((255,0,255),0)==0
 poll(lambda:status_contains("快照已入库"),10)
 print("PASS painted sibling behind actual card no longer blocks; no sibling pixels",flush=True)
 # Real X may keep an empty transparent tooltip wrapper mounted while its
 # child fades or is hidden. The old role-only rectangle loop emitted the
 # user's exact "原帖有浮层遮挡" even though this wrapper paints no pixels.
 m.js("let a=document.querySelector('#card'),r=a.getBoundingClientRect(),e=document.createElement('div');e.id='transparent-native-tip';e.setAttribute('role','tooltip');e.style.cssText='position:fixed;z-index:9999;pointer-events:none;background:transparent;width:160px;height:35px;left:'+(r.left+55)+'px;top:'+(r.top+130)+'px';e.innerHTML='<span style=\"visibility:hidden;background:#0ff\">Not visible</span>';document.body.append(e)")
 native_menu();poll(lambda:len(sent)==baseline+5,12)
 transparent=colors_of(base64.b64decode(sent[-1]["url"].split(",",1)[1]));assert transparent.get((0,255,255),0)==0
 poll(lambda:status_contains("快照已入库"),10)
 # Identical wrapper with painted content must still be rejected.
 m.js("let e=document.querySelector('#transparent-native-tip');e.firstElementChild.style.visibility='visible'")
 native_menu();poll(lambda:m.js("return document.querySelector('.eagle-native-toast')?.dataset.nativeState==='error'"),6);assert len(sent)==baseline+5
 print("PASS transparent role=tooltip wrapper accepted; its now-visible pointer-none child rejected",flush=True)
 # Foreign content behind a translucent post is not a harmless background:
 # it can appear in the actual native pixels even though hit order is behind.
 m.js("document.querySelector('#transparent-native-tip').remove();document.querySelector('#behind').textContent='Foreign text';document.querySelector('#card').style.opacity='.5'")
 native_menu();poll(lambda:m.js("return document.querySelector('.eagle-native-toast')?.dataset.nativeState==='error'"),6);assert len(sent)==baseline+5
 print("PASS behind-card foreign text with translucent selected card refused",flush=True)
 # CSS grid order can paint an earlier DOM sibling above the card despite
 # pointer-events:none and its plain solid background. DOM order is not proof.
 hit=m.js("""let a=document.querySelector('#card'),b=document.querySelector('#behind'),host=document.createElement('div');host.style.cssText='display:grid;grid-template:250px / 352px;margin:12px 20px';document.body.insertBefore(host,b);host.append(b,a);a.style.cssText='grid-area:1/1;margin:0;position:static;z-index:auto;opacity:1';b.textContent='';b.style.cssText='grid-area:1/1;order:1;pointer-events:auto;background:#f0f;width:352px;height:250px';let r=a.getBoundingClientRect(),top=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);b.style.pointerEvents='none';return top?.id""")
 assert hit=="behind",hit
 native_menu();poll(lambda:m.js("return document.querySelector('.eagle-native-toast')?.dataset.nativeState==='error'"),6);assert len(sent)==baseline+5
 print("PASS earlier grid-order pointer-events:none foreground sibling refused",flush=True)
 # Actual MAIN/ISOLATED subscription, early Fetch + loaded blob VideoElement.
 # The URL accepted by the loopback mock must be the original highest-quality
 # MP4 from the exact GraphQL post, not the browser blob or poster.
 m.call("WebDriver:Navigate",{"url":origin+"/?post=301"})
 poll(lambda:m.js("return document.querySelector('#fixture-player')?.readyState>=2"),12)
 try:poll(lambda:m.js("let b=document.querySelector(arguments[0]);return b&&!b.classList.contains('eagle-waiting')",[direct]),10)
 except Exception:print("video state",m.js("return [document.querySelector(arguments[0])?.outerHTML,document.querySelector('#fixture-player')?.readyState]",[direct]),flush=True);raise
 # Disable the prior ask-category toggle through actual trusted settings UI.
 pointer("#card .eagle-gear");poll(lambda:m.js("return !!document.querySelector('[data-eagle-setting=askCategory]')"),6)
 m.js("document.querySelector('[data-section=organize]').open=true")
 if m.js("return document.querySelector('[data-eagle-setting=askCategory]').checked"):pointer('[data-eagle-setting=askCategory]')
 assert not m.js("return !!document.querySelector('[data-eagle-setting=askCategory]').checked")
 assert m.js("return !document.querySelector('.eagle-native-quick,.eagle-snapshot-action')")
 labels=m.js("return [...document.querySelectorAll('.eagle-settings-group summary')].map(n=>n.textContent)")
 assert labels==["浏览收藏","通知归档","标签命名","原文备注"],labels
 pointer("[data-section=capture] summary")
 groups=m.js("return Object.fromEntries([...document.querySelectorAll('[data-eagle-setting]')].map(e=>[e.dataset.eagleSetting,e.closest('details')?.dataset.section]))")
 assert groups["showNativeScreenshotIcon"]=="capture" and groups["notificationMode"]=="organize" and groups["authorTag"]=="names" and groups["originalAndTranslation"]=="notes"
 colors=m.js("return [...document.querySelectorAll('.eagle-settings-group')].map(n=>getComputedStyle(n).backgroundColor)")
 assert len(set(colors))==4 and all(c!="rgba(0, 0, 0, 0)" for c in colors),colors
 # Existing dark theme is still explicitly controlled. Four distinct tints,
 # not replaced by dark defaults; return to light for the user's test run.
 pointer('[data-eagle-setting=darkMode]')
 darkcolors=m.js("return [...document.querySelectorAll('.eagle-settings-group')].map(n=>getComputedStyle(n).backgroundColor)")
 assert len(set(darkcolors))==4 and all(a!=b for a,b in zip(colors,darkcolors)),darkcolors
 pointer('[data-eagle-setting=darkMode]')
 assert m.js("return document.querySelector('[data-eagle-setting=showNativeScreenshotIcon]')?.checked===true&&!document.querySelector('[data-eagle-setting=showSavePostIcon]')")
 pointer('[data-eagle-setting=showNativeScreenshotIcon]')
 poll(lambda:m.js("return getComputedStyle(document.querySelector('.eagle-native-snapshot')).display==='none'&&getComputedStyle(document.querySelector(arguments[0])).display!=='none'",[direct]),5)
 m.call("WebDriver:PerformActions",{"actions":[{"type":"key","id":"key","actions":[{"type":"keyDown","value":"\ue00c"},{"type":"keyUp","value":"\ue00c"}]}]})
 poll(lambda:m.js("return !document.querySelector('.eagle-panel-mask')"),5)
 old=len(sent);native_menu();poll(lambda:len(sent)==old+1,15)
 assert sent[-1]["url"].startswith("data:image/png;base64,")
 poll(lambda:status_contains("快照已入库"),10)
 toast=m.js("let r=document.querySelector('.eagle-native-toast').getBoundingClientRect();return [(r.left+r.right)/2-innerWidth/2,innerHeight-r.bottom-innerHeight*.05]")
 assert max(map(abs,toast))<=2,toast
 pointer("#card .eagle-gear");poll(lambda:m.js("return !!document.querySelector('[data-eagle-setting=showNativeScreenshotIcon]')"),6)
 assert not m.js("return document.querySelector('[data-eagle-setting=showNativeScreenshotIcon]').checked")
 pointer("[data-section=capture] summary")
 pointer('[data-eagle-setting=showNativeScreenshotIcon]')
 poll(lambda:m.js("return getComputedStyle(document.querySelector('.eagle-native-snapshot')).display!=='none'"),5)
 m.call("WebDriver:PerformActions",{"actions":[{"type":"key","id":"key","actions":[{"type":"keyDown","value":"\ue00c"},{"type":"keyUp","value":"\ue00c"}]}]})
 poll(lambda:m.js("return !document.querySelector('.eagle-panel-mask')"),5)
 print("PASS four tinted settings groups light/dark, stale media-off ignored, camera-only switch and right-click capture, centered receipt",flush=True)
 old=len(sent);pointer(direct);poll(lambda:len(sent)==old+1,14)
 assert sent[-1]["url"]==video_url("301") and sent[-1]["website"]=="https://x.com/fixture/status/301/video/1",sent[-1]
 print("PASS real loaded blob video, page Fetch metadata, exact best MP4 import",flush=True)
 # Lazy poster-only player remains waiting before XHR, then is saveable
 # without starting playback or submitting its cached thumbnail.
 m.call("WebDriver:Navigate",{"url":origin+"/?post=302"})
 poll(lambda:m.js("return document.querySelector(arguments[0])?.classList.contains('eagle-waiting')",[direct]),10)
 assert m.js("return !document.querySelector('video')")
 old=len(sent);pointer("#load-meta")
 poll(lambda:m.js("let b=document.querySelector(arguments[0]);return b&&!b.classList.contains('eagle-waiting')",[direct]),10)
 pointer(direct);poll(lambda:len(sent)==old+1,14)
 assert sent[-1]["url"]==video_url("302") and sent[-1]["website"]=="https://x.com/fixture/status/302/video/1",sent[-1]
 print("PASS lazy video without playback resolves via XHR; original MP4 only",flush=True)
 m.call("WebDriver:Navigate",{"url":origin+"/?post=303"})
 poll(lambda:m.js("return document.querySelector(arguments[0])?.classList.contains('eagle-waiting')",[direct]),10)
 time.sleep(1.2);old=len(sent);pointer(direct);time.sleep(.6)
 assert len(sent)==old and m.js("return document.querySelector('[data-testid=mediaWarning]')?.getClientRects().length>0")
 print("PASS visible content warning still blocks video import even with metadata",flush=True)
 # Partial metadata narrowed to one video is not authoritative identity for
 # a posterless player. Conversely, a complete single-video post with one
 # visible player is safe; multiple players or conflicting IDs are not.
 for id,ready in [("304",False),("305",True),("306",False),("307",True),("308",False)]:
  m.call("WebDriver:Navigate",{"url":origin+"/?post="+id})
  poll(lambda:m.js("return document.querySelector('#fixture-player')?.readyState>=2"),12)
  poll(lambda:m.js("return !!document.querySelector(arguments[0])",[direct]),8);time.sleep(1.2)
  pending=m.js("return document.querySelector(arguments[0])?.classList.contains('eagle-waiting')",[direct])
  assert pending is not ready,(id,ready,pending)
  old=len(sent);pointer(direct)
  if ready:
   poll(lambda:len(sent)==old+1,14)
   assert sent[-1]["url"]==video_url(id) and sent[-1]["website"]=="https://x.com/fixture/status/"+id+"/video/1",sent[-1]
  else:
   time.sleep(.6);assert len(sent)==old,id
 print("PASS partial posterless singleton rejected; complete unique posterless and partial exact poster accepted; multiple players or conflicting poster rejected",flush=True)
 # Compare the synthetic geometry against the native dimensions measured in
 # actual X: timeline compact adjacent centers, detail separate count groups.
 for view in ("timeline","detail"):
  m.call("WebDriver:Navigate",{"url":origin+"/?post=401&layout="+view})
  poll(lambda:m.js("return !!document.querySelector('#card .eagle-gear')"),8)
  time.sleep(.45)
  geometry=m.js("""let row=document.querySelector('#native-row'),center=b=>{let r=b.querySelector('svg').getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]},
  share=row.querySelector('[data-engagement-action=share]'),bookmark=row.querySelector('[data-engagement-action=bookmark]'),buttons=[...row.querySelectorAll('.eagle-bar-btn')],c=[center(share),...buttons.map(center)],rr=row.getBoundingClientRect();return {pitch:c.slice(1).map((v,i)=>v[0]-c[i][0]),y:c.map(v=>v[1]),nativePitch:center(share)[0]-center(bookmark)[0],right:Math.max(...buttons.map(b=>b.getBoundingClientRect().right))-rr.right,slots:buttons.map(b=>b.getBoundingClientRect().width)}""")
  print(view,"native and own geometry",geometry,flush=True)
  assert max(geometry["pitch"])-min(geometry["pitch"])<3 and max(geometry["y"])-min(geometry["y"])<=1.5,geometry
  assert geometry["right"]<=1 and min(geometry["slots"])>=24,geometry
  if view=="timeline":assert abs(sum(geometry["pitch"])/3-geometry["nativePitch"])<2,geometry
  else:assert all(31<=v<=39 for v in geometry["pitch"]),geometry
  # Real X timeline ring is 34.75 around SVG18.75; detail fixture uses
  # observed adaptive +16px (38.5 around SVG22.5). Compare actual rendered
  # disks, not action slot size: preserve prior glyph pitch.
  for theme,base in [("light",(252,252,252)),("dark",(21,32,43))]:
   m.js("document.querySelector('#card').style.backgroundColor=arguments[0]",["rgb("+",".join(map(str,base))+")"])
   move('[data-engagement-action=share]');time.sleep(.4)
   native=m.js("""let b=document.querySelector('[data-engagement-action=share]'),d=b.querySelector('.fixture-native-disk'),r=d.getBoundingClientRect(),g=b.querySelector('svg').getBoundingClientRect();return {diam:r.width,bg:getComputedStyle(d).backgroundColor,dx:r.left+r.width/2-g.left-g.width/2,dy:r.top+r.height/2-g.top-g.height/2}""")
   move('#card .eagle-gear');time.sleep(.3)
   own=m.js("""let b=document.querySelector('#card .eagle-gear'),r=b.getBoundingClientRect(),g=b.querySelector('svg').getBoundingClientRect(),c=getComputedStyle(b,'::before'),m=new DOMMatrixReadOnly(c.transform),w=parseFloat(c.width),h=parseFloat(c.height),cx=r.left+parseFloat(c.left)+m.e+w/2,cy=r.top+parseFloat(c.top)+m.f+h/2;return {diam:w,h,bg:c.backgroundColor,dx:cx-g.left-g.width/2,dy:cy-g.top-g.height/2,sample:[cx+w/2-3,cy]}""")
   assert abs(native["diam"]-own["diam"])<.1 and abs(own["diam"]-own["h"])<.1 and max(abs(own["dx"]),abs(own["dy"]))<.6,(native,own)
   assert native["bg"]=="rgba(29, 155, 240, 0.1)" and own["bg"]==native["bg"],(native,own)
   shot=m.call("WebDriver:TakeScreenshot",{"full":False});raw=base64.b64decode(shot.get("value") if isinstance(shot,dict) else shot)
   pixel=Image.open(io.BytesIO(raw)).convert("RGB").getpixel(tuple(round(x) for x in own["sample"]));expected=tuple(round(.9*x+.1*y) for x,y in zip(base,(29,155,240)))
   assert max(abs(x-y) for x,y in zip(pixel,expected))<=4,(theme,pixel,expected,own)
   print("PASS actual hover disk diameter, center and raster tint",view,theme,native,own,pixel,flush=True)
  m.js("document.querySelector('#card').style.backgroundColor=''")
  if view=="timeline":
   move('[data-engagement-action=bookmark]');poll(lambda:m.js("return !!document.querySelector('#fixture-native-tip')"),5);time.sleep(.85)
   move('#card .eagle-gear')
   poll(lambda:m.js("return document.querySelector('.eagle-tip-bubble')?.classList.contains('show')"),5)
   measured=m.js("""let b=document.querySelector('.eagle-tip-bubble'),r=b.getBoundingClientRect(),c=getComputedStyle(b),range=document.createRange();range.selectNodeContents(b);let t=range.getBoundingClientRect();return {fg:c.color,bg:c.backgroundColor,font:c.fontSize,h:r.height,w:r.width,tw:t.width,th:t.height,pad:parseFloat(c.paddingLeft)}""")
   assert measured["bg"]=="rgb(49, 48, 48)" and measured["font"]=="10.5px",measured
   assert measured["w"]>=measured["tw"]+2*measured["pad"]-1 and measured["h"]>=measured["th"],measured
   print("PASS delayed non-role native tooltip style actually sampled, localized text fits",measured,flush=True)
  m.js("document.querySelector('#card').style.width='292px'")
  time.sleep(.35)
  narrow=m.js("let row=document.querySelector('#native-row').getBoundingClientRect();return Math.max(...[...document.querySelectorAll('#native-row .eagle-bar-btn')].map(b=>b.getBoundingClientRect().right))-row.right")
  assert narrow<=2,(view,narrow)
 print("PASS timeline and detail glyph pitch, center alignment, 596/292px card no overflow",flush=True)
 test_hover()
 m.call("WebDriver:Navigate",{"url":origin+"/?post=501"})
 try:poll(lambda:m.js("return [...document.querySelectorAll('#fixture-album img')].filter(i=>i.complete&&i.naturalWidth>0).length===7"),15)
 except Exception:print("decoded fixture",m.js("return [document.body.dataset.fixtureError,[...document.querySelectorAll('#fixture-album img')].map(i=>[i.currentSrc,i.naturalWidth])]"),flush=True);raise
 assert m.js("return [...document.querySelectorAll('#fixture-album img')].every(i=>i.currentSrc.startsWith('https://pbs.twimg.com/media/FixturePreview'))")
 poll(lambda:m.js("return !!document.querySelector(arguments[0])",[direct]),8)
 cached_reads=len([h for h in hits if h[1]=="/fixture-png"])
 old=len(sent);pointer(direct)
 poll(lambda:m.js("return document.querySelector('.eagle-save-preview.show')?.querySelectorAll('.eagle-sp-thumb canvas').length===3"),8)
 time.sleep(.2)
 def preview_geometry():
  return m.js("""let p=document.querySelector('.eagle-save-preview.show'),r=p.getBoundingClientRect(),thumbs=[...p.querySelectorAll('.eagle-sp-thumb')].map(e=>{let a=e.getBoundingClientRect(),c=e.querySelector('canvas');return {rect:[a.left,a.top,a.right,a.bottom],dim:[c.width,c.height],fit:getComputedStyle(c).objectFit,mediaRect:[c.getBoundingClientRect().width,c.getBoundingClientRect().height]}}),more=p.querySelector('.eagle-sp-more'),mr=more.getBoundingClientRect();return {center:(r.left+r.right)/2-innerWidth/2,bottom:innerHeight-r.bottom-innerHeight*.05,thumbs,more:[mr.left,mr.top,mr.right,mr.bottom],moreText:more.textContent,frame:[r.width,r.height],dpr:devicePixelRatio,viewport:[innerWidth,innerHeight]}""")
 geo=preview_geometry();assert max(abs(geo["center"]),abs(geo["bottom"]))<=2 and geo["moreText"]=="+4" and len(geo["thumbs"])==3,geo
 assert all(t["fit"]=="contain" for t in geo["thumbs"])
 for t in geo["thumbs"]:
  w=t["rect"][2]-t["rect"][0];h=t["rect"][3]-t["rect"][1];ratio=t["dim"][0]/t["dim"][1]
  assert abs(w/h-ratio)<.01 and abs(w-t["mediaRect"][0])<.2 and abs(h-t["mediaRect"][1])<.2,t
 assert geo["thumbs"][0]["rect"][2]-geo["thumbs"][0]["rect"][0]<geo["thumbs"][0]["rect"][3]-geo["thumbs"][0]["rect"][1]

 boxes=[t["rect"] for t in geo["thumbs"]];badge=geo["more"]
 assert all(0<boxes[i][2]-boxes[i+1][0]<=min(7.2,(boxes[i][2]-boxes[i][0])*.18+.2,(boxes[i+1][2]-boxes[i+1][0])*.18+.2) for i in range(len(boxes)-1)),geo
 assert boxes[0][2]<boxes[2][0],geo # never cover non-adjacent tile
 assert abs(boxes[-1][2]-badge[0]-(badge[2]-badge[0])/2)<.3 and badge[2]>boxes[-1][2],geo
 assert badge[0]>=boxes[-2][2],geo

 # Assert visible browser pixels, not merely CSS declarations or canvas source.
 screenshot=m.call("WebDriver:TakeScreenshot",{"full":False})
 shot=base64.b64decode(screenshot.get("value") if isinstance(screenshot,dict) else screenshot)
 im=Image.open(io.BytesIO(shot)).convert("RGB")
 edge_colors={(255,0,0),(255,255,0),(0,255,0),(0,0,255)}
 for i,t in enumerate(geo["thumbs"]):
  crop=im.crop(tuple(round(x*geo["dpr"]) for x in t["rect"]));visible={rgb for count,rgb in crop.getcolors(crop.width*crop.height) if count>=1}
  # Intentional stacking covers part of a trailing edge, not the input
  # image or its aspect. The top/bottom remain real pixels; the final
  # tile's large side stripes remain visible above/below its count badge.
  required={(255,0,0),(255,255,0)}
  if i==2:required|={(0,255,0),(0,0,255)}
  assert required.issubset(visible),(t,required-visible)
 (tmp/"synthetic-preview-uncropped.png").write_bytes(shot)
 # Hover our own gear at a position where its normal tooltip would overlap
 # the centered preview. Keep it outside, or suppress until a side is free.
 m.js("let g=document.querySelector('#card .eagle-gear'),r=document.querySelector('.eagle-save-preview.show').getBoundingClientRect();g.style.cssText='position:fixed;left:'+(r.left+r.width/2-12)+'px;top:'+(r.top-18)+'px;z-index:2147483550'")
 move('#card .eagle-gear');time.sleep(.3)
 no_overlap=m.js("""let tip=document.querySelector('.eagle-tip-bubble.show'),box=document.querySelector('.eagle-save-preview.show');if(!tip||!box)return true;let a=tip.getBoundingClientRect(),b=box.getBoundingClientRect();return !(a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top)""")
 assert no_overlap,"own tooltip overlaps the fixed status"
 m.js("document.querySelector('#card .eagle-gear').removeAttribute('style')")

 # Fixed card remains centered on scrolling; it does not follow anchor.
 m.js("window.scrollTo(0,300)");time.sleep(.15);scrolled=preview_geometry()
 assert max(abs(scrolled["center"]),abs(scrolled["bottom"]))<=2,scrolled
 # Responsive while waiting; same viewport after restoring for state comparison.
 original_window=m.call("WebDriver:GetWindowRect")
 m.call("WebDriver:SetWindowRect",{"width":440,"height":580});time.sleep(.45)
 narrow_preview=preview_geometry()
 assert len(narrow_preview["thumbs"])==3 and narrow_preview["moreText"]=="+4" and max(abs(narrow_preview["center"]),abs(narrow_preview["bottom"]))<=2,narrow_preview
 assert all(0<=t["rect"][0]<t["rect"][2]<=narrow_preview["viewport"][0] for t in narrow_preview["thumbs"]),narrow_preview
 m.call("WebDriver:SetWindowRect",{"width":original_window["width"],"height":original_window["height"]});time.sleep(.45)
 poll(lambda:len(sent)==old+7 and len(held)==7,17)
 assert len(held)==7 and m.js("return document.querySelector('.eagle-save-preview.show')?.dataset.previewState==='pending'"),"HTTP acceptance prematurely marked success"
 assert m.js("return getComputedStyle(document.querySelector('.eagle-sp-status'),'::after').animationName==='eagle-quiet-progress'")
 pending_geo=preview_geometry()
 pending_cue=test_notice_center()
 # Long origin attribution (e.g. from @) may ellipsize but cannot stretch
 # the dark card after the final badge. This modifies fixture DOM only.
 m.js("let p=document.querySelector('.eagle-save-preview.show'),t=p.querySelector('.eagle-sp-origin');if(!t){t=document.createElement('div');t.className='eagle-sp-label eagle-sp-origin';p.insertBefore(t,p.querySelector('.eagle-sp-footer'))}t.textContent='Fixture source '.repeat(50)")
 assert test_notice_center()["frame"][2]-test_notice_center()["frame"][0]==pending_cue["frame"][2]-pending_cue["frame"][0]
 m.js("document.querySelector('.eagle-save-preview.show .eagle-sp-origin').textContent='From @fixture'")
 # A real narrow tile must not be hidden by the status/attribution.
 pending_geo=preview_geometry();pending_cue=test_notice_center()
 assert m.js("return getComputedStyle(document.querySelector('.eagle-sp-cue')).visibility==='hidden'")
 rows[0:0]=list(reversed(held));held.clear()
 poll(lambda:m.js("return document.querySelector('.eagle-save-preview.show')?.dataset.previewState==='confirmed'"),10)
 assert m.js("return document.querySelector('.eagle-save-preview .eagle-sp-status').textContent===''&&document.querySelector('.eagle-sp-announcement').textContent.includes('已保存')")
 assert m.js("return getComputedStyle(document.querySelector('.eagle-sp-spin')).animationIterationCount==='1'")
 confirmed_geo=preview_geometry();confirmed_cue=test_notice_center();assert confirmed_cue["cue"]==pending_cue["cue"],(pending_cue,confirmed_cue)
 assert pending_geo["thumbs"]==confirmed_geo["thumbs"] and pending_geo["more"]==confirmed_geo["more"] and pending_geo["moreText"]==confirmed_geo["moreText"] and pending_geo["frame"]==confirmed_geo["frame"],(pending_geo,confirmed_geo)
 assert max(abs(pending_geo[k]-confirmed_geo[k]) for k in ("center","bottom"))<=.1,(pending_geo,confirmed_geo)
 time.sleep(.65)
 assert m.js("return Number(getComputedStyle(document.querySelector('.eagle-sp-check')).opacity)>.95&&Number(getComputedStyle(document.querySelector('.eagle-sp-spin')).opacity)<.05")
 print("PASS accepted seven imports stayed pending until seven real receipts; once-spin then tick, identical thumbnails/+4 and fixed frame, no visible status text",flush=True)
 assert all(p["url"].endswith("?name=orig") and p["website"].startswith("https://x.com/fixture/status/501/photo/") for p in sent[old:])
 assert len([h for h in hits if h[1]=="/fixture-png"])==cached_reads,"preview initiated extra thumbnail fetch"
 print("PASS actual fixed bottom 5% preview three exact aspect containers, half-perched +4, bounded slight stacking, complete aspect, original imports unchanged, no preview fetch",geo,flush=True)
 m.js("window.scrollTo(0,0)");time.sleep(.4)
 move('#fixture-album img');poll(lambda:m.js("return !!document.querySelector('.eagle-collage-fab.show')"),5);pointer('.eagle-collage-fab')
 poll(lambda:m.js("return !!document.querySelector('.eagle-collage-stage canvas')&&document.querySelector('.eagle-collage-stage canvas').width>1"),8)
 # Shrink only the disposable browser viewport while its collage is open.
 m.call("WebDriver:SetWindowRect",{"width":440,"height":580});time.sleep(.4)
 for layout in ("row","col"):
  pointer('.eagle-collage-mode[data-layout='+layout+']');m.js("document.querySelector('.eagle-collage-stage canvas').scrollIntoView({block:'center'})");time.sleep(.2)
  card=m.js("""let c=document.querySelector('.eagle-collage-stage canvas'),stage=c.parentElement,r=c.getBoundingClientRect(),s=stage.getBoundingClientRect(),f=getComputedStyle(c);return {dim:[c.width,c.height],r:[r.left,r.top,r.right,r.bottom],stage:[s.left,s.top,s.right,s.bottom],fit:f.objectFit,viewport:[innerWidth,innerHeight]}""")
  assert card["fit"]=="contain" and card["r"][0]>=card["stage"][0]-.1 and card["r"][1]>=card["stage"][1]-.1 and card["r"][2]<=card["stage"][2]+.1 and card["r"][3]<=card["stage"][3]+.1,card
  assert abs((card["r"][2]-card["r"][0])/(card["r"][3]-card["r"][1])-card["dim"][0]/card["dim"][1])<.02,card
  assert card["r"][0]>=0 and card["r"][1]>=0 and card["r"][2]<=card["viewport"][0]+.1 and card["r"][3]<=card["viewport"][1]+.1,card
  assert max(card["dim"])>=800,card
  pic=m.call("WebDriver:TakeScreenshot",{"full":False});raw=base64.b64decode(pic.get("value") if isinstance(pic,dict) else pic)
  rendered=Image.open(io.BytesIO(raw)).convert("RGB").crop(tuple(round(x) for x in card["r"]))
  colors={rgb for count,rgb in rendered.getcolors(rendered.width*rendered.height) if count>=1}
  assert edge_colors.issubset(colors),(layout,edge_colors-colors)
  print("PASS collage complete large canvas and actual outer edges in narrow viewport",layout,card,flush=True)
 m.call("WebDriver:PerformActions",{"actions":[{"type":"key","id":"key","actions":[{"type":"keyDown","value":"\ue00c"},{"type":"keyUp","value":"\ue00c"}]}]})

 m.call("WebDriver:SetWindowRect",{"width":original_window["width"],"height":original_window["height"]});time.sleep(.3)
 # Same post all existing: neutral duplicate, no new import, no success cue.
 m.call("WebDriver:Navigate",{"url":origin+"/?post=501"});poll(lambda:m.js("return [...document.querySelectorAll('#fixture-album img')].filter(i=>i.complete&&i.naturalWidth>0).length===7"),15)
 poll(lambda:m.js("return !!document.querySelector(arguments[0])",[direct]),8);old=len(sent);pointer(direct)
 poll(lambda:m.js("return document.querySelector('.eagle-save-preview.show')?.dataset.previewState==='duplicate'"),8)
 assert len(sent)==old and m.js("return Number(getComputedStyle(document.querySelector('.eagle-sp-duplicate')).opacity)>.95&&Number(getComputedStyle(document.querySelector('.eagle-sp-check')).opacity)<.05")
 test_notice_center()
 print("PASS duplicate distinct neutral cue without new write, centered cue",flush=True)
 for id in ("502","503"):
  m.call("WebDriver:Navigate",{"url":origin+"/?post="+id});poll(lambda:m.js("return [...document.querySelectorAll('#fixture-album img')].filter(i=>i.complete&&i.naturalWidth>0).length===arguments[0]",[1 if id=="502" else 2]),15)
  poll(lambda:m.js("return !!document.querySelector(arguments[0])",[direct]),8)
  pointer(direct);poll(lambda:m.js("return document.querySelector('.eagle-save-preview.show')?.dataset.previewState==='pending'"),5)
  fail_before=test_notice_center();before=m.js("let r=document.querySelector('.eagle-save-preview').getBoundingClientRect();return [r.width,r.height]")
  poll(lambda:m.js("return document.querySelector('.eagle-save-preview.show')?.dataset.previewState==='failed'"),10)
  after=m.js("let r=document.querySelector('.eagle-save-preview').getBoundingClientRect();return [r.width,r.height]")
  fail_after=test_notice_center();assert all(abs((fail_before["cue"][i]-fail_before["frame"][i])-(fail_after["cue"][i]-fail_after["frame"][i]))<.1 for i in (0,1)),(fail_before,fail_after)
  assert before==after,(id,before,after)
  assert m.js("return Number(getComputedStyle(document.querySelector('.eagle-sp-cross')).opacity)>.95&&Number(getComputedStyle(document.querySelector('.eagle-sp-check')).opacity)<.05&&document.querySelector('.eagle-sp-status').textContent===''")
  reason=m.js("return document.querySelector('.eagle-sp-announcement').textContent");assert "fixture rejected" in reason,reason
  if id=="503":assert "部分" in reason,reason
  print("PASS failure/partial cross only, stable frame and accessible detail",id,reason,flush=True)
 m.context("chrome");m.js("Services.prefs.setIntPref('ui.prefersReducedMotion',1)");m.context("content")
 m.call("WebDriver:Navigate",{"url":origin+"/?post=504"});poll(lambda:m.js("return document.querySelector('#fixture-album img')?.naturalWidth>0&&matchMedia('(prefers-reduced-motion: reduce)').matches"),15)
 poll(lambda:m.js("return !!document.querySelector(arguments[0])",[direct]),8);pointer(direct)
 poll(lambda:m.js("return document.querySelector('.eagle-save-preview.show')?.dataset.previewState==='confirmed'"),12)
 assert m.js("return getComputedStyle(document.querySelector('.eagle-sp-spin')).animationName==='none'&&Number(getComputedStyle(document.querySelector('.eagle-sp-check')).opacity)>.95")
 print("PASS reduced motion immediately shows verified check with no spin",flush=True)
 m.context("chrome");m.js("Services.prefs.setIntPref('ui.prefersReducedMotion',0)");m.context("content")
 test_inline_preview();test_snapshot_notice();test_clip_guard()
finally:
 server.shutdown()
 try:m.call("Marionette:Quit",{"flags":["eForceQuit"]})
 except Exception:pass
 try:p.wait(timeout=5)
 except subprocess.TimeoutExpired:p.terminate()
 log.close()
 print("disposable fixture logs:",tmp,flush=True)
 if sys.exc_info()[0] not in (None,SystemExit): print((tmp/"gecko.log").read_text(encoding="utf8",errors="replace")[-1800:],flush=True)
