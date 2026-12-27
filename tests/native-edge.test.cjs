const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const P=require("../native-extension/policy.js"),Journal=require("../native-extension/edge-session.js"),Locks=require("../native-extension/archive-lock.js");
test("Edge raster crop is inward, device-pixel exact and rejects uncertain or oversize viewport",()=>{
 const cap={rect:{x:20,y:34,width:352,height:290},scale:1.25,viewport:{width:1120,height:846,clientWidth:1120,clientHeight:846,scrollX:0,scrollY:20}};
 assert.deepEqual(P.edgeCrop(cap,1400,1058),{x:25,y:18,width:440,height:362});
 assert.throws(()=>P.edgeCrop(cap,1120,846)); // emulated rather than physical pixels
 assert.throws(()=>P.edgeCrop({...cap,rect:{...cap.rect,height:1000}},1400,1058));
 assert.throws(()=>P.edgeCrop({...cap,viewport:{...cap.viewport,scrollY:40}},1400,1058));
 assert.throws(()=>P.edgeCrop({...cap,viewport:{...cap.viewport,width:7000,height:7000}},8750,8750));
});
function storage(){
 const state={};return {state,async get(){return structuredClone(state)},async set(value){Object.assign(state,structuredClone(value));}};
}
test("Edge journal prevents re-grant after worker restart, clears only successful owner and fails closed",async()=>{
 const s=storage(),a=new Journal(s);await a.reserve("one");assert.deepEqual(s.state.eagleArchiveActiveV1,["one"]);
 const restarted=new Journal(s);await assert.rejects(restarted.reserve("one"),/uncertain/);
 await restarted.reserve("two");await restarted.release("two");assert.deepEqual(s.state.eagleArchiveActiveV1,["one"]);
 const bad={get:async()=>({}),set:async()=>{throw Error("storage write failure")}};
 const j=new Journal(bad);await assert.rejects(j.reserve("x"),/failure/);await assert.rejects(j.reserve("y"),/unavailable/);
});
test("journaled archive lock waits for durable reservation before granting and fail-closed after disconnect",async()=>{
 const s=storage(),journal=new Journal(s),coordinator=new Locks(x=>JSON.stringify(x),{journal});
 function makePort(){const events={},sent=[];return {sent,onMessage:{addListener:f=>events.msg=f},onDisconnect:{addListener:f=>events.dis=f},postMessage:m=>sent.push(m),emit:m=>events.msg(m),close:()=>events.dis()};}
 const p=makePort();coordinator.attach(p);p.emit({kind:"acquire",key:["one"]});assert.equal(p.sent.length,0);
 await new Promise(r=>setImmediate(r));assert.equal(p.sent[0].kind,"granted");assert.deepEqual(s.state.eagleArchiveActiveV1,['["one"]']);
 p.close();const next=new Locks(x=>JSON.stringify(x),{journal:new Journal(s)}),q=makePort();next.attach(q);q.emit({kind:"acquire",key:["one"]});
 await new Promise(r=>setImmediate(r));assert.equal(q.sent[0].kind,"error");assert.equal(q.sent.some(x=>x.kind==="granted"),false);
 const good=makePort();next.attach(good);good.emit({kind:"acquire",key:["two"]});
 await new Promise(r=>setImmediate(r));assert.equal(good.sent[0].kind,"granted");
 good.emit({kind:"release",success:true});await new Promise(r=>setImmediate(r));assert.equal(good.sent.at(-1).kind,"released");assert.deepEqual(s.state.eagleArchiveActiveV1,['["one"]']);
});
function uploadHarness(){
 const adapter=fs.readFileSync(path.join(__dirname,"../native-extension/adapter.js"),"utf8"),events={},sends=[];
 const port={onMessage:{addListener:f=>events.msg=f},onDisconnect:{addListener:f=>events.disconnect=f},postMessage:m=>sends.push(m),disconnect:()=>events.disconnect?.()};
 const ctx={browser:{runtime:{connect:()=>port}},EaglePlatform:{chromium:true},EaglePolicy:{BLOB_CHUNK_BYTES:1024*1024,BLOB_RESPONSE_LIMIT:128*1024*1024},ArrayBuffer,Blob,queueMicrotask};
 vm.createContext(ctx);vm.runInContext(adapter.slice(adapter.indexOf("  function request(details)"),adapter.indexOf("  function lock("))+"\nthis.open=request;",ctx);
 return {ctx,sends,send:m=>events.msg(m)};
}
test("Edge large POST transport bounds and acknowledges parts before one result",()=>{
 const h=uploadHarness(),data="x".repeat(9*1024*1024+9),results=[],errors=[];
 h.ctx.open({method:"POST",url:P.API_ORIGIN+"/api/item/addFromURL",data,onload:r=>results.push(r),onerror:e=>errors.push(e)});
 const start=h.sends[0];assert.equal(start.kind,"upload-start");assert.equal(start.data,undefined);assert.equal(start.length,data.length);
 let offset=0;const chunks=[];
 while(offset<data.length){h.send({kind:"upload-ack",offset});const c=h.sends.at(-1);assert.equal(c.kind,"upload-chunk");assert.equal(c.offset,offset);assert.ok(c.data.length<=1024*1024);chunks.push(c.data);offset+=c.data.length;}
 h.send({kind:"upload-ack",offset});h.send({kind:"result",response:{status:200}});
 assert.equal(chunks.join(""),data);assert.equal(results[0].status,200);assert.equal(errors.length,0);
 const bad=uploadHarness();bad.ctx.open({method:"POST",url:P.API_ORIGIN+"/api/item/addFromURL",data,onerror:e=>errors.push(e)});
 bad.send({kind:"upload-ack",offset:42});assert.equal(bad.sends.length,1);assert.equal(errors.at(-1).code,"image-stream");
});

test("Edge snapshot stops before submit after journal await or final chunk acknowledgement if active tab changed",async()=>{
 const src=fs.readFileSync(path.join(__dirname,"../native-extension/background.js"),"utf8");
 const body=src.slice(src.indexOf("async function captureSnapshot("),src.indexOf("function contentSender("));
 const tab={id:5,windowId:2,url:"https://x.com/fixture/status/1"},selection={intent:"trusted",documentId:"doc"};
 const big="x".repeat(8*1024*1024+11),small="png",capture={};
 async function probe(interruptAt,data){
  const handlers=new Set(),events=[],errors=[],receipts=new Map();
  const listeners={addListener(){},removeListener(){}},
    activation={addListener(fn){handlers.add(fn);},removeListener(fn){handlers.delete(fn);}};
  const interruption=()=>{for(const fn of handlers)fn({tabId:6,windowId:2});};
  const ctx={EaglePolicy:{...P,checkImage:()=>{}},EaglePlatform:{chromium:true},captures:new Set(),
    nativeLiveCaptureTab:async tab=>tab,nativeCaptureDocument:async()=>"doc",activeUnchanged:async()=>true,pendingReceipts:receipts,latestByTab:new Map(),edgeReceiptReady:Promise.resolve(),
    persistEdgeReceipts:async()=>{if(interruptAt==="journal")interruption();},
    edgeCropVisiblePNG:async()=>data,setTimeout:()=>{},notify:async(t,msg)=>errors.push(msg),badge:async()=>{},
    browser:{tabs:{onActivated:activation,onUpdated:listeners,onZoomChange:listeners,getZoom:async()=>1,
      captureVisibleTab:async()=>"privileged full viewport",sendMessage:async(id,msg,options)=>{
       assert.equal(id,tab.id);assert.equal(options.documentId,selection.documentId);
       events.push(msg.kind);
       if(msg.kind==="native-measure")return {token:"one",capture};
       if(msg.kind==="native-verify")return true;
       if(msg.kind==="native-submit-start")return {ok:true,offset:0};
       if(msg.kind==="native-submit-part"){
        const offset=msg.offset+msg.data.length;
        if(interruptAt==="final-ack"&&offset===data.length)interruption();
        return {ok:true,offset};
       }
       if(msg.kind==="native-submit-finish"||msg.kind==="native-submit")return {ok:true,state:"submitted"};
       throw Error("Unexpected message");
      }},windows:{onFocusChanged:listeners}}};
  vm.createContext(ctx);vm.runInContext(body+"\nthis.capture=captureSnapshot;",ctx);
  const result=await ctx.capture(tab,selection);
  assert.equal(handlers.size,0);
  return {events,errors,receipts,result};
 }
 for(const data of [small,big]){
  const afterJournal=await probe("journal",data);
  assert.equal(afterJournal.events.some(x=>x.startsWith("native-submit")),false);
  assert.equal(afterJournal.receipts.size,0);assert.match(afterJournal.result.error,/未提交截图/);
 }
 const afterAck=await probe("final-ack",big);
 assert.ok(afterAck.events.includes("native-submit-start"));assert.ok(afterAck.events.includes("native-submit-part"));
 assert.equal(afterAck.events.includes("native-submit-finish"),false);assert.equal(afterAck.receipts.size,0);
 assert.match(afterAck.result.error,/未提交截图/);
 for(const data of [small,big]){
  const valid=await probe(null,data);
  assert.equal(valid.result.ok,true);assert.equal(valid.errors.length,0);assert.equal(valid.receipts.get("one").state,"submitted");
  assert.equal(valid.events.at(-1),data===small?"native-submit":"native-submit-finish");
 }
});
