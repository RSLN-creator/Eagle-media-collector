/* Extension-origin shell: no settings, collector or local API before claim. */
"use strict";
const EagleFrame=(()=>{
  let port=null,grant=null,closing=false,pending=null;
  const own=location.href===browser.runtime.getURL("frame.html");
  const load=name=>new Promise((resolve,reject)=>{const script=document.createElement("script");script.src=browser.runtime.getURL(name);script.onload=resolve;script.onerror=reject;document.head.append(script);});
  const stop=()=>{grant=null;document.body.replaceChildren();if(pending){pending(false);pending=null;}try{port?.disconnect();}catch{}port=null;};
  function complete(choice,changes,review={}){
    if(!grant||closing||!port)return Promise.resolve(false);closing=true;
    return new Promise(resolve=>{pending=resolve;try{port.postMessage({kind:"complete",choice,changes,review});}catch{stop();}});
  }
  function cancel(){try{port?.postMessage({kind:"cancel"});}catch{}stop();}
  function boot(event){
    const data=event.data;
    if(!own||window===parent||parent!==top||event.source!==parent||!EaglePolicy.directCapturePage(event.origin)||
      data?.kind!=="eagle-private-frame-bootstrap"||typeof data.nonce!=="string"||! /^[a-f0-9-]{36}$/i.test(data.nonce)||port)return;
    // Target-origin postMessage comes from the isolated content script, not
    // a public token in the iframe URL. No private response goes to parent.
    try{port=browser.runtime.connect({name:"eagle-private-frame-v1"});
      port.onDisconnect.addListener(stop);
      port.onMessage.addListener(async msg=>{
        if(msg?.kind==="grant"&&!grant){
          grant={mode:msg.mode,category:msg.category,values:msg.values};window.removeEventListener("message",boot);
          try{await load("adapter.js");await load("collector.js");}catch{cancel();}
        }else if(msg?.kind==="awaiting-confirm"){
          const foot=document.querySelector(".eagle-panel-foot");if(foot){let tip=foot.querySelector(".eagle-browser-confirm-hint");if(!tip){tip=document.createElement("div");tip.className="eagle-browser-confirm-hint";tip.setAttribute("role","status");foot.prepend(tip);}tip.textContent="请在浏览器扩展弹窗确认；不切换 X 页面。";}
        }else if(msg?.kind==="accepted"&&pending){const done=pending;pending=null;done(msg.ok===true);if(!msg.ok)stop();}
      });
      port.postMessage({kind:"claim",nonce:data.nonce,origin:event.origin});
    }catch{stop();}
  }
  if(own)window.addEventListener("message",boot);
  window.addEventListener("pagehide",cancel,{once:true});
  return Object.freeze({active:()=>!!grant,mode:()=>grant?.mode,category:()=>grant?.category,values:()=>grant?.values||{},complete,cancel});
})();
