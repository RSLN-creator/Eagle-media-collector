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
      if(message.commit===true){
        const changes=nativeFrameChanges("settings",message.changes);if(changes===null)return false;
        try{const old=await browser.storage.local.get(["authorFolderEnabled","authorRootId"]);
          if((changes.authorFolderEnabled??old.authorFolderEnabled)&&!(changes.authorRootId??old.authorRootId))return false;
          if(Object.keys(changes).length)await browser.storage.local.set(changes);
        }catch{return false;}
      }
      const source=nativeSettingsTabs.get(sender.tab.id);nativeSettingsTabs.delete(sender.tab.id);await nativeReturnPrivateTab(sender.tab.id,source);return true;
    }
    const token=message.token,record=nativePrivateRequests.get(token);
    if(!record||sender.url!==nativePrivateURL()+"#category-"+token)return false;
    await record.ready;
    if(nativePrivateRequests.get(token)!==record||record.tabId!==sender.tab.id)return false;
    if(message.kind==="native-private-get")return record.category;
    if(message.kind==="native-private-confirm"&&nativeValidPrivateChoice(message.choice)){
      const changes=nativeFrameChanges("category",message.changes||{});if(changes===null)return false;
      try{if(Object.keys(changes).length)await browser.storage.local.set(changes);}catch{return false;}
      if(nativePrivateRequests.get(token)!==record)return false;
      return nativeFinishPrivate(token,message.choice);
    }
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
    return sender?.id===browser.runtime.id&&Number.isInteger(sender.frameId)&&sender.frameId>0&&typeof sender.documentId==="string"&&!!sender.documentId&&Number.isInteger(sender.tab?.id)&&!sender.tab.incognito&&sender.url===nativeFrameURL();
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
    if(record.popupActive){
      record.popupActive=false;const tabId=record.source.sender.tab.id;
      browser.action.setPopup({tabId,popup:""}).catch(()=>{});
      browser.action.getTitle({tabId}).then(title=>{if(title==="请在浏览器扩展弹窗确认本次操作"&&record.previousBadge)badge(tabId,record.previousBadge.text,record.previousBadge.title);}).catch(()=>{});
    }
    try{record.confirm?.postMessage({kind:"closed",accepted});record.confirm?.disconnect();}catch{}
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
    const sender=port.sender;let record=null,disconnected=false,opening=false;
    if(!contentSender(sender)||!EaglePolicy.directCapturePage(sender.url)||typeof sender.documentId!=="string"||!sender.documentId){port.disconnect();return;}
    port.onDisconnect.addListener(()=>{disconnected=true;nativeFrameFinish(record);});
    port.onMessage.addListener(async msg=>{
      if(!record){if(disconnected||opening){port.disconnect();return;}opening=true;
        if(msg?.kind!=="open"||!["settings","category"].includes(msg.mode)||msg.mode==="category"&&!nativeValidPrivateRequest(msg.category)||nativeFrameRequests.size>=8||[...nativeFrameRequests.values()].some(r=>r.source.sender.tab.id===sender.tab.id)){port.disconnect();return;}
        if(!sameCaptureOrigin(sender.url,msg.page)){port.disconnect();return;}
        try{const live=await browser.tabs.get(sender.tab.id);if(live.url!==msg.page||live.windowId!==sender.tab.windowId||!await activeUnchanged(live)){port.disconnect();return;}}catch{port.disconnect();return;}
        if(record||disconnected){port.disconnect();return;}
        const nonce=crypto.randomUUID();record={nonce,mode:msg.mode,category:msg.mode==="category"?msg.category:null,source:port,page:msg.page,frame:null,closed:false,busy:false,check:null};nativeFrameRequests.set(nonce,record);
        record.timer=setTimeout(()=>nativeFrameFinish(record,null,false,!record.frame),180000);port.postMessage({kind:"mount",nonce});return;
      }
      if(record.closed||msg?.kind!=="checked"||record.check?.request!==msg.request)return;
      const check=record.check;record.check=null;clearTimeout(check.timer);
      const f=record.frame?.sender;
      // Gecko additionally reports IDs for the exact iframe element where
      // supported. Chromium binds the first valid capability claim to the
      // browser-reported frame/document ID. No caller-supplied routing ID.
      const edge=typeof EaglePlatform!=="undefined"&&EaglePlatform.chromium;
      check.resolve(msg.ok===true&&!!f?.documentId&&(edge?(!Number.isInteger(msg.frameId)||msg.frameId===f.frameId)&&(!msg.documentId||msg.documentId===f.documentId):msg.frameId===f.frameId&&msg.documentId===f.documentId));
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
      // SAME-PAGE frame is not a browser-owned UI. An arbitrary hostile
      // parent could still overlay its own top-layer content. Only cosmetic
      // choices commit directly; sensitive changes/category writes must be
      // explicitly confirmed in the browser's own extension action popup.
      if(!await nativeFrameCheck(record)||record.closed||!await activeUnchanged({...record.source.sender.tab,url:record.page})||record.closed)return nativeFrameFinish(record);
      if(record.mode==="settings"){
        const existing=await browser.storage.local.get(["authorFolderEnabled","authorRootId"]);
        if((changes.authorFolderEnabled??existing.authorFolderEnabled)&&!(changes.authorRootId??existing.authorRootId))return nativeFrameFinish(record);
      }
      const cosmetic=new Set(["darkMode","hidePromoted","actionLanguage","showNativeScreenshotIcon"]);
      if(record.mode==="category"||Object.keys(changes).some(k=>!cosmetic.has(k)))return nativeAskBrowserConfirm(record,msg.choice,changes,nativePrivateText(msg.review?.folderLabel,512)?msg.review.folderLabel:"");
      return nativeCommitFrame(record,msg.choice,changes);
    });
  }
  const nativeConfirmURL=()=>browser.runtime.getURL("private-confirm.html");
  async function nativeCommitFrame(record,choice,changes){
    if(!record||record.closed||!await nativeFrameCheck(record)||record.closed||!await activeUnchanged({...record.source.sender.tab,url:record.page})||record.closed)return nativeFrameFinish(record);
    try{if(Object.keys(changes).length)await browser.storage.local.set(changes);}catch{return nativeFrameFinish(record);}
    if(!record.closed)nativeFrameFinish(record,record.mode==="category"?choice:null,true);
  }
  async function nativeAskBrowserConfirm(record,choice,changes,folderLabel){
    const tabId=record.source.sender.tab.id;
    record.proposal={choice,changes,folderLabel,expires:Date.now()+60000};record.confirmToken=crypto.randomUUID();
    record.popupActive=true;
    try{
      record.previousBadge={text:await browser.action.getBadgeText({tabId}).catch(()=>""),title:await browser.action.getTitle({tabId}).catch(()=>"Eagle X Collector")};
      if(record.closed)return;
      await browser.action.setPopup({tabId,popup:"private-confirm.html#"+record.confirmToken});
      if(record.closed){await browser.action.setPopup({tabId,popup:""}).catch(()=>{});return;}
      await badge(tabId,"?","请在浏览器扩展弹窗确认本次操作");
      record.frame.postMessage({kind:"awaiting-confirm"});
      try{await browser.action.openPopup({windowId:record.source.sender.tab.windowId});}catch{/* User can open the actual action popup manually. Never commit automatically. */}
      setTimeout(()=>{if(!record.closed&&record.proposal&&Date.now()>=record.proposal.expires)nativeFrameFinish(record);},60000);
    }catch{nativeFrameFinish(record);}
  }
  function nativePrivateConfirmAttach(port){
    const sender=port.sender;
    // Browser action popups do not originate from a website tab/frame. The
    // confirmation page is not a web-accessible resource. Never accept a
    // content/frame port or a normal extension page tab masquerading as it.
    const match=typeof sender?.url==="string"&&sender.url.startsWith(nativeConfirmURL()+"#")?sender.url.slice(nativeConfirmURL().length+1):"";
    if(sender?.id!==browser.runtime.id||! /^[a-f0-9-]{36}$/i.test(match)||sender.tab){port.disconnect();return;}
    let record=null;
    port.onDisconnect.addListener(()=>{if(record?.confirm===port&&!record.closed)nativeFrameFinish(record);});
    port.onMessage.addListener(async msg=>{
      if(!record||record.confirm!==port||record.closed||!record.proposal)return;
      if(msg?.kind==="cancel")return nativeFrameFinish(record);
      if(msg?.kind!=="approve"||record.proposal.approving||Date.now()>record.proposal.expires)return;
      record.proposal.approving=true;const p=record.proposal;
      return nativeCommitFrame(record,p.choice,p.changes);
    });
    (async()=>{
      try{
        const [tab]=await browser.tabs.query({active:true,lastFocusedWindow:true});
        record=[...nativeFrameRequests.values()].find(r=>!r.closed&&r.proposal&&r.confirmToken===match&&r.source.sender.tab.id===tab?.id&&Date.now()<r.proposal.expires);
        if(!record||record.confirm){
          if(!record&&Number.isInteger(tab?.id)){
            // A stale popup may have opened while another tab owns a newer
            // proposal. Never clear that tab's unrelated confirmation.
            const configured=await browser.action.getPopup({tabId:tab.id}).catch(()=>"");
            if(configured===nativeConfirmURL()+"#"+match)await browser.action.setPopup({tabId:tab.id,popup:""}).catch(()=>{});
          }
          port.postMessage({kind:"unavailable"});return;
        }
        record.confirm=port;const p=record.proposal;
        port.postMessage({kind:"review",mode:record.mode,category:record.category,choice:p.choice,changes:p.changes,folderLabel:p.folderLabel});
      }catch{nativeFrameFinish(record);try{port.disconnect();}catch{}}
    })();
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

  // One browser-owned settings surface, not a confirmation layered over a
  // webpage. It is non-WAR and the per-tab capability cannot be claimed by
  // arbitrary website frames or normal extension tabs.
  const nativeSettingsPanels=new Map(),nativeSettingsPanelURL=()=>browser.runtime.getURL("settings-popup.html");
  let nativeSettingsWriteTail=Promise.resolve();
  function nativeSettingsWrite(values){
    const changes=nativeFrameChanges("settings",values);if(!changes||!Object.keys(changes).length)return Promise.resolve(false);
    if((Object.hasOwn(changes,"authorFolderEnabled")||Object.hasOwn(changes,"authorRootId"))&&(!Object.hasOwn(changes,"authorFolderEnabled")||!Object.hasOwn(changes,"authorRootId")||changes.authorFolderEnabled&&!changes.authorRootId))return Promise.resolve(false);
    const task=nativeSettingsWriteTail.then(()=>browser.storage.local.set(changes));nativeSettingsWriteTail=task.catch(()=>{});return task.then(()=>true,()=>false);
  }
  function nativeSettingsPanelSender(sender){const u=sender?.url||"";const token=u.startsWith(nativeSettingsPanelURL()+"#")?u.slice(nativeSettingsPanelURL().length+1):"";if(sender?.id!==browser.runtime.id||sender.tab||! /^[a-f0-9-]{36}$/i.test(token))return null;return [...nativeSettingsPanels.values()].find(r=>r.token===token&&r.expires>Date.now())||null;}
  async function nativeReleaseSettingsPanel(record){if(!record||nativeSettingsPanels.get(record.tabId)!==record)return;nativeSettingsPanels.delete(record.tabId);clearTimeout(record.timer);const port=record.port;record.port=null;try{port?.disconnect();}catch{}try{const popup=await browser.action.getPopup({tabId:record.tabId});if(popup===nativeSettingsPanelURL()+"#"+record.token)await browser.action.setPopup({tabId:record.tabId,popup:""});}catch{}}
  async function nativeLaunchSettingsPanel(sender,page){try{
    const tab=await browser.tabs.get(sender.tab.id);if(!sameCaptureOrigin(sender.url,page)||tab.url!==page||!await activeUnchanged(tab))return false;
    const prior=nativeSettingsPanels.get(tab.id);if(prior)await nativeReleaseSettingsPanel(prior);
    const record={tabId:tab.id,windowId:tab.windowId,page,token:crypto.randomUUID(),expires:Date.now()+180000,port:null,timer:null};nativeSettingsPanels.set(tab.id,record);record.timer=setTimeout(()=>nativeReleaseSettingsPanel(record),180000);
    await browser.action.setPopup({tabId:tab.id,popup:"settings-popup.html#"+record.token});
    try{await browser.action.openPopup({windowId:tab.windowId});return {opened:true};}catch{return {opened:false};}
  }catch{return false;}}
  function nativeSettingsPanelAttach(port){const record=nativeSettingsPanelSender(port.sender);if(!record||record.port){port.disconnect();return;}let claimed=false;port.onDisconnect.addListener(()=>{if(record.port===port){record.port=null;nativeReleaseSettingsPanel(record);}});
    port.onMessage.addListener(async msg=>{if(msg?.kind==="claim"&&!claimed){claimed=true;try{const [tab]=await browser.tabs.query({active:true,lastFocusedWindow:true});if(tab?.id!==record.tabId||tab.url!==record.page||nativeSettingsPanels.get(record.tabId)!==record){port.postMessage({kind:"unavailable"});return;}record.port=port;const values=await browser.storage.local.get([...nativeFrameConfigKeys]);if(record.port===port)port.postMessage({kind:"grant",values});}catch{port.disconnect();}return;}if(msg?.kind==="save"&&record.port===port&&typeof msg.requestId==="string"&&/^[a-f0-9-]{36}$/i.test(msg.requestId)){const ok=await nativeSettingsWrite(msg.values);try{port.postMessage({kind:"saved",requestId:msg.requestId,ok});}catch{}return;}if(msg?.kind==="done"&&record.port===port)nativeReleaseSettingsPanel(record);});
  }
  browser.tabs.onRemoved.addListener(id=>nativeReleaseSettingsPanel(nativeSettingsPanels.get(id)));
  browser.tabs.onUpdated.addListener((id,change)=>{if(change.url||change.status==="loading")nativeReleaseSettingsPanel(nativeSettingsPanels.get(id));});
