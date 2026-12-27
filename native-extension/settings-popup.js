/* Browser-owned, non-web-accessible action popup. No page frame may claim it. */
"use strict";
const EagleSettingsPanel=(()=>{
 let live=false,port=null;const ready=new Promise((resolve,reject)=>{try{port=browser.runtime.connect({name:"eagle-settings-panel-v1"});port.onMessage.addListener(m=>{if(m?.kind==="grant"){live=true;resolve(m.values||{});}else if(m?.kind==="unavailable"){reject(Error("Settings session unavailable"));}});port.onDisconnect.addListener(()=>{if(!live)reject(Error("Settings session closed"));live=false;try{window.close();}catch{}});port.postMessage({kind:"claim"});}catch(e){reject(e);}});
 ready.catch(()=>{const status=document.getElementById("native-private-status");if(status)status.textContent="设置已关闭，请从原帖再次打开。";});
 return Object.freeze({ready,active:()=>live,close:()=>{try{port?.postMessage({kind:"done"});}catch{}window.close();}});
})();
