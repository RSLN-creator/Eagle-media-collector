const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const source=fs.readFileSync(path.join(__dirname,"../native-extension/observer.js"),"utf8");
const postURL=op=>"https://x.com/i/api/graphql/fixtureHash/"+op;
const payload=JSON.stringify({rest_id:"123",legacy:{extended_entities:{media:[{media_url_https:"https://pbs.twimg.com/media/fixture.jpg"}]}}});
function harness(page="https://x.com/home"){
  const emitted=[],cloned=[],requests=[],xhrReads=[],responseOverrides=new Map();
  const location=new URL(page);
  class XHR{
    constructor(){this.events=[];this._text=payload;}
    open(method,url){this.url=new URL(url,location.href).href;this.method=method;}
    addEventListener(kind,fn){this.events.push(fn);}
    send(){requests.push([this.method,this.url]);this.responseURL=responseOverrides.get(this.url)?.url||this.url;for(const fn of this.events.splice(0))fn();}
    getResponseHeader(){return responseOverrides.get(this.url)?.ct||"application/json";}
    get responseText(){xhrReads.push(this.url);return this._text;}
  }
  const window={XMLHttpRequest:XHR,postMessage:(message,origin)=>emitted.push({message,origin}),fetch:(input,init)=>{
    const url=new URL(input?.url||input,location.href).href,method=init?.method||input?.method||"GET";requests.push([method,url]);
    const override=responseOverrides.get(url)||{};
    return Promise.resolve({url:override.url||url,headers:{get:key=>key==="content-type"?override.ct||"application/json; charset=utf-8":null},
      clone(){cloned.push(url);return {body:new ReadableStream({start(c){c.enqueue(new TextEncoder().encode(payload));c.close();}})}}});
  }};
  vm.runInContext(source,vm.createContext({window,location,URL,TextDecoder,TextEncoder,ReadableStream}));
  return {window,location,emitted,cloned,xhrReads,requests,responseOverrides};
}
async function flush(){for(let i=0;i<3;i++)await new Promise(r=>setImmediate(r));}
test("only named GET post/media query responses are cloned; unknown, Viewer, DM, notifications and mutations untouched",async()=>{
  const h=harness(),allow=["TweetDetail","HomeTimeline","HomeLatestTimeline","UserTweets","UserMedia","Likes","SearchTimeline","Bookmarks","TweetResultByRestId","TweetResultsByRestIds"];
  const deny=["Viewer","NotificationsTimeline","DmInbox","DmConversation","AccountSettings","CreateTweet","DeleteTweet","FavoriteTweet","UnknownTimeline","SomeNewPostQuery","TweetDetailExtra"];
  for(const name of [...allow,...deny])await h.window.fetch(postURL(name));
  await h.window.fetch(postURL("TweetDetail"),{method:"POST"});
  await h.window.fetch("https://x.com/graphql?operation=TweetDetail");
  await h.window.fetch("https://x.com.attacker.invalid/i/api/graphql/hash/TweetDetail");
  await h.window.fetch("https://x.com/i/api/graphql/hash/TweetDetail/child");
  await h.window.fetch("https://x.com/i/api/graphql/hash/Viewer?operationName=TweetDetail");
  await flush();
  assert.deepEqual(h.cloned,allow.map(postURL));assert.equal(h.emitted.length,allow.length);
  assert.equal(h.requests.length,allow.length+deny.length+5);assert.ok(h.emitted.every(e=>e.origin==="https://x.com"&&e.message.kind==="fetch"));
});
test("requested and returned endpoint must match JSON; XHR only reads accepted GETs, private pages skip all",async()=>{
  const h=harness();
  const redirect=postURL("TweetDetail"),wrongType=postURL("UserTweets");
  h.responseOverrides.set(redirect,{url:postURL("Viewer")});h.responseOverrides.set(wrongType,{ct:"text/html"});
  await h.window.fetch(redirect);await h.window.fetch(wrongType);
  for(const [method,name] of [["GET","HomeTimeline"],["GET","Viewer"],["GET","NotificationsTimeline"],["GET","DmInbox"],["POST","TweetDetail"],["GET","TweetDetail"],["GET","UserTweets"]]){
    const xhr=new h.window.XMLHttpRequest();xhr.open(method,postURL(name));xhr.send();
  }
  await flush();assert.deepEqual(h.cloned,[]);assert.deepEqual(h.xhrReads,[postURL("HomeTimeline")]);assert.equal(h.emitted.length,1);
  for(const page of ["https://x.com/messages","https://x.com/notifications","https://x.com/settings","https://x.com/i/flow/login"]){
    const p=harness(page);await p.window.fetch(postURL("TweetDetail"));const xhr=new p.window.XMLHttpRequest();xhr.open("GET",postURL("HomeTimeline"));xhr.send();await flush();
    assert.equal(p.cloned.length,0);assert.equal(p.xhrReads.length,0);assert.equal(p.emitted.length,0);assert.equal(p.requests.length,2);
  }
});
test("explicit legacy read endpoints and API X origin remain compatible, no new requests",async()=>{
  const h=harness();
  const allow=["https://api.x.com/graphql/abc/TweetDetail","https://x.com/i/api/2/timeline/conversation/123.json","https://x.com/i/api/1.1/statuses/show.json"];
  for(const u of allow)await h.window.fetch(u);
  await h.window.fetch("https://x.com/i/api/2/timeline/notifications.json");
  await flush();
  assert.deepEqual(h.cloned,allow);assert.equal(h.emitted.length,3);assert.equal(h.requests.length,4);
});
