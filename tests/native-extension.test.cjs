const test=require("node:test"), assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),{execFileSync}=require("node:child_process");
const root=path.resolve(__dirname,".."),ext=path.join(root,"native-extension");
const P=require("../native-extension/policy"), M=require("../native-extension/migration");
function get(url,extra={}){return P.request({method:"GET",url,...extra})}
function post(path,payload){return P.request({method:"POST",url:"http://localhost:41595"+path,data:JSON.stringify(payload)})}
test("native permission scope and request allowlist",()=>{
  const manifest=JSON.parse(fs.readFileSync(path.join(ext,"manifest.json"),"utf8"));
  assert.equal(manifest.version,"4.0.0");
  assert.equal(manifest.manifest_version,3);
  assert.equal(manifest.browser_specific_settings.gecko.strict_min_version,"128.0");
  assert.ok(manifest.permissions.includes("activeTab"));
  assert.ok(!manifest.permissions.includes("tabs")&&!manifest.permissions.includes("cookies")&&!manifest.permissions.includes("webRequest"));
  assert.ok(!JSON.stringify(manifest).includes("<all_urls>"));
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
  for(const change of [{left:-.01},{top:-1},{bottom:800},{right:1100},{visualScale:2},{visualX:4},{scale:.8},{scale:5}]){
    assert.throws(()=>P.geometry({...sample,...change}));
  }
});
test("native PNG verifies exact dimensions; whole-viewport fallback is rejected",()=>{
  const header=Buffer.alloc(24);Buffer.from([137,80,78,71,13,10,26,10]).copy(header);
  header.writeUInt32BE(13,8);header.write("IHDR",12);header.writeUInt32BE(600,16);header.writeUInt32BE(480,20);
  const png="data:image/png;base64,"+header.toString("base64");
  assert.equal(P.checkImage(png,{rect:{width:400,height:320},scale:1.5}),true);
  assert.throws(()=>P.checkImage(png,{rect:{width:1024,height:768},scale:1}));
  assert.throws(()=>P.checkImage("data:image/jpeg;base64,AA==",{rect:{width:400,height:320},scale:1.5}));
});
test("explicit settings migration preserves existing OFF, unknown keys ignored, invalid rejects",()=>{
  assert.deepEqual({...M.validate({schema:1,values:{hidePromoted:false,notificationMode:"official",authorRootId:"root",authorGroupEnabled:true,authorQuarterEnabled:true,ignored:0}})},
    {hidePromoted:false,notificationMode:"official",authorRootId:"root",authorGroupEnabled:true,authorQuarterEnabled:true});
  assert.throws(()=>M.validate({hidePromoted:"false"}));
  assert.throws(()=>M.validate({schema:2,values:{}}));
  assert.throws(()=>M.validate({assetReceipts:[[1,{itemId:"a"}]]}));
});
test("generated extension shares collector logic, strips redraw and untrusted public seam, includes MIT",()=>{
  execFileSync(process.execPath,[path.join(ext,"build.cjs")]);
  const dist=path.join(ext,"dist"),code=fs.readFileSync(path.join(dist,"collector.js"),"utf8");
  for(const unit of ["function composeCollage","function handleClick","function ensureGroupedAuthorFolder","function submitVisibleSnapshot","function measureNative","EagleAdapter.ready.then","if(!ev.isTrusted)return;"]){assert.ok(code.includes(unit),unit);}
  for(const unit of ["function renderVisibleSnapshot","function saveVisibleSnapshot","function snapshotTarget","window.__eagleMedia =","GM_registerMenuCommand("])assert.ok(!code.includes(unit),unit);
  assert.ok(fs.readFileSync(path.join(dist,"LICENSE"),"utf8").includes("Frostleaf0929"));
  assert.ok(fs.readFileSync(path.join(dist,"ATTRIBUTION.txt"),"utf8").includes("No official Eagle extension code"));
  for(const file of ["collector.js","policy.js","adapter.js","observer.js","background.js","options.js","migration.js"])execFileSync(process.execPath,["--check",path.join(dist,file)]);
});

test("native snapshot dispatch distinguishes category pending, accepted submission and failure",async()=>{
  const vm=require("node:vm"),src=fs.readFileSync(path.join(ext,"native-snapshot.js"),"utf8");
  const fn=src.slice(src.indexOf("  async function acceptNative("),src.indexOf("  // The settings button"));
  function scenario({category=false,accepted=true,epoch=1}={}){
    let submits=0,opened=false;
    const selection={token:"t",article:{},status:{id:"101",url:"https://x.com/fixture/status/101"},profile:{handle:"fixture"},published:{value:"2026-01-02"},capturedAt:"2026-01-03T00:00:00Z",clickEpoch:1,options:{askCategory:category}};
    const ctx={nativeSelection:selection,nativeMatch:()=>true,EaglePolicy:{checkImage(){}},snapshotJobs:new Set(),snapshotPending:new Set(),
      snapshotFileName:()=>"name",sameCollagePost:()=>true,ensureCurrentLibrary:async()=>{},library:{epoch},
      openCategoryPanel(targets,article,confirm){opened=true;assert.equal(targets[0].url,"");ctx.confirm=confirm;},
      beginSavePreview:()=>({}),submitVisibleSnapshot:async()=>{submits++;return accepted;}};
    vm.createContext(ctx);vm.runInContext(fn+"\nthis.accept=acceptNative;",ctx);
    return {ctx,call:()=>ctx.accept({token:"t",capture:{},data:"private-png"}),stats:()=>({submits,opened})};
  }
  const good=scenario();assert.equal((await good.call()).state,"submitted");assert.deepEqual(good.stats(),{submits:1,opened:false});
  const bad=scenario({accepted:false});await assert.rejects(bad.call(),/did not accept/);assert.deepEqual(bad.stats(),{submits:1,opened:false});
  const pending=scenario({category:true});assert.equal((await pending.call()).state,"category-pending");assert.deepEqual(pending.stats(),{submits:0,opened:true});
  await pending.ctx.confirm({});assert.equal(pending.stats().submits,1);
  const switched=scenario({epoch:2});await assert.rejects(switched.call(),/library changed/);assert.equal(switched.stats().submits,0);
});
