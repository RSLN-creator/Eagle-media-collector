/* Browser-owned, non-web-accessible action popup. No page frame may claim it. */
"use strict";
const EagleSettingsPanel=(()=>{
 let live=false,port=null;const writes=new Map();const ready=new Promise((resolve,reject)=>{try{port=browser.runtime.connect({name:"eagle-settings-panel-v1"});port.onMessage.addListener(m=>{if(m?.kind==="grant"){live=true;resolve(m.values||{});}else if(m?.kind==="saved"&&writes.has(m.requestId)){const done=writes.get(m.requestId);writes.delete(m.requestId);done(m.ok===true);}else if(m?.kind==="unavailable"){reject(Error("Settings session unavailable"));}});port.onDisconnect.addListener(()=>{if(!live)reject(Error("Settings session closed"));live=false;for(const done of writes.values())done(false);writes.clear();try{window.close();}catch{}});port.postMessage({kind:"claim"});}catch(e){reject(e);}});
 ready.catch(()=>{const status=document.getElementById("native-private-status");if(status)status.textContent="设置已关闭，请从原帖再次打开。";});
 function write(values){if(!live)return Promise.resolve(false);return new Promise(resolve=>{const requestId=crypto.randomUUID();writes.set(requestId,resolve);try{port.postMessage({kind:"save",requestId,values});}catch{writes.delete(requestId);resolve(false);}});}
 return Object.freeze({ready,active:()=>live,write,close:()=>{try{port?.postMessage({kind:"done"});}catch{}window.close();}});
})();
