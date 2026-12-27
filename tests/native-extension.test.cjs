const test=require("node:test"), assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),{execFileSync}=require("node:child_process");
const root=path.resolve(__dirname,".."),ext=path.join(root,"native-extension");
// Each Node test process owns its bundle. No checkout dist or test ordering is required.
let generatedFixture;
function fixtureDist(){
  if (generatedFixture) return generatedFixture;
  const temporary = require("node:os").tmpdir();
  const directory = fs.mkdtempSync(path.join(temporary, "eagle-native-tests-"));
  generatedFixture = directory;
  execFileSync(process.execPath, [path.join(ext, "build.cjs"), "--out-dir", directory]);
  return directory;
}
test.after(() => {
  if (!generatedFixture) return;
  if (path.dirname(generatedFixture) !== path.resolve(require("node:os").tmpdir())) throw Error("Unexpected test output directory");
  fs.rmSync(generatedFixture, {recursive: true, force: true});
});
const P=require("../native-extension/policy"), M=require("../native-extension/migration");
function get(url,extra={}){return P.request({method:"GET",url,...extra})}
function post(path,payload){return P.request({method:"POST",url:"http://localhost:41595"+path,data:JSON.stringify(payload)})}
test("native permission scope and request allowlist",()=>{
  const manifest=JSON.parse(fs.readFileSync(path.join(ext,"manifest.json"),"utf8"));
  assert.match(manifest.version, /^4\.\d+\.\d+$/);
  const readme = fs.readFileSync(path.join(ext,"README.md"),"utf8");
  assert.ok(readme.split(/\r?\n/,1)[0].includes("Collector "+manifest.version));
  assert.ok(fs.readFileSync(path.join(ext,"options.html"),"utf8").includes("Collector "+manifest.version));
  const install = readme.split(/\r?\n/).find(line => line.startsWith("1. ") && line.includes("about:debugging"));
  const minimum = manifest.browser_specific_settings.gecko.strict_min_version.split(".")[0];
  assert.ok(install?.includes("Firefox 内核 "+minimum+"+"), "Installation guide and manifest must agree");
  assert.equal(manifest.manifest_version,3);
  assert.equal(manifest.browser_specific_settings.gecko.strict_min_version,"153.0");
  assert.ok(manifest.permissions.includes("activeTab"));
  assert.equal(manifest.commands["save-native-post"].suggested_key.default,"Alt+Shift+S");
  assert.ok(!manifest.permissions.includes("tabs")&&!manifest.permissions.includes("cookies")&&!manifest.permissions.includes("webRequest"));
  assert.deepEqual(manifest.optional_host_permissions,["<all_urls>"]);
  assert.ok(!JSON.stringify({...manifest,optional_host_permissions:[]}).includes("<all_urls>"));
  assert.ok(P.directCapturePage("https://x.com/fixture/status/101")&&P.directCapturePage("https://twitter.com/a/status/1"));
  for(const u of ["https://x.com.attacker.invalid/","https://fixupx.com/","https://not-x.invalid/","https://x.com:81/","https://a@x.com/"]){assert.equal(!!P.directCapturePage(u),false,u);}
  assert.ok(P.permittedPage("https://x.com/fixture/status/101"));
  assert.ok(!P.permittedPage("https://x.com.attacker.invalid/"));
  assert.ok(!P.permittedPage("http://localhost:41595"));
  assert.ok(!P.permittedPage("https://x.com:81/"));
  for(const endpoint of ["/api/v2/library/info","/api/library/info","/api/item/list?limit=100&offset=0&orderBy=CREATEDATE","/api/folder/list","/api/tag/list","/api/item/info?id=abc"]){
    assert.doesNotThrow(()=>get("http://localhost:41595"+endpoint));
  }
  for(const endpoint of ["http://localhost:41596/api/library/info","http://127.0.0.1:41595/api/library/info","http://localhost:41595/api/item/list?limit=999999&offset=0&orderBy=CREATEDATE","http://localhost:41595/api/item/delete","http://localhost:41595/api/item/info?id=abc&id=def","https://evil.invalid/a","https://pbs.twimg.com.attacker.invalid/media/a"]){
    assert.throws(()=>get(endpoint,{responseType:"arraybuffer"}));
  }
  assert.doesNotThrow(()=>get("https://pbs.twimg.com/media/a.jpg?name=orig",{responseType:"arraybuffer"}));
  assert.doesNotThrow(()=>get("https://pbs.twimg.com/card_img/1234/abc.jpg?name=orig",{responseType:"arraybuffer"}));
  assert.throws(()=>get("https://pbs.twimg.com/media/a.jpg"));
  const source=encodeURIComponent("https://x.com/fixture/status/101/photo/1");
  assert.doesNotThrow(()=>get("http://localhost:41595/api/v2/item/get?url="+source+"&limit=20&offset=0"));
  assert.doesNotThrow(()=>get("http://localhost:41595/api/v2/item/get?id=abc&fields=id%2Cname%2Curl%2Cext%2CisDeleted&limit=1&offset=0"));
  assert.doesNotThrow(()=>get("http://localhost:41595/api/v2/item/get?url="+encodeURIComponent("https://x.com/fixture/status/101")+"&limit=20&offset=0"));
  for(const q of ["url="+source+"&limit=1000&offset=0","url="+source+"&limit=20&offset=1","id=abc&fields=annotation&limit=1&offset=0","id=abc&fields=id%2Cname%2Curl%2Cext%2CisDeleted&limit=1&offset=0&url="+source])
    assert.throws(()=>get("http://localhost:41595/api/v2/item/get?"+q));
  assert.throws(()=>post("/api/v2/item/add",{url:"https://pbs.twimg.com/media/a.jpg"}));
});
test("write endpoints validate source, media domain, data and fields",()=>{
  const data={url:"https://pbs.twimg.com/media/AAA.jpg?name=orig",website:"https://x.com/author/status/101/photo/1",name:"Fixture",notification:true,tags:["@author"],folderId:"folder"};
  assert.doesNotThrow(()=>post("/api/item/addFromURL",data));
  assert.doesNotThrow(()=>post("/api/item/addFromURL",{...data,url:"https://video.twimg.com/ext_tw_video/123/pu/vid/720x720/AAA.mp4"}));
  assert.doesNotThrow(()=>post("/api/folder/create",{folderName:"2026-Q4",parent:"root"}));
  for(const p of [{...data,url:"http://localhost:9999/sensitive"},{...data,url:"https://pbs.twimg.com.evil.invalid/media/a"},{...data,url:"file:///C:/private"},{...data,url:"data:text/html;base64,SGVsbG8="},{...data,website:"https://evil.invalid/status/101"},{...data,website:"https://x.com/author/status/101#eagle-snapshot"},{...data,untrusted:"extra"}]){
    assert.throws(()=>post("/api/item/addFromURL",p));
  }
  assert.throws(()=>post("/api/item/delete",{id:"a"}));
});
test("native rectangle uses inward document coordinates and rejects partial/pinch captures",()=>{
  const sample={left:23.4,top:30.5,right:423.4,bottom:350.5,scrollX:0,scrollY:150.25,viewportWidth:1024,viewportHeight:768,scale:1.5};
  assert.deepEqual(P.geometry(sample),{rect:{x:24,y:181,width:399,height:319},scale:1.5});
  assert.deepEqual(P.geometry({...sample,bottom:900,documentHeight:1500,allowBelow:true}),{rect:{x:24,y:181,width:399,height:869},scale:1.5});
  assert.throws(()=>P.geometry({...sample,bottom:900,documentHeight:1000,allowBelow:true}));
  for(const change of [{left:-.01},{top:-1},{bottom:800},{right:1100},{visualScale:2},{visualX:4},{scale:.4},{scale:5}]){
    assert.throws(()=>P.geometry({...sample,...change}));
  }
});
test("native API scale compensates page zoom while expected PNG remains CSS DPR",()=>{
  const c={rect:{x:21,y:194,width:352,height:1251},scale:1.5789473684210527};
  const opts=P.captureOptions(c,1.25);assert.equal(opts.scale,c.scale/1.25);assert.deepEqual(opts.rect,c.rect);assert.equal(c.scale,1.5789473684210527);
  assert.equal(P.captureOptions({...c,scale:.8695652173913043},.7).scale,.8695652173913043/.7);
  assert.throws(()=>P.captureOptions(c,0),/缩放/);
});
test("native PNG verifies exact dimensions; whole-viewport fallback is rejected",()=>{
  const header=Buffer.alloc(24);Buffer.from([137,80,78,71,13,10,26,10]).copy(header);
  header.writeUInt32BE(13,8);header.write("IHDR",12);header.writeUInt32BE(600,16);header.writeUInt32BE(480,20);
  const png="data:image/png;base64,"+header.toString("base64");
  assert.equal(P.checkImage(png,{rect:{width:400,height:320},scale:1.5}),true);
  assert.throws(()=>P.checkImage(png,{rect:{width:1024,height:768},scale:1}),/预期约 1024×768，实际 600×480/);
  assert.throws(()=>P.checkImage("data:image/jpeg;base64,AA==",{rect:{width:400,height:320},scale:1.5}));
});
test("explicit settings migration preserves existing OFF, unknown keys ignored, invalid rejects",()=>{
  assert.deepEqual({...M.validate({schema:1,values:{showNativeScreenshotIcon:false,showSavePostIcon:false,hidePromoted:false,notificationMode:"official",authorRootId:"root",authorFolderEnabled:true,authorGroupEnabled:true,authorQuarterEnabled:true,authorTag:false,ignored:0}})},
    {showNativeScreenshotIcon:false,hidePromoted:false,notificationMode:"official",authorRootId:"root",authorFolderEnabled:true,authorGroupEnabled:true,authorQuarterEnabled:true,authorTag:false});
  assert.throws(()=>M.validate({hidePromoted:"false"}));
  assert.throws(()=>M.validate({schema:2,values:{}}));
  assert.throws(()=>M.validate({assetReceipts:[[1,{itemId:"a"}]]}));
});
test("generated extension shares collector logic, strips redraw and untrusted public seam, includes MIT",()=>{
  const dist=fixtureDist(),code=fs.readFileSync(path.join(dist,"collector.js"),"utf8");
  assert.ok(code.includes(fs.readFileSync(path.join(ext,"native-media-click.js"),"utf8").replace(/\r\n/g,"\n")));
  for(const unit of ["function composeCollage","function handleClick","function ensureGroupedAuthorFolder","function submitNativeSnapshot","function nativeSnapshotButton","EagleAdapter.lock(","function measureNative","EagleAdapter.ready.then","EagleAdapter.subscribe(","function nativeExactVideo(","function nativeApplyCameraSetting(","function nativeInstallFloatingActions(","function nativeFloatingAlive(","if(!ev.isTrusted)return;"]){assert.ok(code.includes(unit),unit);}
  for(const unit of ["navigator.locks.request(","function renderVisibleSnapshot","function saveVisibleSnapshot","function snapshotTarget","window.__eagleMedia =","GM_registerMenuCommand(","nativeQuickActions(","const snapshotBtn="])assert.ok(!code.includes(unit),unit);
  assert.equal((code.match(/EagleAdapter\.subscribe\(/g)||[]).length,1);
  assert.ok(code.indexOf("EagleAdapter.subscribe(")>code.indexOf("let syncTimer = null;"));
  assert.ok(fs.readFileSync(path.join(dist,"LICENSE"),"utf8").includes("Frostleaf0929"));
  assert.ok(fs.readFileSync(path.join(dist,"ATTRIBUTION.txt"),"utf8").includes("No official Eagle extension code"));
  for(const file of ["collector.js","policy.js","adapter.js","observer.js","background.js","archive-lock.js","options.js","migration.js"])execFileSync(process.execPath,["--check",path.join(dist,file)]);
});


test("a pre-write exact old ID reappearing in V1 fallback cannot be claimed or confirmed",async()=>{
  const vm=require("node:vm"),code=fs.readFileSync(path.join(fixtureDist(),"collector.js"),"utf8");
  const exactSource=code.slice(code.indexOf("  const NATIVE_V2_RECEIPT_LIMIT"),code.indexOf("  const pendingSaveGroups"));
  const keySource=code.slice(code.indexOf("  function itemKeyOf("),code.indexOf("  function forgetItem("));
  const url="https://x.com/fixture/status/123/photo/1",status={id:"123",url:"https://x.com/fixture/status/123"};
  const row=(id,extra={})=>({id,name:"fixture",url,ext:"jpg",isDeleted:false,...extra});
  const old=row("old-outside-recent100"),deleted=row("preexisting-deleted",{isDeleted:true}),claims=[],reads=[];
  const result={status:"success",data:{total:2,data:[old,deleted]}};
  const responses=[result,new Error("V2 suddenly unavailable")];
  const library={identityMode:"v2",identity:"test-lib",epoch:7},keys=new Set();keys.libraryEpoch=7;
  const ctx={library,EaglePolicy:{source:()=>true},mediaWebsite:()=>url,mediaPermalink:()=>({id:"123",mediaKind:"photo",mediaIndex:1}),
    apiGet:async()=>{const next=responses.shift();if(next instanceof Error)throw next;return next;},
    ensureCurrentLibrary:async()=>{},itemMatchesSaveEntry:(e,r)=>r.url===url&&r.ext==="jpg"&&!r.isDeleted,
    nativeReceiptClaimed:id=>claims.includes(id),nativeRecordReceiptClaim:id=>claims.push(id),indexItem:()=>{},
    refreshLibrary:async limit=>(reads.push(limit),[old,{...deleted,isDeleted:false}]),normalizeNameKey:v=>v,mediaKey:()=>null,
    savedIds:new Set(),rememberAssetReceipt:()=>{},CONFIRM_TIMEOUT_MS:0,PENDING_MARK:"pending"};
  vm.createContext(ctx);vm.runInContext(keySource+exactSource+"\nthis.prepare=nativePrepareExactReceipt;this.confirm=confirmAll;",ctx);
  const entry={type:"image",name:"fixture"};
  await ctx.prepare([entry],status,keys,7);
  assert.ok(keys.has(old.id)&&keys.has(deleted.id));
  await ctx.confirm([entry],status,keys);
  assert.equal(entry.pending,"pending");assert.equal(entry.item,undefined);
  assert.equal(claims.length,0);assert.deepEqual(reads,[100]);assert.equal(keys.nativeExact.active,false);
});


test("archive coordinator serializes same folder across independent extension ports and refuses ambiguous retries",()=>{
  const Locks=require("../native-extension/archive-lock");
  function fake(){
    let event,disconnect;const messages=[];
    return {messages,onMessage:{addListener(fn){event=fn;}},onDisconnect:{addListener(fn){disconnect=fn;}},
      postMessage:m=>messages.push(m),send:m=>event(m),drop:()=>disconnect()};
  }
  const arbiter=new Locks(P.lockKey),a=fake(),b=fake(),c=fake(),d=fake();
  const key=["archive","library-A","root","2026-Q1"];
  for(const port of [a,b,c,d])arbiter.attach(port);
  a.send({kind:"acquire",key});b.send({kind:"acquire",key});
  assert.equal(a.messages.at(-1).kind,"granted");assert.equal(b.messages.length,0);
  c.send({kind:"acquire",key:["archive","library-B","root","2026-Q1"]});
  assert.equal(c.messages.at(-1).kind,"granted");
  a.send({kind:"release",success:true});
  assert.equal(a.messages.at(-1).kind,"released");assert.equal(b.messages.at(-1).kind,"granted");
  b.drop();d.send({kind:"acquire",key});
  assert.equal(d.messages.at(-1).kind,"error");
  assert.match(d.messages.at(-1).error,/未确认/);
  c.send({kind:"release",success:true});
  assert.throws(()=>P.lockKey(["arbitrary","library","root","F"]));
  assert.throws(()=>P.lockKey(["archive","L","", "F"]));
});
test("archive coordinator failed owner releases but blocks queued duplicate create",()=>{
  const Locks=require("../native-extension/archive-lock");
  const make=()=>{let fn;const messages=[];return {messages,onMessage:{addListener(f){fn=f}},onDisconnect:{addListener(){}},postMessage(m){messages.push(m)},send(m){fn(m)}};};
  const locks=new Locks(P.lockKey),a=make(),b=make(),key=["author","L","folder","fixture"];
  locks.attach(a);locks.attach(b);a.send({kind:"acquire",key});b.send({kind:"acquire",key});
  a.send({kind:"release",success:false});assert.equal(a.messages.at(-1).kind,"released");assert.equal(b.messages.at(-1).kind,"error");
});
test("native snapshot direct routing ignores category dialog, preserves author priority and verifies last folder",async()=>{
  const vm=require("node:vm"),src=fs.readFileSync(path.join(ext,"native-snapshot.js"),"utf8");
  const fn=src.slice(src.indexOf("  function nativeFolderPath("),src.indexOf("  function nativeTerminal("));
  const ctx={getFolders:async()=>[{id:"a",name:"Archive",children:[{id:"b",name:"Folder"}]}],prepareSaveExtra:async x=>({...x,folderId:"author-route",folderPrepared:true}),actionText:(a)=>a};
  vm.createContext(ctx);vm.runInContext(fn+"\nthis.route=nativeDirectRoute;this.path=nativeFolderPath;",ctx);
  assert.equal((await ctx.route({authorFolderEnabled:true,rememberFolder:true,lastFolderId:"b",askCategory:true})).folderId,"author-route");
  assert.equal((await ctx.route({rememberFolder:true,lastFolderId:"b",askCategory:true})).folderId,"b");
  assert.equal(ctx.path(await ctx.getFolders(),"b"),"Archive / Folder");
  assert.equal((await ctx.route({rememberFolder:false,lastFolderId:"b"})).folderId,undefined);
  await assert.rejects(ctx.route({rememberFolder:true,lastFolderId:"missing"}),/当前 Eagle 库/);
});
test("native snapshot direct dispatch confirms baseline and does not claim acceptance as receipt",async()=>{
  const vm=require("node:vm"),src=fs.readFileSync(path.join(ext,"native-snapshot.js"),"utf8");
  const fn=src.slice(src.indexOf("  async function submitNativeSnapshot("),src.indexOf("  function explainNativeSnapshot("));
  function scenario({accepted=true,epoch=1,baseline=true,receipt=false,zeroDispatch=false,switchAfterWriting=false}={}){
    let submits=0,receipts=0,terminal=[],journal=[];
    const selection={token:"t",article:{},status:{id:"101",url:"https://x.com/fixture/status/101"},profile:{handle:"fixture"},published:{value:"2026-01-02"},capturedAt:"2026-01-03T00:00:00Z",clickEpoch:1,receiptKey:"fixture-key",options:{askCategory:true}};
    const ctx={nativeSelection:selection,nativeVerificationIssue:()=>null,EaglePolicy:{checkImage(){}},snapshotJobs:new Set(),snapshotPending:new Set(),
      snapshotFileName:()=>"name",nativeDirectRoute:async()=>({folderId:"route"}),ensureCurrentLibrary:async()=>{},library:{epoch},actionText:(a)=>a,
      snapshotReceiptKeys:async()=>baseline?new Set():null,nativeToast(){},nativeNoticeToken:"t",nativeStartSnapshotNotice(){},nativeRouteFailure:(message)=>message,submitOne:async(url,name,extra)=>{if(zeroDispatch)return {started:false,error:"fixture epoch changed before POST"};extra.nativePostInvoked();submits++;return {started:accepted,error:accepted?null:"fixture rejected"};},
      nativeSetScreenshotState(){},scheduleButtonSync(){},nativeScreenshotInvalidate(){},nativeLookupScreenshot:async()=>({state:"empty",key:"fixture-key"}),nativeScreenshotJournal:async(key,op)=>{journal.push(op);if(switchAfterWriting&&op==="writing")ctx.library.epoch=2;return {ok:true};},nativeReceipt:async()=>{receipts++},nativeTerminal:(...v)=>terminal.push(v),
      confirmAll:async entries=>{if(receipt)entries[0].item={id:"actual",ext:"png"};},trackPendingSaveEntries(){}};
    vm.createContext(ctx);vm.runInContext(fn+"\nthis.accept=acceptNative;",ctx);
    return {ctx,call:()=>ctx.accept({token:"t",capture:{},data:"private-png"}),stats:()=>({submits,receipts,terminal,journal})};
  }
  const good=scenario({receipt:true});assert.equal((await good.call()).state,"submitted");await new Promise(r=>setImmediate(r));assert.equal(good.stats().receipts,1);
  const pending=scenario();assert.equal((await pending.call()).state,"submitted");assert.equal(pending.stats().receipts,0);
  const bad=scenario({accepted:false});assert.deepEqual({...await bad.call()},{ok:false,error:"fixture rejected",stage:"submit"});assert.equal(bad.stats().receipts,0);
  const switched=scenario({epoch:2});assert.equal((await switched.call()).ok,false);assert.equal(switched.stats().submits,0);
  const noBaseline=scenario({baseline:false});const absent=await noBaseline.call();assert.equal(absent.ok,false);assert.equal(absent.stage,"baseline");assert.equal(noBaseline.stats().submits,0);
  assert.equal(bad.stats().journal.at(-1),"unknown");
  for(const options of [{zeroDispatch:true},{switchAfterWriting:true}]){const s=scenario(options);assert.equal((await s.call()).ok,false);assert.equal(s.stats().submits,0);assert.equal(s.stats().journal.at(-1),"not-sent");}
});

test("native video posterless evidence requires complete raw single media plus exactly one visible player",()=>{
  const vm=require("node:vm"),src=fs.readFileSync(path.join(ext,"native-video-exact.js"),"utf8");
  const id=u=>String(u||"").match(/ext_tw_video(?:_thumb)?\/(\d+)/)?.[1]||null;
  const ctx={getComputedStyle:()=>({display:"block",visibility:"visible",opacity:"1",contentVisibility:"visible"}),
    EaglePolicy:P,mediaIdOf:id,isPlainMp4:u=>/\.mp4(?:\?|$)/.test(u),VIDEO_POSTER_SEL:"img"};
  vm.createContext(ctx);vm.runInContext(src+"\nthis.proof=nativeSingleVideoProof;this.exact=nativeExactVideo;this.visible=nativeVisibleVideoHint;",ctx);
  function player({parent=null,poster="",tag="video"}={}){
    const node={parentElement:parent,currentSrc:"blob:https://x.com/fixture",getClientRects:()=>[{width:100,height:48}],
      getAttribute:key=>key==="poster"?poster:null,querySelectorAll:()=>[],matches:selector=>selector==="video"&&tag==="video"||selector.includes('videoPlayer')&&tag==="videoPlayer",
      contains(other){for(let p=other;p;p=p.parentElement)if(p===node)return true;return false;}};
    return node;
  }
  const entry={type:"video",url:"https://video.twimg.com/ext_tw_video/123/pu/vid/1280x720/a.mp4",poster:"https://pbs.twimg.com/ext_tw_video_thumb/123/pu/img/a.jpg"};
  const partial=[entry],full=Object.assign([entry],{complete:true});
  const container=player({tag:"videoPlayer"}),one=player({parent:container}),second=player({parent:container});
  const exact=player({poster:entry.poster}),unknown=player({poster:"https://pbs.twimg.com/ext_tw_video_thumb/999/pu/img/a.jpg"});
  assert.equal(ctx.proof(partial,[container,one]),false);
  assert.equal(ctx.exact(one,partial,false),null);
  assert.equal(ctx.proof(full,[container,one]),true);
  assert.equal(ctx.exact(one,full,true).url,entry.url);
  assert.equal(ctx.proof(full,[container,one,second]),false);
  assert.equal(ctx.proof(full,[unknown]),false);
  assert.equal(ctx.exact(unknown,full,false),null);
  assert.equal(ctx.exact(exact,partial,false).url,entry.url);
  const zero=player({poster:entry.poster});zero.getClientRects=()=>[{width:0,height:48}];
  assert.equal(ctx.visible(zero),false);assert.equal(ctx.exact(zero,full,true),null);
});

test("compact media terminal never marks accepted, partial, duplicate or obsolete receipts as success",()=>{
  const vm=require("node:vm"),source=fs.readFileSync(path.join(ext,"native-preview.js"),"utf8");
  const library={epoch:7},ctx={library,waitingTitle:()=>"video still waiting"};
  vm.createContext(ctx);vm.runInContext(source+"\nthis.terminal=nativeMediaTerminal;",ctx);
  const states=[],preview={status:(text,delay,state)=>states.push({text,delay,state})};
  const newItem={item:{id:"new"}},existing={item:{id:"old"},existing:true};
  const run=(entries,total=entries.length,media={},failure="",epoch=7)=>{ctx.terminal(preview,entries,total,media,failure,epoch);return states.at(-1);};
  assert.equal(run([newItem]).state,"confirmed");
  assert.equal(run([{item:null}],1).state,"failed");
  assert.equal(run([newItem,{error:"fixture rejected"}],2,{},"fixture rejected").state,"failed");
  assert.match(states.at(-1).text,/fixture rejected/);
  assert.equal(run([existing]).state,"duplicate");
  assert.equal(run([newItem,existing]).state,"duplicate");
  assert.equal(run([newItem],1,{pending:1}).state,"failed");
  assert.equal(run([newItem],1,{},"",6).state,"failed");
  assert.equal(run([{item:{}}]).state,"failed");
});

test("native inline progress crop respects fit/position, clips only real tile, never distorts source",()=>{
  const vm=require("node:vm"),src=fs.readFileSync(path.join(ext,"native-inline-preview.js"),"utf8");
  const ctx={};vm.createContext(ctx);vm.runInContext(src+"\nthis.crop=nativeInlineCrop;",ctx);
  const frame={left:0,top:0,right:82,bottom:60};
  function crop(w,h,fit,position,clip=frame){return {...ctx.crop({width:w,height:h},frame,clip,fit,position)}}
  const top=crop(200,800,"cover","50% 0%");assert.equal(top.x,0);assert.equal(top.y,0);assert.equal(top.width,200);assert.ok(Math.abs(top.height-60/.41)<.001);
  const right=crop(800,200,"cover","100% 50%");assert.ok(Math.abs(right.x+right.width-800)<.001);assert.equal(right.y,0);assert.equal(right.height,200);
  const centered=crop(480,480,"cover","50% 50%",{left:10,top:0,right:70,bottom:60});assert.ok(Math.abs(centered.width/centered.height-1)<.001);
  const contained=crop(200,800,"contain","50% 50%");assert.ok(Math.abs(contained.width-200)<.001);assert.ok(Math.abs(contained.height-800)<.001);
  const unknown=ctx.crop({width:200,height:800},frame,frame,"cover","left 1px top 1px");assert.equal(unknown,null);
});
test("snapshot every exact terminal reaches the private toolbar and visual queue excludes route details",()=>{
 const vm=require("node:vm"),src=fs.readFileSync(path.join(ext,"native-snapshot.js"),"utf8");
 const part=src.slice(src.indexOf("  function nativeTerminal("),src.indexOf("  async function nativeReceipt("));
 const msgs=[],cards=[],ctx={nativeQueueSnapshotResult:(...v)=>cards.push(v),browser:{runtime:{sendMessage:m=>{msgs.push(m);return Promise.resolve();}}}};
 vm.createContext(ctx);vm.runInContext(part+"\nthis.terminal=nativeTerminal;",ctx);
 ctx.terminal("latest","receipt","Snapshot saved",{folder:"private folder",detail:"file name",source:"https://x.com/a/status/1",item:{id:"private item"},epoch:1});
 assert.equal(cards.length,1);assert.equal(cards[0][2],"Snapshot saved");assert.ok(!("folder" in cards[0][3]));assert.ok(!("detail" in cards[0][3]));assert.ok(!("source" in cards[0][3]));
 assert.ok(msgs[0].text.includes("private folder")&&msgs[0].text.includes("file name"));
 ctx.terminal("older","receipt","Older receipt",{folder:"other folder"});assert.equal(cards.length,2);assert.equal(cards[1][0],"older");assert.equal(msgs.length,2);
});

test("category revalidation with only duplicates and unresolved originals is never full duplicate success",async()=>{
  const vm=require("node:vm");
  const code=fs.readFileSync(path.join(fixtureDist(),"collector.js"),"utf8");
  const body=code.slice(code.indexOf("  async function doSaveAll("),code.indexOf("  // Submit one task to Eagle"));
  let syncs=0,states=[];
  const btn={classList:{contains:()=>false,add(){},remove(){}}};
  const library={loaded:true,epoch:9};
  const ctx={library,ensureCurrentLibrary:async()=>{},loadLibraryIndex:async()=>{},refreshLibrary:async()=>[],revalidateCachedCandidates:async()=>{},nativeMediaClickStill:()=>true,
    unsavedTargets:()=>[],waitingTitle:media=>"still waiting "+media.pending,syncButton:()=>syncs++};
  vm.createContext(ctx);vm.runInContext(body+"\nthis.save=doSaveAll;",ctx);
  const preview={replace(){},status:text=>states.push(text)};
  preview.status=(text,ms,state)=>states.push({text,state});
  await ctx.save(btn,{targets:[{url:"already"}],pending:3},{},{folderId:"chosen"},true,preview,9);
  assert.deepEqual(states.pop(),{text:"still waiting 3",state:"failed"});
  await ctx.save(btn,{targets:[{url:"already"}],pending:0},{},{folderId:"chosen"},true,preview,9);
  assert.equal(states.pop().state,"duplicate");assert.equal(syncs,2);
});


test("native screenshot rejects foreign pages before capture and a busy gesture cannot clear active selection", async()=>{
  const vm=require("node:vm"),src=fs.readFileSync(path.join(ext,"background.js"),"utf8");
  const body=src.slice(src.indexOf("async function captureSnapshot("),src.indexOf("browser.runtime.onMessage.addListener(",src.indexOf("async function captureSnapshot(")));
  const events=[],listeners={addListener(){},removeListener(){}},ctx={EaglePolicy:P,captures:new Set([1]),notify:async(...args)=>events.push(["error",...args]),badge:async(...args)=>events.push(["badge",...args]),
    browser:{runtime:{id:"collector"},permissions:{contains:async()=>true},tabs:{onActivated:listeners,onUpdated:listeners,onZoomChange:listeners,sendMessage:async()=>({error:"标签页已变化"})},windows:{onFocusChanged:listeners}},
    nativeLiveCaptureTab:async tab=>tab,nativeCaptureDocument:async()=>"doc",activeUnchanged:async()=>true,pendingReceipts:new Map()};
  vm.createContext(ctx);vm.runInContext(body+"\nthis.capture=captureSnapshot;this.sender=contentSender;",ctx);
  const foreign={id:1,windowId:2,url:"https://x.com.attacker.invalid/"};
  assert.match((await ctx.capture(foreign,{intent:"i"})).error,/不支持/);
  assert.equal(events.length,0);
  assert.equal(!!ctx.sender({id:"collector",frameId:0,tab:foreign,url:foreign.url}),false);
  assert.equal(!!ctx.sender({id:"collector",frameId:1,tab:{id:1},url:"https://x.com/"}),false);
  const tab={id:1,windowId:2,url:"https://x.com/a/status/1"};
  assert.match((await ctx.capture(tab,{command:true})).error,/处理中/);
  assert.equal(events.length,1);assert.equal(events[0][0],"badge");assert.ok(ctx.captures.has(1));
  // Optional grant cannot make a third-party alias' page button a persistent capture path.
  const alias={id:2,windowId:2,url:"https://fixupx.com/a/status/1"};
  assert.match((await ctx.capture(alias,{intent:"i"})).error,/右键/);
  assert.equal(events.at(-1)[0],"error");assert.equal(ctx.captures.has(alias.id),false);
  // Existing capture: the optional permission branch cannot run or notify.
  ctx.captures.add(alias.id);let queried=0;
  ctx.browser.permissions.contains=async()=>{queried++;return true;};
  assert.match((await ctx.capture(alias,{intent:"later"})).error,/处理中/);
  assert.equal(queried,0);assert.equal(events.at(-1)[0],"badge");
  ctx.captures.delete(alias.id);
  // First alias gesture waits for an actual async permission result and
  // owns the reservation throughout; a later menu cannot launch or clear it.
  for(const allowed of [true,false]){
    let release;
    ctx.browser.permissions.contains=()=>new Promise(r=>{release=r;});
    const first=ctx.capture(alias,{intent:"first"});
    assert.ok(ctx.captures.has(alias.id));
    assert.match((await ctx.capture(alias,{command:true})).error,/处理中/);
    assert.equal(events.at(-1)[0],"badge");
    for(let i=0;i<20&&!release;i++)await Promise.resolve();
    assert.equal(typeof release,"function");release(allowed);
    assert.match((await first).error,allowed?/右键/:/标签页已变化/);
    assert.equal(events.at(-1)[0],"error");assert.equal(ctx.captures.has(alias.id),false);
  }
});

test("native verification preserves precise guard refusal and only retries same-post rectangle drift",async()=>{
  const vm=require("node:vm"),src=fs.readFileSync(path.join(ext,"native-snapshot.js"),"utf8");
  const body=src.slice(src.indexOf("  function nativeIdentityIssue("),src.indexOf("  async function measureNative("));
  const url="https://x.com/a/status/1",capture={rect:{x:1,y:2,width:100,height:100},scale:1};
  const selection={token:"t",article:{isConnected:true},page:url,status:{url},expires:Date.now()+10000,capture,clickEpoch:1};
  const ctx={nativeSelection:selection,library:{epoch:1},location:{href:url},nativeStatus:()=>({url}),nativeGeometry:()=>{throw Error("原帖被裁切");},actionText:a=>a,setTimeout:cb=>cb()};
  vm.createContext(ctx);vm.runInContext(body+"\nthis.verify=nativeVerificationIssue;this.remeasure=nativeRemeasure;",ctx);
  assert.equal(ctx.verify(selection,capture).error,"原帖被裁切");assert.equal(ctx.verify(selection,capture).retryable,undefined);
  ctx.nativeGeometry=()=>capture;assert.equal(ctx.verify(selection,capture),null);
  assert.equal(ctx.verify({...selection,expires:0},capture).code,"expired");
  assert.equal(ctx.verify({...selection,article:{isConnected:false}},capture).code,"recycled");
  assert.equal(ctx.verify({...selection,clickEpoch:2},capture).code,"library-changed");
  assert.equal(ctx.verify(selection,{...capture,scale:2}).code,"request");
  ctx.nativeStatus=()=>({url:"https://x.com/a/status/2"});assert.equal(ctx.verify(selection,capture).code,"identity-changed");ctx.nativeStatus=()=>({url});
  ctx.nativeGeometry=()=>({...capture,scale:2});assert.equal(ctx.verify(selection,capture).code,"viewport");
  ctx.nativeGeometry=()=>({...capture,viewport:{scrollY:4}});assert.equal(ctx.verify(selection,capture).code,"viewport");
  const next={...capture,rect:{...capture.rect,y:5}};ctx.nativeGeometry=()=>next;
  const issue=ctx.verify(selection,capture);assert.equal(issue.code,"geometry-drift");assert.equal(issue.retryable,true);assert.match(issue.error,/y:2→5/);
  await assert.rejects(ctx.remeasure({token:"t",capture}),/重测请求/);
  selection.retryReady=true;assert.equal((await ctx.remeasure({token:"t",capture})).capture.rect.y,5);
  assert.equal(ctx.verify(selection,next),null);ctx.nativeGeometry=()=>capture;
  assert.equal(ctx.verify(selection,next).retryable,false);await assert.rejects(ctx.remeasure({token:"t",capture:next}),/重测请求/);
});

test("preview ownership, retry details and expiry are isolated from the actual receipt job",()=>{
 const vm=require("node:vm"),src=fs.readFileSync(path.join(ext,"native-preview.js"),"utf8");
 const body=src.slice(0,src.indexOf("  function nativeStopPreviewHydration("));
 const library={epoch:1},ctx={library,getStatusInfo:a=>({id:a.id}),innerWidth:400,innerHeight:500,matchMedia:()=>({matches:false}),actionText:a=>a};
 vm.createContext(ctx);vm.runInContext(body+"\nthis.begin=nativeBeginMediaAttempt;this.status=nativeMediaAttemptStatus;this.last=nativeLastMediaError;this.delay=nativePreviewDelay;this.visible=nativePreviewVisible;",ctx);
 const article={id:"1",isConnected:true,getBoundingClientRect:()=>({width:300,height:200,left:5,right:305,top:1,bottom:201})};
 const second={...article,id:"2"};
 assert.equal(ctx.visible(article,"1"),true);assert.equal(ctx.visible(article,"2"),false);
 assert.equal(ctx.visible({...article,getBoundingClientRect:()=>({width:300,height:200,left:5,right:305,top:-205,bottom:-5})},"1"),false);
 const first=ctx.begin(article),other=ctx.begin(second),newer=ctx.begin(article);
 ctx.status(first,"failed","old request");assert.equal(ctx.last(article),"");
 ctx.status(other,"failed","second post");ctx.status(newer,"failed","new request");
 assert.ok(ctx.last(article));assert.ok(ctx.last(second));assert.doesNotMatch(ctx.last(article),/new request/);assert.doesNotMatch(ctx.last(second),/second post/);
 ctx.status(newer,"confirmed","saved");assert.equal(ctx.last(article),"");library.epoch++;
 assert.equal(ctx.last(second),"");
 assert.equal(ctx.delay("failed",6000),2500);assert.equal(ctx.delay("confirmed",1800),1200);
 ctx.matchMedia=()=>({matches:true});assert.equal(ctx.delay("confirmed",1800),600);
 assert.equal(ctx.delay("pending",undefined),undefined);
});

test("signing manifest declares actual local-app data and forbids private windows",()=>{
 const m=JSON.parse(fs.readFileSync(path.join(ext,"manifest.json"),"utf8"));
 assert.equal(m.incognito,"not_allowed");assert.equal(m.browser_specific_settings.gecko.strict_min_version,"153.0");
 assert.deepEqual(m.browser_specific_settings.gecko.data_collection_permissions.required,["websiteContent","personalCommunications","browsingActivity","personallyIdentifyingInfo","websiteActivity"]);
 assert.deepEqual(m.web_accessible_resources,[{resources:["frame.html"],matches:["https://x.com/*","https://twitter.com/*"]}]);assert.match(m.description,/Hides promoted posts by default/);assert.ok(!m.host_permissions.includes("<all_urls>"));
});
test("private one-shot category is bound to exact extension tab, closes or expires without a second choice",async()=>{
 const vm=require("node:vm"),source=fs.readFileSync(path.join(ext,"native-private-broker.js"),"utf8"),urls=[],closed=[];
 const ctx={crypto:require("node:crypto").webcrypto,setTimeout:()=>1,clearTimeout:()=>{},
  browser:{runtime:{id:"own",getURL:p=>"moz-extension://unit/"+p},tabs:{onRemoved:{addListener(){}},onUpdated:{addListener(){}},update:async()=>{},create:async o=>(urls.push(o.url),{id:10}),remove:async id=>closed.push(id)}}};
 vm.createContext(ctx);vm.runInContext(source+"\nthis.launch=nativeLaunchPrivate;this.message=nativePrivateMessage;this.requests=nativePrivateRequests;",ctx);
 const p={count:2,previewName:"name",annotation:"note",author:null,mixedSources:true,authorFolderEnabled:true};
 const pending=ctx.launch(p,{tab:{id:3}});await new Promise(r=>setImmediate(r));
 const token=urls[0].split("#category-")[1],valid={id:"own",frameId:0,url:urls[0],tab:{id:10}};
 assert.equal(await ctx.message({kind:"native-private-get",token},{...valid,url:"https://x.com/"}),false);
 assert.equal(await ctx.message({kind:"native-private-get",token},{...valid,tab:{id:11}}),false);
 assert.equal((await ctx.message({kind:"native-private-get",token},valid)).annotation,"note");
 const choice={folderId:"folder",autoAuthorFolder:false,tags:["tag"],annotation:"edited",name:"named"};
 assert.equal(await ctx.message({kind:"native-private-confirm",token,choice},valid),true);
 assert.deepEqual(await pending,choice);await new Promise(r=>setImmediate(r));assert.deepEqual(closed,[10]);
 assert.equal(await ctx.message({kind:"native-private-confirm",token,choice},valid),false);
 assert.equal(ctx.requests.size,0);
});
test("embedded private capability is one-shot, frame/document-bound, scoped and revoked",async()=>{
 const vm=require("node:vm"),source=fs.readFileSync(path.join(ext,"native-private-broker.js"),"utf8"),stored={},events=[];
 const event=()=>{const handlers=[];return {addListener(fn){handlers.push(fn)},fire(arg){return Promise.all(handlers.map(fn=>fn(arg)))}}};
 const own="moz-extension://unit/frame.html",sourceSender={id:"own",frameId:0,documentId:"top",url:"https://x.com/a",tab:{id:3,windowId:1}},frameSender={id:"own",frameId:7,documentId:"child",url:own,tab:{id:3}};
 const port=(sender)=>({sender,onMessage:event(),onDisconnect:event(),out:[],closed:false,postMessage(m){this.out.push(m);if(m.kind==="check")queueMicrotask(()=>this.onMessage.fire({kind:"checked",request:m.request,ok:true,frameId:7,documentId:"child"}));},disconnect(){if(this.closed)return;this.closed=true;this.onDisconnect.fire();}});
 const ctx={crypto:require("node:crypto").webcrypto,URL,EaglePolicy:P,EagleMigration:M,contentSender:s=>s.id==="own"&&s.frameId===0&&P.directCapturePage(s.url),sameCaptureOrigin:(a,b)=>new URL(a).origin===new URL(b).origin,activeUnchanged:async()=>true,setTimeout:()=>1,clearTimeout(){},badge:async()=>{},browser:{runtime:{id:"own",getURL:p=>"moz-extension://unit/"+p},tabs:{onRemoved:event(),onUpdated:event(),query:async()=>[{id:3}],get:async()=>({id:3,windowId:1,url:"https://x.com/a"})},action:{getBadgeText:async()=>"",getTitle:async()=>"old",getPopup:async()=>"moz-extension://unit/private-confirm.html#"+events.find(x=>x.popup.startsWith("private-confirm.html#")).popup.split("#")[1],setPopup:async v=>events.push(v),openPopup:async()=>{}},storage:{local:{get:async keys=>Object.fromEntries(keys.filter(k=>Object.hasOwn(stored,k)).map(k=>[k,stored[k]])),set:async o=>Object.assign(stored,o)}}}};
 vm.createContext(ctx);vm.runInContext(source+"\nthis.source=nativeFrameSourceAttach;this.frame=nativeFrameAttach;this.allowed=nativeAuthorizedFrame;this.changes=nativeFrameChanges;this.confirm=nativePrivateConfirmAttach;",ctx);
 const sourcePort=port(sourceSender);ctx.source(sourcePort);await sourcePort.onMessage.fire({kind:"open",mode:"settings",category:null,page:"https://x.com/a"});const nonce=sourcePort.out.find(m=>m.kind==="mount").nonce;
 const hostile=port({...frameSender,frameId:8,documentId:"arbitrary"});ctx.frame(hostile);await hostile.onMessage.fire({kind:"claim",nonce:"forged",origin:"https://x.com"});assert.equal(hostile.closed,true);assert.equal(ctx.allowed(hostile.sender),false);
 stored.assetReceipts=["PRIVATE-RECEIPT"];const f=port(frameSender);ctx.frame(f);await f.onMessage.fire({kind:"claim",nonce,origin:"https://x.com"});assert.equal(ctx.allowed(frameSender),true);assert.equal(ctx.allowed({...frameSender,documentId:"reloaded"}),false);assert.equal(f.out.find(m=>m.kind==="grant").values.assetReceipts,undefined);
 const replay=port({...frameSender,frameId:9});ctx.frame(replay);await replay.onMessage.fire({kind:"claim",nonce,origin:"https://x.com"});assert.equal(replay.closed,true);
 assert.equal(ctx.changes("settings",{assetReceipts:[]}),null);assert.equal(ctx.changes("category",{authorFolderEnabled:false}),null);
 await f.onMessage.fire({kind:"complete",choice:null,changes:{authorFolderEnabled:true,authorRootId:"root"}});assert.equal(stored.authorRootId,undefined,"embedded frame cannot commit sensitive draft");assert.equal(ctx.allowed(frameSender),true);
 const fake=port({...frameSender,url:"moz-extension://unit/private-confirm.html"});ctx.confirm(fake);assert.equal(fake.closed,true);
 const popupURL="moz-extension://unit/"+events.find(x=>x.popup.startsWith("private-confirm.html#")).popup;const stale=port({id:"own",url:"moz-extension://unit/private-confirm.html#00000000-0000-0000-0000-000000000000"});ctx.confirm(stale);await new Promise(r=>setImmediate(r));assert.ok(stale.out.some(m=>m.kind==="unavailable"));assert.equal(events.filter(e=>e.popup==="").length,0);const chromePopup=port({id:"own",url:popupURL});ctx.confirm(chromePopup);await new Promise(r=>setImmediate(r));assert.equal(chromePopup.out.find(m=>m.kind==="review").changes.authorRootId,"root");
 await chromePopup.onMessage.fire({kind:"approve"});assert.equal(stored.authorRootId,"root");assert.equal(ctx.allowed(frameSender),false);
 await f.onMessage.fire({kind:"complete",choice:null,changes:{authorRootId:"other"}});assert.equal(stored.authorRootId,"root");
});

test("every independent actual terminal is queued and shown in receipt order, without confusing older thumbs",()=>{
 const vm=require("node:vm"),s=fs.readFileSync(path.join(ext,"native-preview.js"),"utf8"),seen=[],timers=[];
 const fn=s.slice(s.indexOf("  let nativePreviewArticle"),s.indexOf("  const nativeMediaAttempts"));
 const make=(id)=>{const classes=new Set();return {id,dataset:{},classList:{add:(...c)=>c.forEach(v=>classes.add(v)),remove:(...c)=>c.forEach(v=>classes.delete(v)),contains:v=>classes.has(v)},remove(){},querySelector:()=>null};};
 const ctx={customNotice:()=>true,nativeToastEl:null,nativePreviewDelay:()=>1200,nativePositionNotices(){},nativeLayoutPreview(){},nativeSafeMediaFailure:v=>v,
   nativePreviewStatus:(node,label,state)=>{node.state=state;node.label=label;},document:{body:{append:n=>{if(n.id)seen.push([n.id,n.state,n.label]);}},querySelector:()=>({textContent:""})},
   setTimeout:fn=>{timers.push(fn);return timers.length;},clearTimeout(){},actionText:a=>a};
 vm.createContext(ctx);vm.runInContext(fn+"\nthis.queue=nativeQueueReceipt;this.suspend=nativeSuspendReceipts;this.resume=nativeResumeReceipts;",ctx);
 const A={kind:"media",node:make("A")},B={kind:"collage",node:make("B")},C={kind:"snapshot",node:make("C")};
 assert.equal(ctx.queue(C,"confirmed","C",1200),true);assert.equal(ctx.queue(A,"failed","A",1200),true);assert.equal(ctx.queue(B,"duplicate","B",1200),true);
 assert.equal(ctx.queue(A,"confirmed","duplicate terminal",1200),false);assert.equal(ctx.queue({node:make("D")},"pending","pending",1000),false);
 assert.deepEqual(seen,[["C","confirmed","C"]]);timers.shift()();timers.shift()();timers.shift()();assert.deepEqual(seen,[["C","confirmed","C"],["A","failed","A"],["B","duplicate","B"]]);
});

test("handle archive picks strict target groups and never reuses wrong-group/direct legacy folders",async()=>{
 const vm=require("node:vm"),code=fs.readFileSync(path.join(fixtureDist(),"collector.js"),"utf8");
 const range=(a,b)=>code.slice(code.indexOf(a),code.indexOf(b,code.indexOf(a)+1));
 const source=range("  const ARCHIVE_OTHERS","  async function currentFolderTree")+range("  const groupedAuthorJobs","  async function prepareSaveExtra");
 const existing={id:"existing-z",name:"异名 (@alice)",children:[]},direct={id:"old-direct",name:"Bob (@bob)",children:[]};
 const tree=[{id:"root",children:[{id:"groupZ",name:"Z",children:[existing]},direct]}],created=[];
 const ctx={validHandle:v=>/^[A-Za-z0-9_]{1,15}$/.test(String(v||"").replace(/^@/,""))?String(v).replace(/^@/,""):"",
  library:{epoch:1,identity:"lib"},ensureCurrentLibrary:async()=>{},currentFolderTree:async()=>tree,
  ensureArchiveChild:async(parent,name)=>(created.push([parent,name]),"new-"+name),
  ensureAuthorFolder:async(parent,profile)=>(created.push([parent,profile.handle]),parent+"-author"),
  EagleAdapter:{lock:async(kind,lib,root,handle,fn)=>fn()}};
 vm.createContext(ctx);vm.runInContext(source+"\nthis.initial=authorInitialGroup;this.group=ensureGroupedAuthorFolder;",ctx);
 for(const [handle,initial] of [["__zebra","Z"],["_7user","0-9"],["123","0-9"],["___","Others"],["???","Others"],["Alice","A"]])assert.equal(ctx.initial({handle,display:"非ASCII"}),initial);
 assert.equal(await ctx.group("root",{handle:"alice",display:"新名字"},1,true),"new-A-author");
 assert.equal(await ctx.group("root",{handle:"bob",display:"新名字"},1,true),"new-B-author");
 assert.equal(await ctx.group("root",{handle:"alice"},1,false),"root-author");
 assert.deepEqual(created,[["root","A"],["new-A","alice"],["root","B"],["new-B","bob"],["root","alice"]]);
 created.length=0;assert.equal(await ctx.group("root",{handle:"_7new"},1,true),"new-0-9-author");
 assert.deepEqual(created,[["root","0-9"],["new-0-9","_7new"]]);
});

test("missing permission uses only the ordinary camera tooltip and never a custom authorization popup",async()=>{
 const vm=require("node:vm"),source=fs.readFileSync(path.join(ext,"native-snapshot.js"),"utf8");
 const listenerSource=source.slice(source.indexOf('  browser.runtime.onMessage.addListener('));
 const toasts=[],hints=[],tips=[],camera={isConnected:true},article={},ctx={nativeResumeReceipts(){},nativeSnapshotVisuals:new Map(),nativeDismissedSnapshotTokens:new Set(["dismissed"]),nativeSelection:"active",nativeTransfer:"active",nativeInlineIntent:"active",nativeClearToast(){},ownedWrap:()=>({querySelector:()=>camera}),flashButtonTip:(btn,text)=>tips.push(text),
  nativeNoticeToken:null,nativeToastEl:{isConnected:true},actionText:(a)=>a,
  nativeToast:(text,opts)=>toasts.push({text,opts}),nativeShowDiagnostic:()=>hints.push("shown"),
  browser:{runtime:{id:"self",onMessage:{addListener:fn=>{ctx.listener=fn;}}}}};
 vm.createContext(ctx);vm.runInContext(listenerSource,ctx);
 const sender={id:"self"};
 await ctx.listener({kind:"native-error",token:"dismissed",reason:"permission"},sender);
 assert.equal(ctx.nativeSelection,"active");assert.equal(toasts.length,0);
 for(let i=0;i<2;i++){ctx.nativeSelection={article};await ctx.listener({kind:"native-error",token:"new"+i,reason:"permission"},sender);}
 assert.equal(hints.length,0);assert.equal(toasts.length,0);assert.equal(tips.length,2);assert.ok(tips.every(t=>/收藏设置.*允许单击截图/.test(t)&&!/右键|Alt\+Shift\+S/.test(t)));
 for(const reason of ["archive","baseline","geometry","capture","submit"])await ctx.listener({kind:"native-error",token:null,reason},sender);
 assert.equal(hints.length,5);assert.ok(toasts.every(t=>!t.opts.permission&&/^\d{2} · /.test(t.text)&&!/右键|扩展选项/.test(t.text)));
  const expected={"geometry-drift":"01","recycled":"03","identity-changed":"04","page-changed":"05","expired":"06","viewport":"07","occluded":"08","library-changed":"14"};for(const [reason,code] of Object.entries(expected)){await ctx.listener({kind:"native-error",token:null,reason},sender);assert.ok(toasts.at(-1).text.startsWith(code+" · "));}
  for(const [reason,code] of Object.entries({"occluded-hit":"08.01","occluded-paint":"08.02","occluded-fixed":"08.03","occluded-dialog":"08.04","occluded-top-layer":"08.05","occluded-behind":"08.06","occluded-pointer-none":"08.07","occluded-pseudo":"08.08","occluded-background":"08.09"})){await ctx.listener({kind:"native-error",token:null,reason,overlap:[1.1,2.2,8.3,9.4]},sender);assert.ok(toasts.at(-1).text.startsWith(code+" · "));assert.match(toasts.at(-1).text,/8.3×9.4 px/);}
  await ctx.listener({kind:"native-error",token:null,reason:"occluded-fixed",overlap:[1,2,"PRIVATE",4]},sender);assert.doesNotMatch(toasts.at(-1).text,/PRIVATE|交叠/);
});

test("capture overlay region uses real inward Edge pixels, exact Gecko CSS capture bounds and provably empty inset only",()=>{
 const vm=require("node:vm"),source=fs.readFileSync(path.join(ext,"native-snapshot.js"),"utf8"),a=source.indexOf("  function nativeCapturedBounds("),b=source.indexOf("  function nativeExternalOverlay(",a);const ctx={scrollX:0,scrollY:0};vm.createContext(ctx);vm.runInContext(source.slice(a,b)+"\nthis.bounds=nativeCapturedBounds;this.zero=nativeZeroClip;",ctx);
 assert.deepEqual({...ctx.bounds({rect:{x:21,y:101,width:100,height:100},scale:1})},{left:21,top:101,right:121,bottom:201});
 assert.equal(ctx.bounds({rect:{x:21,y:101,width:100,height:100},scale:1.25,viewport:{scrollX:0,scrollY:0}}).top,101.6);
 assert.equal(ctx.bounds({rect:{x:21,y:101,width:100,height:100},scale:1.25}).top,101);
 assert.equal(ctx.zero({clipPath:"inset(0px 100% 0px 0px)",filter:"none"}),true);
 for(const clipPath of ["inset(0px 99% 0px 0px)","inset(0px 100% 0px 0px round 2px)","polygon(0 0, 0 0, 0 0)","inset(0px 100px 0px 0px)"]){assert.equal(ctx.zero({clipPath}),false);}
 assert.equal(ctx.zero({clipPath:"inset(0px 100% 0px 0px)",filter:"blur(4px)"}),false);
});

test("visible content warning prevents hidden metadata poster even with authoritative singleton; explicit poster requests are bounded",()=>{
 const vm=require("node:vm"),source=fs.readFileSync(path.join(ext,"native-video-resolution.js"),"utf8"),inline=fs.readFileSync(path.join(ext,"native-inline-preview.js"),"utf8"),poster="https://pbs.twimg.com/media/ExampleHidden?format=jpg&name=orig",known=[{type:"video",poster}];known.complete=true;
 const warning={},article={contains:()=>true,querySelectorAll:selector=>selector.includes("mediaWarning")?[warning]:[]};const ctx={getStatusInfo:()=>({id:"123"}),isInQuotedTweet:()=>false,isInForeignStatusCard:()=>false,nativeVisibleVideoHint:()=>true,postMediaById:new Map([["123",known]]),URL};vm.createContext(ctx);const a=source.indexOf("  function nativePendingVideoPreview("),b=source.indexOf("  async function nativeResolvePendingMedia(",a);vm.runInContext(source.slice(a,b)+inline.slice(0,inline.indexOf("  function nativeObjectOffset("))+"\nthis.preview=nativePendingVideoPreview;this.poster=nativeNoticePosterURL;",ctx);
 const result=ctx.preview(article);assert.equal(result.length,1);assert.equal(result[0].gated,true);assert.equal(result[0].previewPoster,undefined);assert.equal(ctx.poster(poster),"https://pbs.twimg.com/media/ExampleHidden?format=jpg&name=small");assert.equal(ctx.poster("https://pbs.twimg.com.attacker.invalid/media/X?name=orig"),"");
});

test("browser-owned settings autosave serializes actual writes and rejects incomplete archive pair without false success",async()=>{
 const vm=require("node:vm"),src=fs.readFileSync(path.join(ext,"native-private-broker.js"),"utf8"),a=src.indexOf("  let nativeSettingsWriteTail="),b=src.indexOf("  function nativeSettingsPanelSender",a),calls=[],pending=[];const ctx={nativeFrameChanges:(mode,v)=>v,browser:{storage:{local:{set:v=>{calls.push(v);return new Promise((resolve,reject)=>pending.push({resolve,reject}));}}}}};vm.createContext(ctx);vm.runInContext(src.slice(a,b)+"\nthis.write=nativeSettingsWrite;",ctx);
 const p1=ctx.write({hidePromoted:false}),p2=ctx.write({hidePromoted:true});assert.equal(await ctx.write({authorFolderEnabled:true}),false);for(let i=0;i<5&&!pending.length;i++)await Promise.resolve();assert.equal(calls.length,1);pending[0].reject(Error("fixture storage failure"));assert.equal(await p1,false);for(let i=0;i<8&&pending.length<2;i++)await Promise.resolve();assert.equal(calls.length,2);pending[1].resolve();assert.equal(await p2,true);assert.deepEqual(calls,[{hidePromoted:false},{hidePromoted:true}]);
});

test("receipt overflow visibly aggregates exact counts and capture watchdog rearms until selection expires",()=>{
 const vm=require("node:vm"),s=fs.readFileSync(path.join(ext,"native-preview.js"),"utf8"),fn=s.slice(s.indexOf("  let nativePreviewArticle"),s.indexOf("  const nativeMediaAttempts"));let now=0;const seen=[],timers=[];const make=(id)=>{let classes=new Set();return {id,dataset:{},style:{},classList:{add:(...x)=>x.forEach(v=>classes.add(v)),remove:(...x)=>x.forEach(v=>classes.delete(v)),contains:v=>classes.has(v)},setAttribute(){},remove(){},querySelector:()=>null};};const ctx={customNotice:()=>true,nativeToastEl:null,nativeSelection:{expires:15000},nativeTransfer:{token:"test"},nativePreviewDelay:()=>600,nativePositionNotices(){},nativeLayoutPreview(){},nativeSafeMediaFailure:v=>v,nativePreviewStatus:(n,t,state)=>{n.state=state;n.textContent=t;},el:()=>make("aggregate"),document:{body:{append:n=>seen.push(n)},querySelector:()=>({textContent:""})},setTimeout:(f,ms)=>{timers.push({f,ms});return timers.length;},clearTimeout(){},actionText:(a,b)=>b,Date:{now:()=>now}};vm.createContext(ctx);vm.runInContext(fn+"\nthis.queue=nativeQueueReceipt;this.suspend=nativeSuspendReceipts;this.resume=nativeResumeReceipts;this.blocked=()=>nativeReceiptBlocked;",ctx);ctx.suspend();assert.equal(timers[0].ms,12000);now=13000;timers.shift().f();assert.equal(ctx.blocked(),true);assert.ok(timers[0].ms>=2000);now=16000;timers.shift().f();assert.equal(ctx.blocked(),false);assert.equal(ctx.nativeSelection,null);assert.equal(ctx.nativeTransfer,null);
 for(let i=0;i<35;i++)ctx.queue({kind:"media",node:make(String(i))},i===33?"confirmed":i===34?"failed":"duplicate","outcome",600);while(timers.length)timers.shift().f();const summary=seen.at(-1);assert.equal(summary.dataset.receiptKind,"aggregate");assert.equal(summary.dataset.previewState,"hint");assert.match(summary.textContent,/1 saved.*1 failed.*0 existing/);assert.equal(seen.length,34);
});
