/* ISOLATED world. The script is never injected as page code. */
"use strict";
const EagleAdapter = (() => {
  const storage = Object.create(null), menu = new Map();
  const pending = [];
  let pendingSize=0, consume=null, started=false;
  window.addEventListener("message",e=>{
    // All page-side metadata is untrusted. This path can only harvest
    // candidates, never issue an Eagle request or trigger a snapshot.
    if(e.source!==window||e.origin!==location.origin||e.data?.type!=="rsln-eagle-metadata-v1")return;
    const {text,kind}=e.data;
    if(typeof text!=="string"||text.length>8*1024*1024||!["fetch","xhr"].includes(kind))return;
    if(consume){consume(text,kind);return;}
    while(pending.length&&(pendingSize+text.length>16*1024*1024||pending.length>=16))pendingSize-=pending.shift().text.length;
    pending.push({text,kind});pendingSize+=text.length;
  });
  const ready = browser.storage.local.get(null).then(values => {for(const [key,value] of Object.entries(values))storage[key]=value;started=true;});
  browser.storage.onChanged.addListener((changes,area)=>{
    if(area!=="local")return;
    for(const [key,change] of Object.entries(changes)){
      if(change.newValue===undefined)delete storage[key];else storage[key]=change.newValue;
    }
  });
  function get(key,fallback) {return Object.hasOwn(storage,key)?storage[key]:fallback;}
  function set(key,value) {
    if(!started)throw Error("Collector storage not ready");
    storage[key]=value;
    browser.storage.local.set({[key]:value}).catch(()=>console.warn("[Eagle] settings write failed"));
  }
  function subscribe(fn){
    consume=fn;
    for(const {text,kind} of pending.splice(0))fn(text,kind);
    pendingSize=0;
  }
  function request(details){
    let port,settled=false;
    const finish=(kind,value)=>{
      if(settled)return;
      settled=true;
      try{port?.disconnect();}catch{}
      try{details[kind]?.(value);}catch{}
    };
    try{
      port=browser.runtime.connect({name:"eagle-api-v1"});
      port.onMessage.addListener(m=>{
        if(m.kind==="progress"){if(!settled)details.onprogress?.({loaded:m.loaded});}
        else if(m.kind==="result")finish("onload",m.response);
        else finish(m.kind==="timeout"?"ontimeout":m.kind==="abort"?"onabort":"onerror");
      });
      port.onDisconnect.addListener(()=>finish("onerror"));
      port.postMessage({method:details.method,url:details.url,responseType:details.responseType,timeout:details.timeout,data:details.data});
    }catch{queueMicrotask(()=>finish("onerror"));}
    return {abort:()=>finish("onabort")};
  }
  // Block synthetic interaction with collector DOM controls. The shared source
  // also checks trusted save/category/shortcut events at the actual entrypoint.
  function guard(e){
    if(e.isTrusted)return;
    let t=e.target?.nodeType===1?e.target:e.target?.parentElement;
    if(t?.closest?.('.eagle-bar-wrap,.eagle-panel-mask,.eagle-quote-save-fab,.eagle-collage-fab,[id^="eagle-"]')){
      e.preventDefault();e.stopImmediatePropagation();
    }
  }
  for(const type of ["click","contextmenu","keydown","input","change","submit","pointerdown","pointerup"])document.addEventListener(type,guard,true);
  return Object.freeze({ready,get,set,request,subscribe,menu});
})();
