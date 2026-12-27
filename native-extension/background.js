/* Privileged background. Never accessible to page scripts directly. */
"use strict";
const inFlight = new Set();
const menuIds = {snapshot:"eagle-native-snapshot"};
const archiveLocks=new EagleArchiveLocks(EaglePolicy.lockKey);
const menuPatterns = [...EaglePolicy.PAGE_HOSTS].map(host=>"https://"+host+"/*");
if(EaglePolicy.FIXTURE_ORIGIN)menuPatterns.push(EaglePolicy.FIXTURE_ORIGIN.replace(/:\d+$/,"")+"/*");
async function initMenus(){
  await browser.menus.removeAll();
  browser.menus.create({id:menuIds.snapshot,title:"保存原帖截图到 Eagle",contexts:["all"],documentUrlPatterns:menuPatterns});
}
browser.runtime.onInstalled.addListener(()=>initMenus().catch(()=>{}));
// The sender must be our isolated, top-level content script on an explicitly
// granted host. A page postMessage cannot reach this port.
browser.runtime.onConnect.addListener(port=>{
  const sender=port.sender;
  if(!contentSender(sender)){port.disconnect();return;}
  if(port.name==="eagle-archive-lock-v1"){archiveLocks.attach(port);return;}
  if(port.name!=="eagle-api-v1"){port.disconnect();return;}
  let used=false,closed=false,controller=new AbortController();
  port.onDisconnect.addListener(()=>{closed=true;controller.abort();});
  const send=value=>{if(!closed)try{port.postMessage(value);}catch{}};
  port.onMessage.addListener(async message=>{
    if(used||closed)return;
    used=true;let timer,timedOut=false;
    try{
      const req=EaglePolicy.request(message);
      if(inFlight.size>=16)throw Error("Collector queue full");
      inFlight.add(port);
      timer=setTimeout(()=>{timedOut=true;controller.abort();},req.timeout);
      const res=await fetch(req.url,{
        method:req.method,body:req.body,credentials:"omit",redirect:"error",referrerPolicy:"no-referrer",
        headers:req.method==="POST"?{"Content-Type":"application/json"}:{Accept:req.binary?"image/*,*/*;q=0.8":"application/json"},
        signal:controller.signal
      });
      if(!res.body?.getReader)throw Error("No response stream");
      const reader=res.body.getReader(),parts=[];let length=0,last=0;
      try{
        for(;;){
          const {done,value}=await reader.read();
          if(done)break;
          length+=value.byteLength;
          if(length>EaglePolicy.RESPONSE_LIMIT)throw Error("Response too large");
          parts.push(value);
          if(req.binary&&Date.now()-last>120){send({kind:"progress",loaded:length});last=Date.now();}
        }
      }finally{try{reader.releaseLock();}catch{}}
      const bytes=new Uint8Array(length);let offset=0;
      for(const part of parts){bytes.set(part,offset);offset+=part.length;}
      const responseHeaders=[...res.headers].map(([k,v])=>k+": "+v).join("\r\n");
      if(req.binary)send({kind:"progress",loaded:length});
      send({kind:"result",response:{status:res.status,responseHeaders,
        ...(req.binary?{response:bytes.buffer}:{responseText:new TextDecoder().decode(bytes)})}});
    }catch{send({kind:timedOut?"timeout":"error"});}
    finally{clearTimeout(timer);controller.abort();inFlight.delete(port);}
  });
});
const captures=new Set(),pendingReceipts=new Map(),latestByTab=new Map();
async function activeUnchanged(tab){
  const [current]=await browser.tabs.query({active:true,windowId:tab.windowId});
  const win=await browser.windows.get(tab.windowId);
  return win.focused&&current?.id===tab.id&&(!current.url||current.url===tab.url);
}
async function badge(tabId,text,title){
  try{await browser.action.setBadgeText({tabId,text});await browser.action.setTitle({tabId,title});}catch{}
}
async function notify(tab,text,token=null){
  // Only a coarse, fixed code may cross into the X page. The full reason,
  // including any private folder/path from a failed import, stays in chrome.
  const reason=/遮挡|重叠|overlap|covers the post/i.test(text)?"occluded":
    /旋转|变形|transformed/i.test(text)?"transformed":
    /顶部|top.*width/i.test(text)?"top":
    /裁切|clipped/i.test(text)?"clipped":
    /缩放|尺寸|zoom|scale/i.test(text)?"geometry":"generic";
  try{await browser.tabs.sendMessage(tab.id,{kind:"native-error",token,reason},{frameId:0});}catch{}
  await badge(tab.id,"!",text);
}
async function captureSnapshot(tab,selection){
  if(!Number.isInteger(tab?.id)||!Number.isInteger(tab.windowId))return {error:"浏览器标签页不可用"};
  if(!EaglePolicy.permittedPage(tab.url))return {error:"当前页面不支持 X 原帖截图"};
  if(captures.has(tab.id)){await notify(tab,"已有截图在处理中，请稍后");return {error:"已有截图在处理中"};}
  let interrupted=false,token="";
  const activate=info=>{if(info.windowId===tab.windowId&&info.tabId!==tab.id)interrupted=true;};
  const update=(id,change)=>{if(id===tab.id&&(change.url||change.status==="loading"))interrupted=true;};
  const focus=id=>{if(id!==tab.windowId)interrupted=true;};
  const zoomChanged=info=>{if(info.tabId===tab.id)interrupted=true;};
  captures.add(tab.id);
  browser.tabs.onActivated.addListener(activate);
  browser.tabs.onUpdated.addListener(update);
  browser.windows.onFocusChanged.addListener(focus);
  browser.tabs.onZoomChange.addListener(zoomChanged);
  try{
    const current=()=>!interrupted&&activeUnchanged(tab);
    if(!await current())throw Error("标签页已变化，未截图，请重试");
    const send=(kind,extra={})=>browser.tabs.sendMessage(tab.id,{kind,...extra},{frameId:0});
    // The browser native menu/command/toolbar grants activeTab. A trusted
    // in-page button can only reuse an existing activeTab grant; Firefox
    // rejects capture if one is absent. No permission escalation/fallback.
    const measured=await send("native-measure",{selection,expectedPage:tab.url});
    if(!measured?.token||!measured.capture)throw Error(measured?.error||"找不到原帖，请在帖子内容内右键或悬停按 Alt+Shift+S");
    token=measured.token;
    if(!await current()||interrupted)throw Error("标签页已变化，未截图，请重试");
    const zoom=await browser.tabs.getZoom(tab.id);
    const captureOptions=EaglePolicy.captureOptions(measured.capture,zoom);
    if(!await current()||interrupted)throw Error("标签页或缩放已变化，未截图，请重试");
    let data;
    try{data=await browser.tabs.captureVisibleTab(tab.windowId,captureOptions);}
    catch(error){
      if(selection.intent)throw Error("浏览器未授权或未能完成单击截图：首次请在原帖内右键截图，或悬停按 Alt+Shift+S；同标签页授权后可单击截图图标。");
      throw Error("浏览器原生截图失败，未保存；请关闭弹层或恢复 100% 缩放后重试。");
    }
    EaglePolicy.checkImage(data,measured.capture);
    if(Math.abs(await browser.tabs.getZoom(tab.id)-zoom)>.00001)throw Error("截图期间页面缩放已变化，未保存，请重试");
    if(!await current()||interrupted)throw Error("标签页已变化，未截图，请重试");
    const verified=await send("native-verify",{token,capture:measured.capture});
    if(verified!==true||!await current()||interrupted)throw Error("原帖位置已变化，请重新截图");
    const record={tabId:tab.id,at:Date.now(),state:"awaiting"};
    pendingReceipts.set(token,record);latestByTab.set(tab.id,token);
    setTimeout(()=>{
      if(pendingReceipts.get(token)!==record)return;
      pendingReceipts.delete(token);
      if(latestByTab.get(tab.id)===token)badge(tab.id,"?","快照入库尚未确认，请到 Eagle 查看");
    },180000);
    const result=await send("native-submit",{token,capture:measured.capture,data});
    if(!result?.ok)throw Error(result?.error||"Eagle 未接受截图");
    if(result.state!=="submitted")throw Error("快照状态未知，未确认入库");
    if(pendingReceipts.has(token)&&record.state==="awaiting"){
      record.state="submitted";await badge(tab.id,"…","快照入库中，尚未确认");
    }
    return {ok:true,state:"submitted"};
  }catch(error){
    if(token)pendingReceipts.delete(token);
    const text=String(error?.message||"原生截图失败，请重新尝试").slice(0,240);
    await notify(tab,text,token||null);return {error:text};
  }finally{
    captures.delete(tab.id);
    browser.tabs.onActivated.removeListener(activate);
    browser.tabs.onUpdated.removeListener(update);
    browser.windows.onFocusChanged.removeListener(focus);
    browser.tabs.onZoomChange.removeListener(zoomChanged);
  }
}
function contentSender(sender){
  return sender?.id===browser.runtime.id&&sender.frameId===0&&Number.isInteger(sender.tab?.id)&&EaglePolicy.permittedPage(sender.url);
}
browser.runtime.onMessage.addListener((message,sender)=>{
  if(!contentSender(sender))return undefined;
  if(message.kind==="native-inline-request"&&typeof message.intent==="string"&&/^[a-f0-9-]{36}$/i.test(message.intent)){
    return captureSnapshot({...sender.tab,url:sender.url},{intent:message.intent});
  }
  if(message.kind==="native-terminal"&&["receipt","unconfirmed"].includes(message.state)&&typeof message.token==="string"){
    const record=pendingReceipts.get(message.token);
    if(!record||record.tabId!==sender.tab.id)return undefined;
    pendingReceipts.delete(message.token);record.state=message.state;
    if(latestByTab.get(record.tabId)===message.token){
      badge(record.tabId,message.state==="receipt"?"✓":"?",String(message.text||"快照状态").slice(0,500));
      if(message.state==="receipt")setTimeout(()=>{if(latestByTab.get(record.tabId)===message.token){latestByTab.delete(record.tabId);browser.action.setBadgeText({tabId:record.tabId,text:""}).catch(()=>{});}},7000);
    }
    return Promise.resolve(true);
  }
  return undefined;
});
browser.menus.onClicked.addListener((info,tab)=>{
  if(info.frameId!==undefined&&info.frameId!==0)return;
  const expected=info.pageUrl||tab?.url;
  if(info.menuItemId!==menuIds.snapshot||!EaglePolicy.permittedPage(expected))return;
  if(!Number.isInteger(tab?.id)||!Number.isInteger(tab.windowId)||tab.url&&tab.url!==expected)return;
  captureSnapshot({...tab,url:expected},{targetElementId:info.targetElementId});
});
function captureCommand(tab){
  if(!Number.isInteger(tab?.id)||!EaglePolicy.permittedPage(tab.url))return;
  captureSnapshot(tab,{command:true});
}
browser.commands.onCommand.addListener((command,tab)=>{if(command==="save-native-post")captureCommand(tab);});
browser.action.onClicked.addListener(captureCommand);
