/* MAIN world: observes ONLY X's own JSON responses; no extension APIs. */
(() => {
  "use strict";
  const EVENT = "rsln-eagle-metadata-v1";
  const allowed = u => {
    try { const v=new URL(u, location.href); return v.origin===location.origin || ["https://api.x.com","https://api.twitter.com"].includes(v.origin); }
    catch { return false; }
  };
  const matching=(url,ct)=>{
    if(!allowed(url))return false;
    // Never inspect login/account settings, direct-message pages or matching
    // private API operations; only post/media-oriented network responses.
    let path;try{path=new URL(url,location.href).pathname;}catch{return false;}
    if(/(?:^|\/)(?:messages|settings|oauth|login|logout)(?:\/|$)|\/i\/flow\//i.test(location.pathname)||
       /direct.?message|(?:^|\/)(?:dm|messages|oauth|login|logout|account|settings|auth)[^/]*(?:\/|$)/i.test(path))return false;
    return /graphql|Tweet|Timeline|Search|\/statuses\/|\/timeline\//i.test(path)&&(/json/i.test(ct||"")||/graphql|Tweet|Timeline|Search/i.test(path));
  };
  const limit=32*1024*1024;
  const send=(text,kind)=>{
    if(typeof text!=="string"||text.length>limit||(!text.includes("twimg.com")&&!text.includes("rest_id")))return;
    // This channel only carries already page-visible data back into the isolated
    // collector. It never carries credentials, requests, Eagle data or pixels.
    window.postMessage({type:EVENT,text,kind},location.origin);
  };
  const originalFetch=window.fetch;
  if(typeof originalFetch==="function"){
    window.fetch=function(...args){
      const p=originalFetch.apply(this,args);
      p.then(res=>{
        try{
          if(!matching(res.url||(args[0]?.url||args[0]),res.headers.get("content-type")))return;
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
    const open=xhr.open,sendOriginal=xhr.send,urls=new WeakMap();
    xhr.open=function(method,url,...rest){urls.set(this,String(url));return open.call(this,method,url,...rest);};
    xhr.send=function(...args){
      this.addEventListener("load",()=>{try{if(matching(this.responseURL||urls.get(this),this.getResponseHeader("content-type")))send(this.responseText,"xhr");}catch{}},{once:true});
      return sendOriginal.apply(this,args);
    };
  }
})();
