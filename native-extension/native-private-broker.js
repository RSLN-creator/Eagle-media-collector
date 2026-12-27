  // Background-only broker: exact extension origin + specific popup tab
  // + one-shot token; no page scripts can send or retrieve this selection.
  const nativePrivateRequests=new Map();
  const nativePrivateURL=()=>browser.runtime.getURL("private.html");
  function nativePrivateSender(sender){
    return sender?.id===browser.runtime.id&&(sender.frameId===0||sender.frameId===undefined)&&Number.isInteger(sender.tab?.id)&&!sender.tab.incognito&&
      typeof sender.url==="string"&&sender.url.split("#")[0]===nativePrivateURL();
  }
  function nativePrivateText(v,max){return typeof v==="string"&&v.length<=max;}
  function nativeValidPrivateRequest(p){
    return p&&Number.isSafeInteger(p.count)&&p.count>0&&p.count<=1000&&nativePrivateText(p.previewName,4096)&&
      nativePrivateText(p.annotation,1024*1024)&&typeof p.mixedSources==="boolean"&&typeof p.authorFolderEnabled==="boolean"&&
      (!p.author||nativePrivateText(p.author.display,512)&&nativePrivateText(p.author.handle,128));
  }
  function nativeValidPrivateChoice(c){
    return c&&nativePrivateText(c.folderId,128)&&typeof c.autoAuthorFolder==="boolean"&&
      Array.isArray(c.tags)&&c.tags.length<=1000&&c.tags.every(t=>nativePrivateText(t,256)&&!!t)&&
      (c.annotation===undefined||nativePrivateText(c.annotation,1024*1024))&&nativePrivateText(c.name,4096);
  }
  function nativeFinishPrivate(token,value){
    const record=nativePrivateRequests.get(token);if(!record)return false;
    nativePrivateRequests.delete(token);clearTimeout(record.timer);record.resolve(value);
    if(Number.isInteger(record.tabId))nativeReturnPrivateTab(record.tabId,record.sourceTab).catch(()=>{});
    return true;
  }
  async function nativeLaunchPrivate(category,sender){
    if(!nativeValidPrivateRequest(category)||nativePrivateRequests.size>=8)return null;
    const token=crypto.randomUUID();
    let resolve,readyResolve;
    const result=new Promise(r=>resolve=r),ready=new Promise(r=>readyResolve=r);
    const record={category,sourceTab:sender.tab.id,tabId:null,ready,resolve,timer:null};
    nativePrivateRequests.set(token,record);record.timer=setTimeout(()=>nativeFinishPrivate(token,null),180000);
    try{
      const tab=await browser.tabs.create({url:nativePrivateURL()+"#category-"+token,active:true});
      if(!nativePrivateRequests.has(token)){if(Number.isInteger(tab.id))await browser.tabs.remove(tab.id).catch(()=>{});return null;}
      record.tabId=tab.id;readyResolve();
    }catch{readyResolve();nativeFinishPrivate(token,null);}
    return result;
  }
  async function nativePrivateMessage(message,sender){
    if(!nativePrivateSender(sender))return false;
    if(message.kind==="native-private-close"&&sender.url===nativePrivateURL()+"#settings"){
      const source=nativeSettingsTabs.get(sender.tab.id);nativeSettingsTabs.delete(sender.tab.id);await nativeReturnPrivateTab(sender.tab.id,source);return true;
    }
    const token=message.token,record=nativePrivateRequests.get(token);
    if(!record||sender.url!==nativePrivateURL()+"#category-"+token)return false;
    await record.ready;
    if(nativePrivateRequests.get(token)!==record||record.tabId!==sender.tab.id)return false;
    if(message.kind==="native-private-get")return record.category;
    if(message.kind==="native-private-confirm"&&nativeValidPrivateChoice(message.choice))return nativeFinishPrivate(token,message.choice);
    if(message.kind==="native-private-cancel")return nativeFinishPrivate(token,null);
    return false;
  }
  browser.tabs.onRemoved.addListener(id=>{
    nativeSettingsTabs.delete(id);for(const [key,source] of nativeSettingsTabs)if(source===id)nativeSettingsTabs.delete(key);
    for(const record of nativeFrameRequests.values())if(record.source.sender.tab.id===id)nativeFrameFinish(record);
    for(const [token,record] of nativePrivateRequests)if(record.tabId===id||record.sourceTab===id)nativeFinishPrivate(token,null);
  });

  // Embedded UI authorization is a pair of extension runtime ports. Only the
  // isolated top-level X content script can initiate a session; the shell
  // obtains a one-use random capability over direct targetOrigin messaging.
  // The page never receives local values (nor a secret in a DOM attribute).
  const nativeFrameRequests=new Map(),nativeFrameOwners=new Map(),nativeSettingsTabs=new Map();
  const nativeFrameURL=()=>browser.runtime.getURL("frame.html");
  const nativeFrameKey=s=>s.tab.id+":"+s.frameId;
  function nativeFrameSender(sender){
    return sender?.id===browser.runtime.id&&Number.isInteger(sender.frameId)&&sender.frameId>0&&Number.isInteger(sender.tab?.id)&&!sender.tab.incognito&&sender.url===nativeFrameURL();
  }
  function nativeAuthorizedFrame(sender){
    if(!nativeFrameSender(sender))return false;
    const record=nativeFrameOwners.get(nativeFrameKey(sender));
    return !!record&&!record.closed&&record.frame?.sender.frameId===sender.frameId&&record.frame.sender.documentId===sender.documentId;
  }
  const nativeFrameConfigKeys=new Set(["showNativeScreenshotIcon","catchVideo","catchImage","catchQuoteImage","askCategory","rememberFolder","autoOpen","likeOnSave","preventResave","originalAndTranslation","darkMode","hidePromoted","authorTag","authorFolderEnabled","authorGroupEnabled","authorQuarterEnabled","authorRootId","nameTemplate","notificationMode","actionLanguage","lastFolderId","lastTags","tagUsage","hiddenTags"]);
  function nativeFrameChanges(mode,value){
    if(!value||typeof value!=="object"||Array.isArray(value)||Object.keys(value).length>nativeFrameConfigKeys.size)return null;
    const keys=Object.keys(value),allowed=mode==="category"?new Set(["lastFolderId","lastTags","tagUsage","hiddenTags"]):nativeFrameConfigKeys;
    if(keys.some(k=>!allowed.has(k)))return null;
    try{return keys.length?EagleMigration.validate(value):{};}catch{return null;}
  }
  function nativeFrameFinish(record,choice=null,accepted=false,unavailable=false){
    if(!record||record.closed)return;
    record.closed=true;nativeFrameRequests.delete(record.nonce);clearTimeout(record.timer);
    if(record.frame&&nativeFrameOwners.get(nativeFrameKey(record.frame.sender))===record)nativeFrameOwners.delete(nativeFrameKey(record.frame.sender));
    if(record.check){clearTimeout(record.check.timer);record.check.resolve(false);record.check=null;}
    try{record.frame?.postMessage({kind:"accepted",ok:accepted});}catch{}
    try{record.source.postMessage({kind:"closed",accepted,choice:accepted?choice:null,unavailable});}catch{}
    try{record.frame?.disconnect();}catch{}try{record.source.disconnect();}catch{}
  }
  function nativeFrameCheck(record){
    if(record.closed||record.check)return Promise.resolve(false);
    return new Promise(resolve=>{
      const request=crypto.randomUUID(),timer=setTimeout(()=>{if(record.check?.request===request){record.check=null;resolve(false);}},1500);
      record.check={request,timer,resolve};try{record.source.postMessage({kind:"check",request});}catch{clearTimeout(timer);record.check=null;resolve(false);}
    });
  }
  function nativeFrameSourceAttach(port){
    const sender=port.sender;let record=null;
    if(!contentSender(sender)||!EaglePolicy.directCapturePage(sender.url)){port.disconnect();return;}
    port.onDisconnect.addListener(()=>nativeFrameFinish(record));
    port.onMessage.addListener(msg=>{
      if(!record){
        if(msg?.kind!=="open"||!["settings","category"].includes(msg.mode)||msg.mode==="category"&&!nativeValidPrivateRequest(msg.category)||nativeFrameRequests.size>=8||[...nativeFrameRequests.values()].some(r=>r.source.sender.tab.id===sender.tab.id)){port.disconnect();return;}
        const nonce=crypto.randomUUID();record={nonce,mode:msg.mode,category:msg.mode==="category"?msg.category:null,source:port,frame:null,closed:false,busy:false,check:null};nativeFrameRequests.set(nonce,record);
        record.timer=setTimeout(()=>nativeFrameFinish(record,null,false,!record.frame),180000);port.postMessage({kind:"mount",nonce});return;
      }
      if(record.closed||msg?.kind!=="checked"||record.check?.request!==msg.request)return;
      const check=record.check;record.check=null;clearTimeout(check.timer);
      const f=record.frame?.sender;
      // Gecko additionally reports IDs for the exact iframe element where
      // supported. Chromium binds the first valid capability claim to the
      // browser-reported frame/document ID. No caller-supplied routing ID.
      check.resolve(msg.ok===true&&(!Number.isInteger(msg.frameId)||msg.frameId===f?.frameId)&&(!msg.documentId||!f?.documentId||msg.documentId===f.documentId));
    });
  }
  function nativeFrameAttach(port){
    const sender=port.sender;let record=null;
    if(!nativeFrameSender(sender)){port.disconnect();return;}
    port.onDisconnect.addListener(()=>nativeFrameFinish(record));
    port.onMessage.addListener(async msg=>{
      if(!record){
        const candidate=nativeFrameRequests.get(msg?.nonce);
        if(msg?.kind!=="claim"||!candidate||candidate.closed||candidate.frame||candidate.source.sender.tab.id!==sender.tab.id||new URL(candidate.source.sender.url).origin!==msg.origin){port.disconnect();return;}
        record=candidate;record.frame=port;
        if(!await nativeFrameCheck(record)||record.closed)return nativeFrameFinish(record,null,false,true);
        const values=await browser.storage.local.get([...nativeFrameConfigKeys]);
        if(record.closed)return;
        nativeFrameOwners.set(nativeFrameKey(sender),record);
        // A second arbitrary iframe cannot claim the used nonce, even in
        // the same tab. No receipts, paths or other storage are included.
        try{record.source.postMessage({kind:"ready"});port.postMessage({kind:"grant",mode:record.mode,category:record.category,values});}catch{nativeFrameFinish(record);}
        return;
      }
      if(record.closed||!nativeAuthorizedFrame(sender))return;
      if(msg?.kind==="cancel")return nativeFrameFinish(record);
      if(msg?.kind!=="complete"||record.busy)return;
      record.busy=true;
      const changes=nativeFrameChanges(record.mode,msg.changes);
      if(changes===null||record.mode==="category"&&!nativeValidPrivateChoice(msg.choice)||record.mode==="settings"&&msg.choice!==null)return nativeFrameFinish(record);
      // Only the trusted, still-visible modal owning this port may commit
      // its draft. A normal page script cannot call WebExtension ports or
      // dispatch trusted click events into this cross-origin document.
      if(!await nativeFrameCheck(record)||record.closed||!await activeUnchanged({...record.source.sender.tab,url:record.source.sender.url})||record.closed)return nativeFrameFinish(record);
      if(record.mode==="settings"){
        const existing=await browser.storage.local.get(["authorFolderEnabled","authorRootId"]);
        if((changes.authorFolderEnabled??existing.authorFolderEnabled)&&!(changes.authorRootId??existing.authorRootId))return nativeFrameFinish(record);
        if(record.closed||!await nativeFrameCheck(record)||!await activeUnchanged({...record.source.sender.tab,url:record.source.sender.url})||record.closed)return nativeFrameFinish(record);
      }
      try{if(Object.keys(changes).length)await browser.storage.local.set(changes);}
      catch{return nativeFrameFinish(record);}
      if(record.closed)return;
      nativeFrameFinish(record,record.mode==="category"?msg.choice:null,true);
    });
  }
  async function nativeLaunchPrivateSettings(sender){
    try{const tab=await browser.tabs.create({url:nativePrivateURL()+"#settings",active:true});nativeSettingsTabs.set(tab.id,sender.tab.id);return true;}catch{return false;}
  }
  async function nativeReturnPrivateTab(tabId,sourceTab){
    if(Number.isInteger(sourceTab))try{await browser.tabs.update(sourceTab,{active:true});}catch{}
    if(Number.isInteger(tabId))try{await browser.tabs.remove(tabId);}catch{}
  }
  browser.tabs.onUpdated.addListener((id,change)=>{
    if(!change.url&&change.status!=="loading")return;
    for(const record of nativeFrameRequests.values())if(record.source.sender.tab.id===id)nativeFrameFinish(record);
  });
