const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const script=fs.readFileSync(path.join(__dirname,'..','save-twitter-media-to-eagle.user.js'),'utf8'),end=script.lastIndexOf('\n})();');
function fixture(firstStatus=429){
  const h={calls:[],nextStatus:firstStatus};
  const context={window:{},document:{readyState:'loading',addEventListener(){}},h,URL,console,Blob,AbortController,AbortSignal,setTimeout,clearTimeout,
    GM_xmlhttpRequest:r=>{h.calls.push({url:r.url,method:r.method});r.onload({status:h.nextStatus,responseHeaders:'Retry-After: 4\r\n',responseText:'not-json',response:new Uint8Array([1,2,3]).buffer});return {abort(){r.onabort?.();}};}};
  vm.runInNewContext(script.slice(0,end)+'\nh.api={image:loadImageBlob,post:apiPost,get:apiGet,delay:submissionGapMs,after:retryAfterMs,submit:submitOne,pace:paceSubmission};'+script.slice(end),context);return h;
}
test('ordinary paced submissions use inclusive 350–500ms jitter',()=>{
  const h=fixture();const samples=Array.from({length:200},h.api.delay);
  assert.ok(samples.every(n=>Number.isInteger(n)&&n>=350&&n<=500));assert.ok(new Set(samples).size>1);
});
test('CDN 429 honors retry-after and prevents a follow-up request within the window',async()=>{
  const h=fixture();assert.equal(h.api.after('Retry-After: 4\r\n'),4000);
  await assert.rejects(h.api.image('https://pbs.twimg.com/media/Fake.jpg'),/429/);
  await assert.rejects(h.api.image('https://pbs.twimg.com/media/Fake2.jpg'),/429/);
  assert.equal(h.calls.length,1);
});
test('Eagle GET and POST back off independently, never immediately retry a rejected write',async()=>{
  const h=fixture();await assert.rejects(h.api.post('/api/item/addFromURL',{}),/429/);
  await assert.rejects(h.api.post('/api/item/addFromURL',{}),/429/);
  assert.equal(h.calls.length,1);await assert.rejects(h.api.get('/api/item/list'),/429/);
  await assert.rejects(h.api.get('/api/item/list'),/429/);assert.equal(h.calls.length,2);
});
test('HTTP 200 without recognized JSON is not advertised as an accepted Eagle submission',async()=>{
  const h=fixture(200);await assert.rejects(h.api.post('/api/item/addFromURL',{}),/响应格式无法识别/);assert.equal(h.calls.length,1);
});
test('tab-wide queue serializes three separate simultaneous clicks with the shared pacing interval',async()=>{
  const h=fixture(),starts=[];let active=0,peak=0;
  await Promise.all(Array.from({length:3},()=>h.api.pace(async()=>{starts.push(Date.now());active++;peak=Math.max(peak,active);await new Promise(r=>setTimeout(r,5));active--;})));
  assert.equal(peak,1);assert.equal(starts.length,3);
  assert.ok(starts[1]-starts[0]>=350&&starts[2]-starts[1]>=350,JSON.stringify(starts));
});
test('live X page receives no privileged fixture global',()=>{
  const window={},context={window,document:{readyState:'loading',addEventListener(){}},location:{protocol:'https:',pathname:'/home'},URL,console};
  vm.runInNewContext(script,context);assert.equal(window.__eagleMedia,undefined);
});
