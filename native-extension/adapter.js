/* ISOLATED world. The script is never injected as page code. */
"use strict";
const EagleAdapter = (() => {
  const storage = Object.create(null), menu = new Map(),draft=Object.create(null);
  const framed=typeof EagleFrame!=="undefined"&&EagleFrame.active();
  const panel=typeof EagleSettingsPanel!=="undefined"&&location.href.split("#")[0]===browser.runtime.getURL("settings-popup.html");
  const privateSettings=location.href===browser.runtime.getURL("private.html")+"#settings"&&window===top;const autoSettings=panel||privateSettings;
  const staged=framed||location.href.split("#")[0]===browser.runtime.getURL("private.html")&&!privateSettings;
  const pending = [];
  let pendingSize=0, consume=null, started=false;
  window.addEventListener("message",e=>{
    // All page-side metadata is untrusted. This path can only harvest
    // candidates, never issue an Eagle request or trigger a snapshot.
    if(e.source!==window||e.origin!==location.origin||e.data?.type!=="rsln-eagle-metadata-v1")return;
    const {text,kind}=e.data;
    if(typeof text!=="string"||text.length>32*1024*1024||!["fetch","xhr"].includes(kind))return;
    if(consume){consume(text,kind);return;}
    while(pending.length&&(pendingSize+text.length>32*1024*1024||pending.length>=16))pendingSize-=pending.shift().text.length;
    pending.push({text,kind});pendingSize+=text.length;
  });
  const ready = (panel?EagleSettingsPanel.ready:framed?Promise.resolve(EagleFrame.values()):browser.storage.local.get(null)).then(values => {for(const [key,value] of Object.entries(values))storage[key]=value;started=true;});
  browser.storage.onChanged.addListener((changes,area)=>{
    if(staged||area!=="local")return;
    if(autoSettings&&panelPending.size)return;
    for(const [key,change] of Object.entries(changes)){
      if(change.newValue===undefined)delete storage[key];else storage[key]=change.newValue;
    }
  });
  function get(key,fallback) {return Object.hasOwn(storage,key)?storage[key]:fallback;}
  function set(key,value) {
    if(!started)throw Error("Collector storage not ready");
    storage[key]=value;
    if(staged){draft[key]=value;return;}
    if(autoSettings){if(["authorFolderEnabled","authorRootId"].includes(key))return;persistPanel({[key]:value});return;}
    browser.storage.local.set({[key]:value}).catch(()=>console.warn("[Eagle] settings write failed"));
  }
  const panelPending=new Set(),panelVersions=new Map(),panelErrors=new Set();
  function panelHint(){const hint=document.querySelector(".eagle-settings .hint")||document.querySelector("#native-private-status");if(hint)hint.textContent=panelErrors.size?"设置未保存，请重试该项":panelPending.size?"保存中…":"已自动保存";}
  function persistPanel(values){if(!autoSettings||panel&&!EagleSettingsPanel.active())return;let data;try{data=EagleMigration.validate(values);}catch{Object.keys(values).forEach(k=>panelErrors.add(k));panelHint();return;}
    const versions=Object.keys(data).map(k=>{const v=(panelVersions.get(k)||0)+1;panelVersions.set(k,v);return [k,v];});
    let task;try{task=Promise.resolve(panel?EagleSettingsPanel.write(data):browser.runtime.sendMessage({kind:"native-settings-autosave",values:data}));}catch{task=Promise.resolve(false);}
    const finished=task.catch(()=>false).then(ok=>{for(const [k,v] of versions)if(panelVersions.get(k)===v){if(ok===true)panelErrors.delete(k);else panelErrors.add(k);}}).finally(()=>{panelPending.delete(finished);panelHint();});
    panelPending.add(finished);panelHint();
  }
  function commitArchive(valid){if(!autoSettings)return;const enabled=storage.authorFolderEnabled===true,root=String(storage.authorRootId||"");if(enabled&&!valid)return;persistPanel({authorFolderEnabled:enabled,authorRootId:root});}
  async function flushPanel(){while(panelPending.size)await Promise.allSettled([...panelPending]);return !panelErrors.size;}
  function subscribe(fn){
    consume=fn;
    for(const {text,kind} of pending.splice(0))fn(text,kind);
    pendingSize=0;
  }
  function request(details){
    let port,settled=false,nextSequence=0,length=0;
    const wantsBlob=details.responseType==="blob",parts=[];
    const edge=typeof EaglePlatform!=="undefined"&&EaglePlatform.chromium;
    const upload=edge&&details.method==="POST"&&typeof details.data==="string"&&details.data.length>8*1024*1024;
    let uploadOffset=0,uploadDone=!upload;
    const finish=(kind,value)=>{
      if(settled)return;
      settled=true;parts.length=0;
      try{port?.disconnect();}catch{}
      try{details[kind]?.(value);}catch{}
    };
    try{
      port=browser.runtime.connect({name:"eagle-api-v1"});
      port.onMessage.addListener(m=>{
        if(settled)return;
        if(m.kind==="upload-ack"){
          if(!upload||uploadDone||m.offset!==uploadOffset){finish("onerror",{code:"image-stream"});return;}
          if(uploadOffset===details.data.length){uploadDone=true;return;}
          try{
            const chunk=details.data.slice(uploadOffset,uploadOffset+EaglePolicy.BLOB_CHUNK_BYTES);
            const offset=uploadOffset;uploadOffset+=chunk.length;
            port.postMessage({kind:"upload-chunk",offset,data:chunk});
          }catch{finish("onerror",{code:"image-stream"});}
        }else if(m.kind==="chunk"){
          const data=m.data;
          if(!wantsBlob||m.sequence!==nextSequence||m.offset!==length||!(data instanceof ArrayBuffer)||!data.byteLength||data.byteLength>EaglePolicy.BLOB_CHUNK_BYTES||length+data.byteLength>EaglePolicy.BLOB_RESPONSE_LIMIT){
            finish("onerror",{code:"image-stream"});return;
          }
          try{
            // Keep immutable Blob parts rather than a full ArrayBuffer copy.
            parts.push(new Blob([data]));length+=data.byteLength;
            details.onprogress?.({loaded:length});
            if(!settled)port.postMessage({kind:"ack",sequence:nextSequence++,received:length});
          }catch{finish("onerror",{code:"image-stream"});}
        }else if(m.kind==="progress"){
          if(!wantsBlob)details.onprogress?.({loaded:m.loaded});
        }else if(m.kind==="result"){
          if(!uploadDone){finish("onerror",{code:"image-stream"});return;}
          if(wantsBlob){
            if(m.response?.length!==length||m.response?.response!==undefined){finish("onerror",{code:"image-stream"});return;}
            try{finish("onload",{status:m.response.status,responseHeaders:m.response.responseHeaders,response:new Blob(parts)});}
            catch{finish("onerror",{code:"image-stream"});}
          }else finish("onload",m.response);
        }else finish(m.kind==="timeout"?"ontimeout":m.kind==="abort"?"onabort":"onerror",{code:m.code||null});
      });
      port.onDisconnect.addListener(()=>finish("onerror"));
      const spec={method:details.method,url:details.url,responseType:details.responseType,timeout:details.timeout};
      if(upload)port.postMessage({...spec,kind:"upload-start",length:details.data.length});
      else port.postMessage({...spec,data:details.data});
    }catch{queueMicrotask(()=>finish("onerror"));}
    return {abort:()=>finish("onabort")};
  }
  function lock(type,identity,parent,part,task){
    const key=[type,String(identity||""),String(parent||""),String(part||"")];
    return new Promise((resolve,reject)=>{
      let port,settled=false,active=false,outcome,success=false,waitTimer,releaseTimer;
      function finish(error){
        if(settled)return;settled=true;clearTimeout(waitTimer);clearTimeout(releaseTimer);
        try{port?.disconnect();}catch{}
        error?reject(error):success?resolve(outcome):reject(outcome instanceof Error?outcome:new Error(String(outcome||"归档未完成")));
      }
      try{
        port=browser.runtime.connect({name:"eagle-archive-lock-v1"});
        port.onDisconnect.addListener(()=>finish(new Error("自动归档协调已断开，请先核对 Eagle 目录")));
        port.onMessage.addListener(async m=>{
          if(settled)return;
          if(m.kind==="error"){finish(new Error(m.error||"自动归档协调失败"));return;}
          if(m.kind==="released"&&active){finish(null);return;}
          if(m.kind!=="granted"||active)return;
          active=true;clearTimeout(waitTimer);
          try{outcome=await task();success=true;}catch(e){outcome=e;success=false;}
          if(settled)return;
          try{
            port.postMessage({kind:"release",success});
            releaseTimer=setTimeout(()=>finish(new Error("自动归档释放未确认，请检查目录后重试")),5000);
          }catch(e){finish(new Error("自动归档协调已断开，请检查目录后重试"));}
        });
        waitTimer=setTimeout(()=>finish(new Error("自动归档排队超时，未创建目录")),90000);
        port.postMessage({kind:"acquire",key});
      }catch(e){finish(new Error("无法连接扩展归档协调器"));}
    });
  }
  // Block synthetic interaction with collector DOM controls. The shared source
  // also checks trusted save/category/shortcut events at the actual entrypoint.
  function guard(e){
    if(e.isTrusted)return;
    let t=e.target?.nodeType===1?e.target:e.target?.parentElement;
    if(t?.closest?.('.eagle-bar-wrap,.eagle-panel-mask,.eagle-quote-save-fab,.eagle-collage-fab,.eagle-native-toast,[id^="eagle-"]')){
      e.preventDefault();e.stopImmediatePropagation();
    }
  }
  for(const type of ["click","contextmenu","keydown","input","change","submit","pointerdown","pointerup"])document.addEventListener(type,guard,true);
  return Object.freeze({ready,get,set,frameChanges:()=>({...draft}),commitArchive,flushPanel,request,subscribe,menu,lock});
})();
