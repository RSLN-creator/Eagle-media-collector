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
    if(Number.isInteger(record.tabId))browser.tabs.remove(record.tabId).catch(()=>{});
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
      await browser.tabs.remove(sender.tab.id).catch(()=>{});return true;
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
    for(const [token,record] of nativePrivateRequests)if(record.tabId===id||record.sourceTab===id)nativeFinishPrivate(token,null);
  });
