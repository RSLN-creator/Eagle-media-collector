const test = require("node:test");
const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("a post guard reads the live ordinary card once; quote guards check both cards and the current quote link", () => {
  const node = (id, handle) => ({isConnected:true, status:{id, url:"https://x.com/"+handle+"/status/"+id}});
  const outer = node("10", "owner"), inner = node("20", "guest");
  const reads = [];
  let quoteLink = {id:"20", handle:"guest"}, contained = true;
  outer.contains = candidate => contained && candidate === inner;
  const ctx = {
    library:{epoch:3, identity:"one"}, location:{href:"https://x.com/home"},
    quoteScopeStatus:new Map([[inner, inner.status]]), nativeTopArticle:()=>outer,
    getStatusInfo:n=>(reads.push(n), n.status), cardStatus:()=>quoteLink,
    canonicalPost:(id,handle)=>({url:"https://x.com/"+handle+"/status/"+id}),
  };
  vm.runInNewContext(readFileSync(path.join(__dirname, "../native-extension/native-video-resolution.js"), "utf8"), ctx);
  const ordinary = ctx.nativeMediaClickRecord(outer);
  assert.ok(ordinary);
  assert.deepEqual(reads.splice(0), [outer, outer]);
  assert.equal(ctx.nativeMediaClickStill(ordinary), true);
  assert.deepEqual(reads.splice(0), [outer]);
  const quote = ctx.nativeMediaClickRecord(inner);
  assert.ok(quote);
  reads.length = 0;
  assert.equal(ctx.nativeMediaClickStill(quote), true);
  assert.deepEqual(reads.splice(0), [outer, inner]);
  quoteLink = {id:"20", handle:"different"};
  assert.equal(ctx.nativeMediaClickStill(quote), false);
  quoteLink = {id:"20", handle:"guest"}; contained = false;
  assert.equal(ctx.nativeMediaClickStill(quote), false);
  ctx.library.identity = "two"; reads.length = 0;
  assert.equal(ctx.nativeMediaClickStill(ordinary), false);
  assert.deepEqual(reads, []);
});
