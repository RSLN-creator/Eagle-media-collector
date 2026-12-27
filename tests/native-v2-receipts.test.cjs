const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const source=fs.readFileSync(path.join(__dirname,"../native-extension/native-v2-receipts.js"),"utf8");
const url="https://x.com/fixture/status/123/photo/1",status={id:"123",url:"https://x.com/fixture/status/123"},entry={type:"image",name:"test"};
const row=(id,extra={})=>({id,name:"test",url,ext:"jpg",isDeleted:false,annotation:"private ignored",...extra});
const response=(rows,total=rows.length)=>({status:"success",data:{total,data:rows}});
function harness(){
 const library={identityMode:"v2",identity:"fixture-library",epoch:7},results=[],calls=[],indexed=[],claims=new Set();
 const ctx={library,EaglePolicy:{source:u=>u===url},mediaWebsite:()=>url,mediaPermalink:u=>u===url?{id:"123",mediaKind:"photo",mediaIndex:1}:null,
  ensureCurrentLibrary:async()=>{},apiGet:async p=>{calls.push(p);const value=results.shift();if(value instanceof Error)throw value;return value;},
  nativeReceiptClaimed:id=>claims.has(id),itemMatchesSaveEntry:(e,r)=>r.ext==="jpg"&&r.url===url,indexItem:r=>indexed.push(r)};
 vm.createContext(ctx);vm.runInContext(source+"\nthis.prepare=nativePrepareExactReceipt;this.read=nativeReadExactReceipt;this.parse=nativeV2Rows;",ctx);
 return {ctx,library,results,calls,indexed,claims,keys:new Set()};
}
test("bounded exact V2 receipt excludes older IDs and returns one verified ID only; discarded fields never escape",async()=>{
 const h=harness();h.results.push(response([row("old")]));await h.ctx.prepare([entry],status,h.keys,7);
 assert.ok(h.keys.nativeExact);assert.equal(h.keys.nativeExact.baseline.has("old"),true);assert.equal(h.keys.has("old"),true);
 h.results.push(response([row("old")]));assert.equal((await h.ctx.read([entry],"123",h.keys)).length,0);
 h.results.push(response([row("old"),row("new")]),response([row("new")]));
 const actual=await h.ctx.read([entry],"123",h.keys);assert.equal(actual[0].id,"new");assert.equal(actual[0].annotation,undefined);
 assert.equal(h.indexed[0].id,"new");assert.match(h.calls.at(-1),/id=new/);
 assert.match(h.calls[0],/url=/);assert.doesNotMatch(h.calls[0],/fields=/);
});
test("incomplete, invalid, unrelated or wrong-type results fail closed to old receipt lookup",async()=>{
 for(const bad of [response([row("x")],2),response([row("x",{url:url+"/extra"})]),response([row("x",{isDeleted:undefined})]),new Error("HTTP500")]){
  const h=harness();h.results.push(bad);await h.ctx.prepare([entry],status,h.keys,7);assert.equal(h.keys.nativeExact,undefined);
 }
 const h=harness();h.results.push(response([]));await h.ctx.prepare([entry],status,h.keys,7);
 h.results.push(response([row("x"),row("y")]));assert.equal(await h.ctx.read([entry],"123",h.keys),null);assert.equal(h.keys.nativeExact.active,false);
 const j=harness();j.results.push(response([]));await j.ctx.prepare([entry],status,j.keys,7);
 j.results.push(response([row("x",{ext:"mp4"})]));assert.equal(await j.ctx.read([entry],"123",j.keys),null);
});
test("changed library, bad ID verification, existing claim, or deleted record never confirms",async()=>{
 const h=harness();h.results.push(response([]));await h.ctx.prepare([entry],status,h.keys,7);
 h.library.epoch++;assert.equal(await h.ctx.read([entry],"123",h.keys),null);assert.equal(h.indexed.length,0);
 const j=harness();j.results.push(response([]));await j.ctx.prepare([entry],status,j.keys,7);
 j.results.push(response([row("x")]),response([row("different")]));assert.equal(await j.ctx.read([entry],"123",j.keys),null);assert.equal(j.indexed.length,0);
 const k=harness();k.results.push(response([]));await k.ctx.prepare([entry],status,k.keys,7);
 k.claims.add("x");k.results.push(response([row("x"),row("deleted",{isDeleted:true})]));assert.equal((await k.ctx.read([entry],"123",k.keys)).length,0);
});
test("old V1, multiple targets and fourth read retain the established V1 fallback",async()=>{
 const h=harness();h.library.identityMode="legacy";await h.ctx.prepare([entry],status,h.keys,7);assert.equal(h.calls.length,0);
 h.library.identityMode="v2";await h.ctx.prepare([entry,entry],status,h.keys,7);assert.equal(h.calls.length,0);
 h.results.push(response([]));await h.ctx.prepare([entry],status,h.keys,7);
 for(let i=0;i<3;i++){h.results.push(response([]));assert.equal((await h.ctx.read([entry],"123",h.keys)).length,0);}
 assert.equal(await h.ctx.read([entry],"123",h.keys),null);assert.equal(h.calls.length,4);
});
