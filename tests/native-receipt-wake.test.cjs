const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const source=fs.readFileSync(path.join(__dirname,"../native-extension/native-receipt-wake.js"),"utf8");
function harness(){
  const library={epoch:7,recentValid:true};
  const ctx={library,setTimeout,clearTimeout};vm.createContext(ctx);
  vm.runInContext(source+"\nthis.wake=nativeAwaitRecent;this.publish=nativePublishRecent;this.claim=nativeRecordReceiptClaim;this.claimed=nativeReceiptClaimed;this.waiters=nativeReceiptWaiters;this.claims=nativeReceiptClaims;",ctx);
  return {ctx,library};
}
test("active receipt wait consumes only fresh current-epoch recent pages and removes its listener",async()=>{
  const {ctx,library}=harness();
  const seen=[];
  const promise=ctx.wake(7,100).then(v=>(seen.push(v),v));
  assert.equal(ctx.waiters.size,1);
  ctx.publish([{id:"wrong-epoch"}],6);
  library.recentValid=false;ctx.publish([{id:"failed-read"}],7);library.recentValid=true;
  await Promise.resolve();assert.equal(seen.length,0);
  const rows=Array.from({length:120},(_,i)=>({id:String(i)}));
  ctx.publish(rows,7);const result=await promise;
  assert.equal(result.length,100);assert.equal(result[0].id,"0");assert.equal(result[99].id,"99");
  assert.equal(ctx.waiters.size,0);
});
test("no observed fresh read falls back after bounded wait; concurrent waits and epoch change remain isolated",async()=>{
  const {ctx,library}=harness();
  const old=ctx.wake(7,15);
  library.epoch=8;
  const now=ctx.wake(8,100),other=ctx.wake(8,100);
  ctx.publish([{id:"new-library"}],8);
  assert.equal((await now)[0].id,"new-library");assert.equal((await other)[0].id,"new-library");
  assert.equal(await old,null);
  assert.equal(ctx.waiters.size,0);
});
test("fresh receipt ownership is tab-local, epoch-bound and bounded; active and pending claims share it",()=>{
  const {ctx,library}=harness();
  assert.equal(ctx.claimed("item-id"),false);ctx.claim("item-id");assert.equal(ctx.claimed("item-id"),true);
  library.epoch++;assert.equal(ctx.claimed("item-id"),false);
  for(let i=0;i<4100;i++)ctx.claim("item"+i);
  assert.equal(ctx.claims.size,4096);
  assert.equal(ctx.claimed("item0"),false);assert.equal(ctx.claimed("item4099"),true);
});
