/* Privileged background. Never accessible to page scripts directly. */
"use strict";
const inFlight = new Set();
const menuIds = {snapshot:"eagle-native-snapshot",settings:"eagle-settings"};
const menuPatterns = [...EaglePolicy.PAGE_HOSTS].map(host=>"https://"+host+"/*");
if(EaglePolicy.FIXTURE_ORIGIN)menuPatterns.push(EaglePolicy.FIXTURE_ORIGIN.replace(/:\d+$/,"")+"/*");
async function initMenus(){
  await browser.menus.removeAll();
  browser.menus.create({id:menuIds.snapshot,title:"保存原帖截图到 Eagle / Save native post snapshot",contexts:["all"],documentUrlPatterns:menuPatterns});
  browser.menus.create({id:menuIds.settings,title:"Eagle 收藏设置 / Collector settings",contexts:["page"],documentUrlPatterns:menuPatterns});
}
browser.runtime.onInstalled.addListener(()=>initMenus().catch(()=>{}));
// The sender must be our isolated, top-level content script on an explicitly
// granted host. A page postMessage cannot reach this port.
browser.runtime.onConnect.addListener(port=>{
  const sender=port.sender;
  if(port.name!=="eagle-api-v1"||sender?.id!==browser.runtime.id||(sender.frameId!==undefined&&sender.frameId!==0)||
    !EaglePolicy.permittedPage(sender.url)){port.disconnect();return;}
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
const captures=new Set();
async function activeUnchanged(tab){
  const [current]=await browser.tabs.query({active:true,windowId:tab.windowId});
  const win=await browser.windows.get(tab.windowId);
  return win.focused&&current?.id===tab.id&&(!current.url||current.url===tab.url);
}
async function notify(tab,text){
  try{await browser.tabs.sendMessage(tab.id,{kind:"native-error",text},{frameId:0});}catch{}
  try{await browser.action.setBadgeText({tabId:tab.id,text:"!"});await browser.action.setTitle({tabId:tab.id,title:text});}catch{}
}
async function captureSnapshot(tab,selection){
  if(!Number.isInteger(tab?.id)||!EaglePolicy.permittedPage(tab.url)||captures.has(tab.id))return;
  let interrupted=false;
  const activate=info=>{if(info.windowId===tab.windowId&&info.tabId!==tab.id)interrupted=true;};
  const update=(id,change)=>{if(id===tab.id&&(change.url||change.status==="loading"))interrupted=true;};
  const focus=id=>{if(id!==tab.windowId)interrupted=true;};
  captures.add(tab.id);
  browser.tabs.onActivated.addListener(activate);
  browser.tabs.onUpdated.addListener(update);
  browser.windows.onFocusChanged.addListener(focus);
  try{
    const current=()=>!interrupted&&activeUnchanged(tab);
    if(!await current())throw Error("Tab changed; no screenshot saved.");
    const send=(kind,extra={})=>browser.tabs.sendMessage(tab.id,{kind,...extra},{frameId:0});
    // No page/user-script message can initiate this. Only extension menu click.
    const measured=await send("native-measure",{selection,expectedPage:tab.url});
    if(!measured?.token||!measured.capture)throw Error(measured?.error||"Select a visible X post.");
    if(!await current()||interrupted)throw Error("Tab changed; no screenshot saved.");
    // Firefox's rect is CSS pixels from document origin, scale is DPR.
    // Never capture a viewport fallback or redraw the card into a canvas.
    const data=await browser.tabs.captureVisibleTab(tab.windowId,{format:"png",...measured.capture});
    EaglePolicy.checkImage(data,measured.capture);
    if(!await current()||interrupted)throw Error("Tab changed; no screenshot saved.");
    const verified=await send("native-verify",{token:measured.token,capture:measured.capture});
    if(verified!==true||!await current()||interrupted)throw Error("Post geometry changed; no screenshot saved.");
    const result=await send("native-submit",{token:measured.token,capture:measured.capture,data});
    if(!result?.ok)throw Error(result?.error||"Screenshot was not accepted by the collector.");
    await browser.action.setBadgeText({tabId:tab.id,text:""});
    await browser.action.setTitle({tabId:tab.id,title:"Eagle X Collector — settings (preview)"});
  }catch(error){await notify(tab,String(error?.message||"Native capture failed").slice(0,240));}
  finally{
    captures.delete(tab.id);
    browser.tabs.onActivated.removeListener(activate);
    browser.tabs.onUpdated.removeListener(update);
    browser.windows.onFocusChanged.removeListener(focus);
  }
}
browser.menus.onClicked.addListener(async (info,tab)=>{
  if(info.frameId!==undefined&&info.frameId!==0)return;
  const expected=info.pageUrl||tab?.url;
  if(!EaglePolicy.permittedPage(expected))return;
  // Firefox may omit the Tab object without tabs permission. Recover only the
  // single active tab; its exact page URL and fresh browser menu target must
  // then be proved by the receiving content script before any pixels are read.
  if(!Number.isInteger(tab?.id)){
    const matches=await browser.tabs.query({active:true,lastFocusedWindow:true});
    if(matches.length!==1)return;
    tab=matches[0];
  }
  if(!Number.isInteger(tab?.id)||!Number.isInteger(tab.windowId)||tab.url&&tab.url!==expected)return;
  if(info.menuItemId===menuIds.snapshot&&Number.isInteger(info.targetElementId))captureSnapshot({...tab,url:expected},{targetElementId:info.targetElementId});
  else if(info.menuItemId===menuIds.settings)browser.tabs.sendMessage(tab.id,{kind:"native-settings"},{frameId:0}).catch(()=>{});
});
browser.action.onClicked.addListener(tab=>{
  if(!Number.isInteger(tab?.id)||tab.url&&!EaglePolicy.permittedPage(tab.url))return;
  browser.tabs.sendMessage(tab.id,{kind:"native-settings"},{frameId:0}).catch(()=>{});
});
