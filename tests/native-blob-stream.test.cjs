const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const root=path.resolve(__dirname,"..","native-extension"),P=require("../native-extension/policy");
const bg=fs.readFileSync(path.join(root,"background.js"),"utf8");
const adapter=fs.readFileSync(path.join(root,"adapter.js"),"utf8");
function loadStream(limit=16,chunk=4){
  const ctx={EaglePolicy:{BLOB_RESPONSE_LIMIT:limit,BLOB_CHUNK_BYTES:chunk},Uint8Array,Error};
  vm.createContext(ctx);vm.runInContext(bg.slice(bg.indexOf("const sizeError="),bg.indexOf("const menuIds"))+"\nthis.stream=streamOriginalBlob;",ctx);return ctx.stream;
}
const bytes=(...data)=>new Uint8Array(data);
function response(chunks,{lengthHeader=null,ok=true}={}){
  let reads=0,releases=0;
  const res={ok,headers:{get:()=>lengthHeader},body:{getReader(){return {read:async()=>{const n=reads++;return n<chunks.length?{done:false,value:chunks[n]}:{done:true};},releaseLock(){releases++;}}}}};
  return {res,reads:()=>reads,releases:()=>releases};
}
test("blob streaming is opt-in for validated public image CDN GETs; unchanged generic limits",()=>{
  const valid=P.request({url:"https://pbs.twimg.com/media/Fixture.jpg?name=orig",method:"GET",responseType:"blob"});
  assert.equal(valid.blob,true);assert.equal(valid.binary,true);
  assert.equal(P.RESPONSE_LIMIT,32*1024*1024);assert.equal(P.BLOB_RESPONSE_LIMIT,128*1024*1024);assert.equal(P.BLOB_CHUNK_BYTES,1024*1024);
  assert.equal(P.request({url:"https://pbs.twimg.com/media/Fixture.jpg?name=orig",method:"GET",responseType:"arraybuffer"}).blob,false);
  for(const url of ["https://video.twimg.com/tweet_video/abc.mp4","https://pbs.twimg.com.evil.test/media/a.jpg","https://pbs.twimg.com/profile_images/a.jpg","http://localhost:41595/api/item/info?id=x","https://evil.test/a.jpg"]){
    assert.throws(()=>P.request({url,method:"GET",responseType:"blob"}));
  }
});
test("stream backpressure sends at most one bounded chunk before acknowledgement",async()=>{
  const fn=loadStream(),{res,reads,releases}=response([bytes(1,2,3,4,5),bytes(6,7,8,9)]);
  const pending=[],sent=[];
  const final=fn(res,(seq,offset,buf)=>new Promise(resolve=>{assert.equal(pending.length,0);sent.push([seq,offset,[...new Uint8Array(buf)]]);pending.push(resolve);}),new AbortController().signal);
  const settle=()=>new Promise(r=>setImmediate(r));
  await settle();assert.equal(reads(),1);assert.deepEqual(sent,[[0,0,[1,2,3,4]]]);
  pending.shift()();await settle();assert.equal(reads(),2);assert.deepEqual(sent[1],[1,4,[5,6,7,8]]);
  pending.shift()();await settle();assert.deepEqual(sent[2],[2,8,[9]]);
  pending.shift()();assert.equal(await final,9);assert.equal(releases(),1);
});
test("declared and streamed size caps abort without successful result; HTTP errors do not stream",async()=>{
  const fn=loadStream(8,4);
  let fixture=response([bytes(1)],{lengthHeader:"9"}),chunks=0;
  await assert.rejects(fn(fixture.res,async()=>chunks++,new AbortController().signal),{code:"image-size"});
  assert.equal(fixture.reads(),0);assert.equal(chunks,0);
  fixture=response([bytes(1,2,3,4),bytes(5,6,7,8,9)]);
  await assert.rejects(fn(fixture.res,async()=>chunks++,new AbortController().signal),{code:"image-size"});
  assert.equal(chunks,1);assert.equal(fixture.releases(),1);
  fixture=response([bytes(1,2)],{ok:false});
  assert.equal(await fn(fixture.res,async()=>chunks++,new AbortController().signal),0);assert.equal(fixture.reads(),0);
});
test("user cancellation while acknowledgement is outstanding leaves no succeeding stream",async()=>{
  const fn=loadStream(),fixture=response([bytes(1,2,3,4),bytes(5,6,7,8)]);
  const ctl=new AbortController();
  const stream=fn(fixture.res,()=>new Promise((resolve,reject)=>ctl.signal.addEventListener("abort",()=>reject(Error("cancelled")),{once:true})),ctl.signal);
  await new Promise(r=>setImmediate(r));ctl.abort();
  await assert.rejects(stream,/cancelled/);assert.equal(fixture.reads(),1);assert.equal(fixture.releases(),1);
});
function mockAdapter(){
 const sends=[],events={},details={};
 const port={onMessage:{addListener(fn){events.msg=fn;}},onDisconnect:{addListener(fn){events.disconnect=fn;}},postMessage(m){sends.push(m);},disconnect(){events.disconnect?.();}};
 const ctx={browser:{runtime:{connect(){return port;}}},EaglePolicy:{BLOB_CHUNK_BYTES:4,BLOB_RESPONSE_LIMIT:8},ArrayBuffer,Blob,queueMicrotask};
 vm.createContext(ctx);vm.runInContext(adapter.slice(adapter.indexOf("  function request(details)"),adapter.indexOf("  function lock("))+"\nthis.open=request;",ctx);
 return {open:ctx.open,sends,emit:m=>events.msg(m)};
}
test("isolated adapter assembles exact Blob bytes; rejects out-of-order or invalid messages",async()=>{
 const m=mockAdapter(),progress=[],got=[];
 m.open({responseType:"blob",onprogress:v=>progress.push(v.loaded),onload:v=>got.push(v),onerror:v=>got.push(v)});
 m.emit({kind:"chunk",sequence:0,offset:0,data:bytes(10,11,12,13).buffer});
 m.emit({kind:"chunk",sequence:1,offset:4,data:bytes(14,15).buffer});
 m.emit({kind:"result",response:{status:200,responseHeaders:"",length:6}});
 assert.deepEqual(progress,[4,6]);assert.deepEqual(m.sends.slice(1).map(x=>[x.sequence,x.received]),[[0,4],[1,6]]);
 assert.deepEqual([...new Uint8Array(await got[0].response.arrayBuffer())],[10,11,12,13,14,15]);assert.equal(got.length,1);
 const n=mockAdapter(),err=[];
 n.open({responseType:"blob",onload:v=>err.push(v),onerror:v=>err.push(v)});
 n.emit({kind:"chunk",sequence:1,offset:0,data:bytes(1).buffer});
 assert.equal(err[0].code,"image-stream");assert.equal(n.sends.length,1);
 const o=mockAdapter(),offsetErrors=[];
 o.open({responseType:"blob",onerror:v=>offsetErrors.push(v),onload:v=>offsetErrors.push(v)});
 o.emit({kind:"chunk",sequence:0,offset:1,data:bytes(1).buffer});assert.equal(offsetErrors[0].code,"image-stream");assert.equal(o.sends.length,1);
 const total=mockAdapter(),totalErrors=[];
 total.open({responseType:"blob",onerror:v=>totalErrors.push(v),onload:v=>totalErrors.push(v)});
 total.emit({kind:"chunk",sequence:0,offset:0,data:bytes(1).buffer});total.emit({kind:"result",response:{status:200,length:2}});
 assert.equal(totalErrors[0].code,"image-stream");
 const a=mockAdapter(),c=[];const handle=a.open({responseType:"blob",onprogress:()=>handle.abort(),onabort:()=>c.push("aborted"),onload:()=>c.push("bad")});
 a.emit({kind:"chunk",sequence:0,offset:0,data:bytes(1).buffer});a.emit({kind:"result",response:{status:200,length:1}});
 assert.deepEqual(c,["aborted"]);assert.equal(a.sends.length,1);
});
