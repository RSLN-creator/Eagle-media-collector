/* Edge/Chromium privileged or isolated context only. Never MAIN world. */
"use strict";
const EaglePlatform=Object.freeze({chromium:true});
const EagleBrowser=(()=>{
  const c=globalThis.chrome;
  // Use callback response even on platforms that support Promise listeners:
  // one listener can decline a message without intercepting other listeners.
  const event={
    addListener(listener){
      c.runtime.onMessage.addListener((message,sender,respond)=>{
        let result;
        try{result=listener(message,sender);}catch{return false;}
        if(result&&typeof result.then==="function"){result.then(respond,()=>respond({error:"Extension operation interrupted"}));return true;}
        if(result!==undefined)respond(result);
        return false;
      });
    }
  };
  const runtime={id:c.runtime.id,getManifest:()=>c.runtime.getManifest(),getURL:path=>c.runtime.getURL(path),connect:(...args)=>c.runtime.connect(...args),
    sendMessage:(...args)=>c.runtime.sendMessage(...args),onMessage:event,onInstalled:c.runtime.onInstalled,onConnect:c.runtime.onConnect};
  return Object.freeze({runtime,storage:c.storage,permissions:c.permissions,tabs:c.tabs,windows:c.windows,action:c.action,commands:c.commands,
    menus:c.contextMenus,dom:c.dom});
})();
