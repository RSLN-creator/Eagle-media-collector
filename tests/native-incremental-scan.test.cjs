const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const root=path.resolve(__dirname,"..");
const source=fs.readFileSync(path.join(root,"save-twitter-media-to-eagle.user.js"),"utf8");
const fast=fs.readFileSync(path.join(root,"native-extension","native-incremental-scan.js"),"utf8");
const part=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)+a.length));
const common=part("  function postRoot(","  /* True when an element belongs")+
  part("  function isNestedPostRoot(","  function collectPostArticles(");
const legacy=part("  function queueArticleNode(","  function processPendingArticles(");
function workload(code){
  const count={qsa:0,visited:0,closest:0,query:0};
  const selector='article,[role="article"]';
  class N{
    constructor(id,tagName="DIV",role="",parent=null,own=false){
      Object.assign(this,{id,tagName,role,nodeType:1,parentElement:null,children:[],own});
      if(parent)this.move(parent);
    }
    move(parent){if(this.parentElement)this.parentElement.children.splice(this.parentElement.children.indexOf(this),1);this.parentElement=parent;if(parent)parent.children.push(this);}
    getAttribute(k){return k==="role"?this.role:null;}
    matches(sel){return sel===selector?this.tagName==="ARTICLE"||this.role==="article":
      sel==="article"?this.tagName==="ARTICLE":sel==='[role="article"]'?this.role==="article":sel.startsWith(".eagle-bar-wrap")&&this.own;}
    closest(sel){count.closest++;for(let n=this;n;n=n.parentElement)if(n.matches(sel))return n;return null;}
    *walk(){for(const x of this.children){yield x;yield* x.walk();}}
    querySelector(sel){count.query++;return [...this.walk()].find(n=>n.matches(sel))||null;}
    querySelectorAll(sel){count.qsa++;const list=[...this.walk()];count.visited+=list.length;return list.filter(n=>n.matches(sel));}
  }
  const timeline=new N("timeline"),events=[],posts=[];
  for(let i=0;i<40;i++){
    const w=new N("wrapper-"+i,"DIV","article",timeline),a=new N("post-"+i,"ARTICLE","",w),body=new N("body-"+i,"DIV","",a);
    for(let j=0;j<3;j++){
      const p=new N("player-"+i+"-"+j,"DIV","",body);
      for(let k=0;k<8;k++)new N(i+"-"+j+"-"+k,"DIV","",p);
      events.push(p);
    }
    const quote=new N("quote-"+i,"ARTICLE","",body);new N("quote-image-"+i,"IMG","",quote);
    events.push(quote,a,body,w);posts.push({w,a,body,quote});
  }
  events.push(timeline);
  const pendingArticles=new Set(),fn=new Function("pendingArticles","MAX_PENDING_ARTICLES",common+code+"\nreturn queueArticleNode;")(pendingArticles,400);
  const fire=node=>{pendingArticles.clear();return [fn(node),[...pendingArticles].map(a=>a.id).sort()];};
  const batch=events.map(fire),baselineStats={...count};
  // Remove an inner media subtree: observer receives the surviving target.
  const removed=posts[0].body.children[0];removed.move(null);const remove=fire(posts[0].body);
  // Reparent a whole nested quote across two semantic roots. Both mutation
  // targets must resolve to their current outer post; no stale root caching.
  const quote=posts[1].quote;quote.move(posts[2].body);
  const reparent=[fire(posts[1].body),fire(quote),fire(posts[2].body)];
  // Entire new wrapper mounted in a detached-to-mounted timeline subtree.
  const inserted=new N("container","DIV","",timeline),newW=new N("new-w","DIV","article",inserted),newA=new N("new-a","ARTICLE","",newW),q=new N("new-quote","ARTICLE","",newA);
  const add=[fire(inserted),fire(newA),fire(q)];
  const ignore=fire(new N("extension-ui","DIV","",posts[3].body,true));
  return {batch,baselineStats,remove,reparent,add,ignore};
}
test("native post-local mutation skips redundant subtree scans without changing queued roots",()=>{
  const a=workload(legacy),b=workload(fast);
  for(const k of ["batch","remove","reparent","add","ignore"])assert.deepEqual(b[k],a[k],k);
  assert.equal(b.batch.length,281);
  assert.equal(a.baselineStats.qsa,281);assert.equal(b.baselineStats.qsa,1);
  assert.equal(a.baselineStats.visited,5880);assert.equal(b.baselineStats.visited,1280);
  assert.deepEqual(b.remove,[true,["post-0"]]);
  assert.deepEqual(b.reparent,[[true,["post-1"]],[true,["post-2"]],[true,["post-2"]]]);
  assert.deepEqual(b.add,[[true,["new-a"]],[true,["new-a"]],[true,["new-a"]]]);
  assert.deepEqual(b.ignore,[false,[]]);
  console.log("40 posts, 281 deterministic events: subtree queries",a.baselineStats.qsa,"->",b.baselineStats.qsa,"descendants visited",a.baselineStats.visited,"->",b.baselineStats.visited);
});
