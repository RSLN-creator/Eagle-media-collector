/* MAIN world: observes ONLY X's own JSON responses; no extension APIs. */
(() => {
  "use strict";
  const EVENT = "rsln-eagle-metadata-v1";
  // These named, read-only operations provide post/media metadata. Never
  // clone arbitrary GraphQL responses: unknown operations, Viewer/account,
  // DM/notification timelines and mutations are deliberately out of scope.
  const postQueries=new Set([
    "TweetDetail","TweetResultByRestId","TweetResultByRestIds","TweetResultsByRestIds",
    "HomeTimeline","HomeLatestTimeline","UserTweets","UserTweetsAndReplies","UserMedia","UserLikes","Likes",
    "SearchTimeline","Bookmarks","BookmarksTimeline","BookmarkFolderTimeline","ListLatestTweetsTimeline",
    "CommunityTweetsTimeline"
  ]);
  const privatePage=()=>/(?:^|\/)(?:messages|notifications|settings|oauth|login|logout)(?:\/|$)|\/i\/flow\//i.test(location.pathname);
  const readEndpoint=(url,method)=>{
    if(privatePage()||String(method||"GET").toUpperCase()!=="GET")return null;
    try{
      const v=new URL(url,location.href);
      if(v.username||v.password||!(v.origin===location.origin||["https://api.x.com","https://api.twitter.com"].includes(v.origin)))return null;
      const path=v.pathname,match=path.match(/^(?:\/i\/api)?\/graphql\/[A-Za-z0-9_-]{1,128}\/([A-Za-z][A-Za-z0-9]*)\/?$/);
      if(match)return postQueries.has(match[1])?path.replace(/\/$/,""):null;
      // Narrow historical read-only post/media endpoints, not arbitrary API
      // JSON or general account/timeline namespaces.
      if(/^(?:\/i\/api)?\/(?:1\.1\/statuses\/(?:show(?:\/\d+)?|user_timeline|home_timeline)\.json|1\.1\/favorites\/list\.json|2\/timeline\/(?:conversation|profile|media)\/\d+\.json|2\/timeline\/home(?:_latest)?\.json|2\/search\/adaptive\.json)$/.test(path))return path;
    }catch{}
    return null;
  };
  const matching=(original,response,method,ct)=>{
    const request=readEndpoint(original,method);
    return !!request&&request===readEndpoint(response,method)&&/^(?:application|text)\/(?:[a-z0-9.+-]*\+)?json(?:\s*;|\s*$)/i.test(String(ct||""));
  };
  const limit=32*1024*1024;
  const send=(text,kind)=>{
    if(privatePage()||typeof text!=="string"||text.length>limit||(!text.includes("twimg.com")&&!text.includes("rest_id")))return;
    // This channel only carries already page-visible data back into the isolated
    // collector. It never carries credentials, requests, Eagle data or pixels.
    window.postMessage({type:EVENT,text,kind},location.origin);
  };
  const originalFetch=window.fetch;
  if(typeof originalFetch==="function"){
    window.fetch=function(...args){
      const p=originalFetch.apply(this,args);
      let url,method;try{url=args[0]?.url||args[0];method=args[1]?.method||args[0]?.method||"GET";if(!readEndpoint(url,method))return p;}catch{return p;}
      p.then(res=>{
        try{
          if(!matching(url,res.url,method,res.headers.get("content-type")))return;
          const declared=Number(res.headers.get("content-length"));
          if(declared>limit)return;
          // Read at most limit; do not buffer an arbitrarily large network response.
          const stream=res.clone().body;
          if(!stream?.getReader)return;
          const reader=stream.getReader(),decoder=new TextDecoder();
          let bytes=0,parts=[];
          (async()=>{try{for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;
            if(bytes>limit){reader.cancel().catch(()=>{});return;}parts.push(decoder.decode(value,{stream:true}));}
            parts.push(decoder.decode());send(parts.join(""),"fetch");
          }catch{}finally{try{reader.releaseLock();}catch{}}})();
        }catch{}
      }).catch(()=>{});
      return p;
    };
  }
  const xhr=window.XMLHttpRequest?.prototype;
  if(xhr){
    const open=xhr.open,sendOriginal=xhr.send,requests=new WeakMap();
    xhr.open=function(method,url,...rest){const result=open.call(this,method,url,...rest);requests.set(this,{method,url:String(url)});return result;};
    xhr.send=function(...args){
      const request=requests.get(this);
      if(request&&readEndpoint(request.url,request.method))this.addEventListener("load",()=>{try{
        if(requests.get(this)===request&&matching(request.url,this.responseURL,request.method,this.getResponseHeader("content-type")))send(this.responseText,"xhr");
      }catch{}},{once:true});
      return sendOriginal.apply(this,args);
    };
  }
})();
