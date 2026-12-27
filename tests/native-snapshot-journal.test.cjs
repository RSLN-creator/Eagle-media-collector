const test=require("node:test"),assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs"),path=require("node:path"),Journal=require("../native-extension/snapshot-journal.js");
const key="a".repeat(64)+":101:native-png",other="b".repeat(64)+":101:native-png",A={tab:{id:1},documentId:"doc-a"},B={tab:{id:2},documentId:"doc-b"},T="a".repeat(36),U="b".repeat(36);
const storage=()=>{let state={};return {get:async()=>structuredClone(state),set:async value=>{state=structuredClone(value);}}};
test("native screenshot journal serializes independent tabs, persists pending/confirmed, blocks uncertain duplicate, clears exact deleted ID only",async()=>{
 const store=storage(),j=new Journal(store),act=(op,token,itemId,K=key,s=A)=>j.change({op,token,key:K,itemId},s);
 const [a,b]=await Promise.all([act("reserve",T),act("reserve",U,null,key,B)]);assert.equal(a.ok,true);assert.deepEqual(b,{ok:false,state:"reserved"});
 assert.equal((await act("writing",T,null,key,B)).ok,false);assert.equal((await act("writing",T)).ok,true);
 const restart=new Journal(store);assert.deepEqual(await restart.change({op:"reserve",token:U,key},B),{ok:false,state:"writing"});
 assert.equal((await act("unknown",T)).ok,true);assert.deepEqual(await act("reserve",U,null,key,B),{ok:false,state:"unknown"});
 assert.equal((await act("observed",U,"receipt",key,B)).ok,true);assert.deepEqual(await act("reserve",T),{ok:false,state:"confirmed"});
 assert.equal((await act("deleted",U,"wrong",key,B)).ok,false);assert.equal((await act("deleted",U,"receipt",key,B)).ok,true);assert.equal((await act("reserve",T)).ok,true);
 assert.equal((await act("reserve",U,null,other,B)).ok,true);assert.equal((await act("failed",U,null,other,B)).ok,true);assert.equal((await act("reserve",T,null,other,A)).ok,true);assert.equal((await act("writing",T,null,other,A)).ok,true);assert.equal((await act("not-sent",T,null,other,B)).ok,false);assert.equal((await act("not-sent",T,null,other,A)).ok,true);assert.equal((await act("reserve",U,null,other,B)).ok,true);
});
test("native exact screenshot type and canonical bare URL; photo ordinal, collage, old redraw, unrelated or deleted PNG excluded",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../native-extension/native-snapshot-state.js"),"utf8"),body=source.slice(source.indexOf("  function nativeNativeSnapshotSource("),source.indexOf("  async function nativeVerifyScreenshotID(")),P=require("../native-extension/policy.js"),ctx={EaglePolicy:P,statusIdOfUrl:u=>u.match(/status\/(\d+)/)?.[1]};vm.createContext(ctx);vm.runInContext(body+"\nthis.marker=nativeNativeSnapshotMarker;this.source=nativeNativeSnapshotSource",ctx);
 const row={id:"old",name:"@fixture 101 2026-01-03T00-00-00.000Z 原帖快照",url:"https://x.com/fixture/status/101",ext:"png",isDeleted:false};assert.equal(ctx.marker(row,{id:"101"}),true);
 for(const bad of [{...row,name:"ordinary PNG"},{...row,name:row.name.replace("原帖快照","可见内容快照")},{...row,name:row.name.replace("原帖快照","拼图")},{...row,url:row.url+"/photo/1"},{...row,url:row.url.replace("101","102")},{...row,isDeleted:true},{...row,ext:"jpg"},{...row,name:row.name.replace("101","102")}])assert.equal(ctx.marker(bad,{id:"101"}),false);
 assert.equal(ctx.marker({...row,name:"Renamed native screenshot",annotation:"原帖快照 / Native post screenshot\nSource: "+row.url},{id:"101"}),true);
});

test("real hard-delete V1 500 is absence only after complete same-library V2 exact-ID zero; failure and library switch remain unknown",async()=>{
 const src=fs.readFileSync(path.join(__dirname,"../native-extension/native-snapshot-state.js"),"utf8"),start=src.indexOf("  function nativeNativeSnapshotSource("),end=src.indexOf("  async function nativeLookupScreenshot("),v2=fs.readFileSync(path.join(__dirname,"../native-extension/native-v2-receipts.js"),"utf8"),lib={identity:"fixture",epoch:4,identityMode:"v2"};
 let response,swap=false,called=[];const ctx={library:lib,EaglePolicy:require("../native-extension/policy.js"),statusIdOfUrl:u=>u.match(/status\/(\d+)/)?.[1],ensureCurrentLibrary:async()=>{if(swap&&called.length>=2)lib.epoch=5;},apiGet:async url=>{called.push(url);if(url.startsWith("/api/item/info"))throw Error("HTTP 500");if(response instanceof Error)throw response;return response;}};vm.createContext(ctx);vm.runInContext(v2.slice(v2.indexOf("  function nativeV2Rows("),v2.indexOf("  function nativeV2LibraryMatches("))+src.slice(start,end)+"\nthis.verify=nativeVerifyScreenshotID;",ctx);
 const query=rows=>({status:"success",data:{data:rows,total:rows.length}}),run=()=>ctx.verify("id",{id:"101"},4,"fixture",true);
 response=query([]);assert.equal((await run()).state,"absent");assert.match(called[1],/id=id&fields=/);
 response=Error("timeout");called=[];assert.equal((await run()).state,"unknown");
 response={status:"success",data:{data:[],total:9}};called=[];assert.equal((await run()).state,"unknown");
 response=query([{id:"id",name:"known native",url:"https://x.com/fixture/status/101",ext:"png",isDeleted:false}]);called=[];assert.equal((await run()).state,"saved");
 response=query([]);swap=true;called=[];assert.equal((await run()).state,"unknown");
});

test("new trusted permission-help gesture reopens exact closed popup without replacing an unrelated confirmation",async()=>{
 const src=fs.readFileSync(path.join(__dirname,"../native-extension/background.js"),"utf8"),start=src.indexOf("async function openNativePermissionPrompt("),end=src.indexOf("async function nativePermissionMessage(");
 const tab={id:1,windowId:2,url:"https://x.com/a/status/1"},record={tab,token:"abc",at:Date.now()},prompts=new Map([[1,record]]);let configured="ext://native-permission.html#abc",opens=0,sets=0;
 const ctx={nativePermissionPrompts:prompts,EaglePolicy:{directCapturePage:()=>true},activeUnchanged:async()=>true,nativeCaptureGrant:{},nativePermissionURL:()=>"ext://native-permission.html",clearNativePermissionPrompt:async()=>{},browser:{permissions:{contains:async()=>false},action:{getPopup:async()=>configured,openPopup:async()=>{opens++;},setPopup:async()=>{sets++;}}}};vm.createContext(ctx);vm.runInContext(src.slice(start,end)+"\nthis.open=openNativePermissionPrompt;",ctx);
 assert.equal(await ctx.open(tab),true);assert.equal(opens,1);assert.equal(sets,0);configured="ext://private-confirm.html#other";assert.equal(await ctx.open(tab),false);assert.equal(opens,1);assert.equal(sets,0);
});

test("delayed video resolution cannot adopt recycled post or newly selected library during refresh; exact quote DOM identity rechecked",async()=>{
 const native=fs.readFileSync(path.join(__dirname,"../native-extension/native-video-resolution.js"),"utf8"),collector=fs.readFileSync(path.join(__dirname,"../native-extension/dist/collector.js"),"utf8"),start=collector.indexOf("  async function handleClick("),end=collector.indexOf("  async function doSaveAll(",start),identity=native.slice(0,native.indexOf("  function nativePendingVideoPreview("));
 function scenario(change){const lib={identity:"A",epoch:1,hasMore:false},classes=new Set(),article={isConnected:true,status:{id:"1",url:"https://x.com/a/status/1"}},btn={classList:{contains:c=>classes.has(c),add:(...cs)=>cs.forEach(c=>classes.add(c)),remove:(...cs)=>cs.forEach(c=>classes.delete(c))}},target={type:"video",url:"https://video.twimg.com/ext_tw_video/123/a.mp4"},states=[],saves=[];
  const ctx={library:lib,location:{href:"https://x.com/home"},getStatusInfo:a=>a.status,quoteScopeStatus:new WeakMap(),getCfg:()=>false,actionText:a=>a,nativeReportPrivateError(){},setButtonTip(){},flashButtonTip(){},syncButton(){},setTimeout(){},nativePendingVideoPreview:()=>[{}],collectMedia:()=>({pending:1,targets:[]}),nativeResolvePendingMedia:async()=>({pending:0,targets:[target]}),beginSavePreview:()=>({status:(...x)=>states.push(x),replace(){}}),refreshLibrary:async()=>{if(change==="epoch"){lib.identity="B";lib.epoch=2;}if(change==="recycle")article.status={id:"2",url:"https://x.com/b/status/2"};},revalidateCachedCandidates:async()=>{},doSaveAll:(...x)=>saves.push(x),nativeTopArticle:a=>a.parent,cardStatus:c=>c.live,canonicalPost:(id,handle)=>({id,url:"https://x.com/"+handle+"/status/"+id})};vm.createContext(ctx);vm.runInContext(identity+collector.slice(start,end)+"\nthis.click=handleClick;this.record=nativeMediaClickRecord;this.still=nativeMediaClickStill;",ctx);return {article,btn,ctx,states,saves};}
 for(const type of ["epoch","recycle"]){const s=scenario(type);await s.ctx.click(s.btn,s.article);assert.equal(s.saves.length,0);assert.equal(s.states.at(-1)[2],"failed");}
 const stable=scenario(null);await stable.ctx.click(stable.btn,stable.article);assert.equal(stable.saves.length,1);assert.equal(stable.saves[0][6],1);assert.equal(stable.saves[0][7].status.id,"1");
 const quote=scenario(null),outer={isConnected:true,status:{id:"9",url:"https://x.com/main/status/9"},contains:c=>c===quote.article};quote.article.parent=outer;quote.article.live={id:"1",handle:"a"};quote.ctx.quoteScopeStatus.set(quote.article,quote.article.status);const record=quote.ctx.record(quote.article);assert.ok(record);quote.article.live={id:"2",handle:"b"};assert.equal(quote.ctx.still(record),false);
});
