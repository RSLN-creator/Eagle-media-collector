/* Privileged background. Never accessible to page scripts directly. */
"use strict";
const inFlight = new Set();
const blobReads=new Set();
const sizeError=code=>Object.assign(Error(code),{code});
async function streamOriginalBlob(res,sendChunk,signal){
  if(!res.ok)return 0; // preserve status/Retry-After; do not download an error body
  const limit=EaglePolicy.BLOB_RESPONSE_LIMIT,chunkBytes=EaglePolicy.BLOB_CHUNK_BYTES;
  const declared=Number(res.headers.get("content-length"));
  if(declared>limit)throw sizeError("image-size");
  if(!res.body?.getReader)throw Error("No response stream");
  const reader=res.body.getReader();
  let staging=new Uint8Array(chunkBytes),used=0,length=0,sequence=0,forwarded=0;
  async function flush(){
    if(!used)return;
    const buffer=used===chunkBytes?staging.buffer:staging.slice(0,used).buffer;
    await sendChunk(sequence++,forwarded,buffer); // one outstanding message, backpressure
    forwarded+=buffer.byteLength;
    staging=new Uint8Array(chunkBytes);used=0;
  }
  try{
    for(;;){
      if(signal.aborted)throw Error("Image stream cancelled");
      const {done,value}=await reader.read();if(done)break;
      length+=value.byteLength;if(length>limit)throw sizeError("image-size");
      for(let at=0;at<value.byteLength;){
        const take=Math.min(chunkBytes-used,value.byteLength-at);
        staging.set(value.subarray(at,at+take),used);used+=take;at+=take;
        if(used===chunkBytes)await flush();
      }
    }
    await flush();
    if(forwarded!==length)throw sizeError("image-stream");
    return length;
  }finally{try{reader.releaseLock();}catch{}}
}
const menuIds = {snapshot:"eagle-native-snapshot"};
const edgePlatform=typeof EaglePlatform!=="undefined"&&EaglePlatform.chromium;
const snapshotJournal=new EagleSnapshotJournal(browser.storage.local);
const archiveLocks=new EagleArchiveLocks(EaglePolicy.lockKey,edgePlatform?{journal:new EagleEdgeArchiveJournal(browser.storage.session)}:{});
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
  if(port.name==="eagle-private-confirm-v1")return nativePrivateConfirmAttach(port);
  if(port.name==="eagle-private-source-v1")return nativeFrameSourceAttach(port);
  if(port.name==="eagle-private-frame-v1")return nativeFrameAttach(port);
  const sender=port.sender,privateUI=nativePrivateSender(sender)||nativeAuthorizedFrame(sender);
  if(!contentSender(sender)&&!privateUI){port.disconnect();return;}
  if(port.name==="eagle-archive-lock-v1"&&!privateUI){archiveLocks.attach(port);return;}
  if(port.name!=="eagle-api-v1"){port.disconnect();return;}
  let used=false,closed=false,controller=new AbortController(),upload=null,uploadTimer=null;
  const edge=typeof EaglePlatform!=="undefined"&&EaglePlatform.chromium;
  function clearUpload(){clearTimeout(uploadTimer);uploadTimer=null;upload=null;}
  port.onDisconnect.addListener(()=>{closed=true;controller.abort();clearUpload();inFlight.delete(port);blobReads.delete(port);});
  const send=value=>{if(!closed)try{port.postMessage(value);}catch{}};
  let ack=null;
  function sendChunk(sequence,offset,data){
    return new Promise((resolve,reject)=>{
      const signal=controller.signal;
      function cleanup(){signal.removeEventListener("abort",aborted);ack=null;}
      function aborted(){cleanup();reject(Error("Image stream cancelled"));}
      if(closed||signal.aborted){reject(Error("Image stream cancelled"));return;}
      ack={sequence,received:offset+data.byteLength,complete:()=>{cleanup();resolve();}};
      signal.addEventListener("abort",aborted,{once:true});
      try{port.postMessage({kind:"chunk",sequence,offset,data});}
      catch(error){cleanup();reject(error);}
    });
  }
  const uploadError=()=>{
    used=true;clearUpload();inFlight.delete(port);controller.abort();
    send({kind:"error",code:"image-stream"});
  };
  port.onMessage.addListener(async message=>{
    if(closed)return;
    if(nativeFrameSender(sender)&&!nativeAuthorizedFrame(sender)){port.disconnect();return;}
    if(privateUI&&(message?.method!=="GET"||!["/api/folder/list","/api/tag/list"].some(path=>message.url===EaglePolicy.API_ORIGIN+path))){
      send({kind:"error",code:"private-read-only"});return;
    }
    if(used){if(ack&&message?.kind==="ack"&&message.sequence===ack.sequence&&message.received===ack.received)ack.complete();return;}
    if(edge&&message?.kind==="upload-start"){
      if(upload||message.method!=="POST"||message.url!==EaglePolicy.API_ORIGIN+"/api/item/addFromURL"||
         !Number.isSafeInteger(message.length)||message.length<=8*1024*1024||message.length>EaglePolicy.REQUEST_LIMIT||inFlight.size>=16){uploadError();return;}
      // Reserve a bounded slot before accepting any string parts. This is
      // only transport: the full existing policy validates before any POST.
      inFlight.add(port);upload={spec:{method:message.method,url:message.url,responseType:message.responseType,timeout:message.timeout},length:message.length,offset:0,parts:[]};
      uploadTimer=setTimeout(uploadError,30000);send({kind:"upload-ack",offset:0});return;
    }
    if(upload){
      if(message?.kind!=="upload-chunk"||message.offset!==upload.offset||typeof message.data!=="string"||
         !message.data.length||message.data.length>EaglePolicy.BLOB_CHUNK_BYTES||upload.offset+message.data.length>upload.length){uploadError();return;}
      upload.parts.push(message.data);upload.offset+=message.data.length;
      send({kind:"upload-ack",offset:upload.offset});
      if(upload.offset!==upload.length)return;
      message={...upload.spec,data:upload.parts.join("")};clearUpload();
    }
    used=true;let timer,timedOut=false;
    try{
      const req=EaglePolicy.request(message);
      if(!inFlight.has(port)&&inFlight.size>=16)throw Error("Collector queue full");
      if(req.blob){if(blobReads.size>=2)throw sizeError("image-busy");blobReads.add(port);}
      inFlight.add(port);
      timer=setTimeout(()=>{timedOut=true;controller.abort();},req.timeout);
      const res=await fetch(req.url,{
        method:req.method,body:req.body,credentials:"omit",redirect:"error",referrerPolicy:"no-referrer",
        headers:req.method==="POST"?{"Content-Type":"application/json"}:{Accept:req.binary?"image/*,*/*;q=0.8":"application/json"},
        signal:controller.signal
      });
      if(req.blob){if(res.url!==req.url)throw sizeError("image-stream");const length=await streamOriginalBlob(res,sendChunk,controller.signal);send({kind:"result",response:{status:res.status,responseHeaders:[...res.headers].map(([k,v])=>k+": "+v).join("\r\n"),length}});return;}
      if(!res.body?.getReader)throw Error("No response stream");
      const reader=res.body.getReader(),parts=[];let length=0,last=0;
      try{
        for(;;){
          const {done,value}=await reader.read();
          if(done)break;
          length+=value.byteLength;
          if(length>EaglePolicy.RESPONSE_LIMIT)throw sizeError("response-size");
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
    }catch(error){send({kind:timedOut?"timeout":"error",code:["image-size","image-busy","response-size","image-stream"].includes(error?.code)?error.code:null});}
    finally{clearTimeout(timer);controller.abort();inFlight.delete(port);blobReads.delete(port);}
  });
});
const captures=new Set(),pendingReceipts=new Map(),latestByTab=new Map();
// Persist only opaque tokens, tab IDs, timestamps and state, never pixels,
// source, folder or name. A dormant MV3 worker can receive a late receipt.
const edgeReceiptReady=edgePlatform?browser.storage.session.get("eaglePendingReceiptsV1").then(value=>{
  const rows=value.eaglePendingReceiptsV1??[];
  if(!Array.isArray(rows)||rows.length>64)throw Error("Invalid screenshot receipt journal");
  for(const [token,record] of rows){
    if(typeof token!=="string"||!Number.isInteger(record?.tabId)||!Number.isFinite(record.at)||
       !["awaiting","submitted"].includes(record.state)||Date.now()-record.at>180000)continue;
    pendingReceipts.set(token,record);
    const older=pendingReceipts.get(latestByTab.get(record.tabId));
    if(!older||record.at>=older.at)latestByTab.set(record.tabId,token);
  }
}):Promise.resolve();
edgeReceiptReady.catch(()=>{});
let receiptSaveTail=Promise.resolve();
function persistEdgeReceipts(){
  if(!edgePlatform)return Promise.resolve();
  const write=receiptSaveTail.then(()=>edgeReceiptReady).then(()=>browser.storage.session.set({eaglePendingReceiptsV1:[...pendingReceipts.entries()]}));
  receiptSaveTail=write.catch(()=>{});return write;
}
async function activeUnchanged(tab){
  const [current]=await browser.tabs.query({active:true,windowId:tab.windowId});
  const win=await browser.windows.get(tab.windowId);
  const edge=typeof EaglePlatform!=="undefined"&&EaglePlatform.chromium;
  return win.focused&&current?.id===tab.id&&(edge?current.url===tab.url&&EaglePolicy.permittedPage(current.url):(!current.url||current.url===tab.url));
}
async function badge(tabId,text,title){
  try{await browser.action.setBadgeText({tabId,text});await browser.action.setTitle({tabId,title});}catch{}
}
async function notify(tab,text,token=null,reasonOverride=null,stage="generic",overlap=null){
  // Only a coarse, fixed code may cross into the X page. The full reason,
  // including any private folder/path from a failed import, stays in chrome.
  const reason=(reasonOverride&&reasonOverride!=="guard"?reasonOverride:null)||(/Eagle 库已切换|Eagle library changed/i.test(text)?"library-changed":
    /无法(?:读取|核对) Eagle.*基线|Cannot verify Eagle.*baseline/i.test(text)?"baseline":
    /自动归档失败|上次目录不在|根目录|folder.*(?:failed|missing)|Previous folder not in/i.test(text)?"archive":
    /连接失败|网络错误|network error|connection refused|HTTP\s+5\d\d/i.test(text)?"connection":
    /Eagle 未接受|Eagle 返回|Eagle did not accept|提交失败/i.test(text)?"submit":
    /遮挡|重叠|overlap|covers the post/i.test(text)?"occluded":
    /旋转|变形|transformed/i.test(text)?"transformed":
    /顶部|top.*width/i.test(text)?"top":
    /裁切|clipped/i.test(text)?"clipped":
    /原帖过大|截图限制/i.test(text)?"too-large":
     /标签页.*变化|页面地址.*变化|页面已切换/i.test(text)?"page-changed":
     /原帖.*回收/i.test(text)?"recycled":
     /原帖身份.*变化/i.test(text)?"identity-changed":
     /校验已超时/i.test(text)?"expired":
    /内容过多|too complex/i.test(text)?"complex":
    /位置已变化|切换|已变化|changed/i.test(text)?"changed":
    /找不到原帖|Post not found/i.test(text)?"not-found":
    /弹层|弹窗|模态|dialog|modal/i.test(text)?"dialog":
    /缩放|尺寸|zoom|scale/i.test(text)?"geometry":stage);
  const safeOverlap=/^occluded-/.test(reason)&&Array.isArray(overlap)&&overlap.length===4&&overlap.every(v=>Number.isFinite(v)&&v>=0&&v<=100000)?overlap.map(v=>Math.round(v*10)/10):null;
  try{await browser.tabs.sendMessage(tab.id,{kind:"native-error",token,reason,overlap:safeOverlap},{frameId:0});}catch{}
  await badge(tab.id,"!",text);
}
const nativePermissionPrompts=new Map(),nativePermissionDirectAttempt=new Map();
const nativeCaptureGrant={origins:["<all_urls>"]};
const nativePermissionURL=()=>browser.runtime.getURL("native-permission.html");
async function clearNativePermissionPrompt(record){
  if(!record||nativePermissionPrompts.get(record.tab.id)!==record)return;
  nativePermissionPrompts.delete(record.tab.id);clearTimeout(record.timer);
  const expected=nativePermissionURL()+"#"+record.token;
  try{if(await browser.action.getPopup({tabId:record.tab.id})===expected)await browser.action.setPopup({tabId:record.tab.id,popup:""});}catch{}
}
async function openNativePermissionPrompt(tab){
  if(!EaglePolicy.directCapturePage(tab.url)||!await activeUnchanged(tab))return false;
  if(await browser.permissions.contains(nativeCaptureGrant))return true;
  const previous=nativePermissionPrompts.get(tab.id);
  if(previous&&previous.tab.url===tab.url&&Date.now()-previous.at<120000){
    const configured=await browser.action.getPopup({tabId:tab.id}).catch(()=>"");
    if(configured===nativePermissionURL()+"#"+previous.token){
      // The user may have clicked outside the existing browser-owned popup.
      // A fresh genuine camera/help gesture may reopen that exact challenge;
      // this does not itself request or grant browser permission.
      if(!await activeUnchanged(tab)||nativePermissionPrompts.get(tab.id)!==previous)return false;
      try{await browser.action.openPopup({windowId:tab.windowId});}catch{}
      return true;
    }
    if(configured)return false; // unrelated sensitive confirmation owns popup
  }
  if(previous)await clearNativePermissionPrompt(previous);
  const configured=await browser.action.getPopup({tabId:tab.id}).catch(()=>"");
  if(configured&&!configured.startsWith(nativePermissionURL()+"#"))return false; // never replace an unrelated private confirmation
  const record={tab,token:crypto.randomUUID(),at:Date.now(),timer:null};nativePermissionPrompts.set(tab.id,record);
  record.timer=setTimeout(()=>clearNativePermissionPrompt(record),120000);
  try{
    await browser.action.setPopup({tabId:tab.id,popup:"native-permission.html#"+record.token});
    if(!await activeUnchanged(tab)||nativePermissionPrompts.get(tab.id)!==record){await clearNativePermissionPrompt(record);return false;}
    try{await browser.action.openPopup({windowId:tab.windowId});}catch{/* browser may require a user click on the toolbar */}
    return true;
  }catch{await clearNativePermissionPrompt(record);return false;}
}
async function nativePermissionMessage(message,sender){
  if(sender.id!==browser.runtime.id||sender.tab||typeof message.token!=="string"||sender.url!==nativePermissionURL()+"#"+message.token)return false;
  const record=[...nativePermissionPrompts.values()].find(r=>r.token===message.token);
  if(!record||!await activeUnchanged(record.tab))return false;
  if(message.kind==="native-permission-check")return true;
  if(message.kind==="native-permission-result"){
    const granted=message.allowed===true&&await browser.permissions.contains(nativeCaptureGrant);nativePermissionDirectAttempt.set(record.tab.id,granted?"granted":"denied");
    await clearNativePermissionPrompt(record);
    await badge(record.tab.id,granted?"":"!",granted?"长期单击截图已授权；请再次点击原帖相机":"未授权；可右键原帖截图（当前页）");
    return granted;
  }
  return false;
}
browser.tabs.onRemoved.addListener(id=>{nativePermissionDirectAttempt.delete(id);const r=nativePermissionPrompts.get(id);if(r)clearNativePermissionPrompt(r);});
browser.permissions.onRemoved.addListener(()=>nativePermissionDirectAttempt.clear());
async function nativeTryDirectPermission(tab){
  // Called only after a trusted inline gesture actually failed for missing
  // capture authorization. Browser-enforced user-gesture rules are not bypassed.
  if(!EaglePolicy.directCapturePage(tab.url)||!await activeUnchanged(tab))return "invalid";
  if(await browser.permissions.contains(nativeCaptureGrant))return "granted";
  if(nativePermissionDirectAttempt.get(tab.id)==="denied")return "denied";
  if(nativePermissionDirectAttempt.get(tab.id)!=="unsupported")try{
    const requested=await browser.permissions.request(nativeCaptureGrant),granted=requested&&await browser.permissions.contains(nativeCaptureGrant);
    nativePermissionDirectAttempt.set(tab.id,granted?"granted":"denied");return granted?"granted":"denied";
  }catch{nativePermissionDirectAttempt.set(tab.id,"unsupported");}
  const opened=await openNativePermissionPrompt(tab);return opened?"popup":"unsupported";
}
async function captureSnapshot(tab,selection){
  if(!Number.isInteger(tab?.id)||!Number.isInteger(tab.windowId))return {error:"浏览器标签页不可用"};
  if(!EaglePolicy.permittedPage(tab.url))return {error:"当前页面不支持 X 原帖截图"};
  // Reserve before every asynchronous operation, including the optional
  // alias permission check. A second gesture must never send native-error
  // to the current capture or clear its content selection/token.
  if(captures.has(tab.id)){await badge(tab.id,"…","已有截图在处理中，请稍后");return {error:"已有截图在处理中"};}
  let interrupted=false,token="",stage="selection";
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
    // With optional all-sites authorization, in-page capture is restricted
    // to the actual X origin. Existing browser gestures retain their exact
    // allowlist. Holding the reservation across this await prevents an
    // alias permission denial from racing an accepted native menu capture.
    if(selection.intent&&!EaglePolicy.directCapturePage(tab.url)){
      const widened=await browser.permissions.contains({origins:["<all_urls>"]}).catch(()=>true);
      if(widened){const failure=Error("此站点请使用右键截图，不使用可选单击截图权限。");failure.nativeReason="mirror-capture";throw failure;}
    }
    const current=()=>!interrupted&&activeUnchanged(tab);
    if(!await current())throw Error("标签页已变化，未截图，请重试");
    const send=(kind,extra={})=>browser.tabs.sendMessage(tab.id,{kind,...extra},typeof EaglePlatform!=="undefined"&&EaglePlatform.chromium&&selection.documentId?{documentId:selection.documentId}:{frameId:0});
    // The browser native menu/command/toolbar grants activeTab. A trusted
    // in-page button can reuse that grant or the user's explicit optional
    // capture authorization. Only an actual permission failure from a trusted
    // inline action can open the optional user-controlled authorization flow.
    let measured=await send("native-measure",{selection,expectedPage:tab.url});
    if(measured?.state==="existing"||measured?.state==="pending") {await badge(tab.id,measured.state==="existing"?"✓":"…",measured.state==="existing"?"原帖截图已经存在，未重复保存":"该原帖截图正在处理");return {ok:true,state:measured.state};}
    if(!measured?.token||!measured.capture)throw Object.assign(Error(measured?.error||"找不到原帖，请在帖子正文内右键选择保存原帖截图"),{nativeReason:measured?.code||null,nativeOverlap:measured?.overlap||null});
    token=measured.token;
    if(!await current()||interrupted)throw Error("标签页已变化，未截图，请重试");
    const zoom=await browser.tabs.getZoom(tab.id);
    const edge=typeof EaglePlatform!=="undefined"&&EaglePlatform.chromium;
    let data;
    for(let attempt=0;attempt<2;attempt++){
      const captureOptions=edge?{format:"png"}:EaglePolicy.captureOptions(measured.capture,zoom);
      if(!await current()||interrupted)throw Error("标签页或缩放已变化，未截图，请重试");
      stage="capture";
      try{data=await browser.tabs.captureVisibleTab(tab.windowId,captureOptions);}
      catch(error){
        const raw=String(error?.message||"");
        const missing=/permission|activeTab|not allowed|access denied|requires.*all_urls/i.test(raw);
        if(missing){
          const failure=Error("截图权限未授予：在原帖右键选择保存原帖截图（临时当前标签页）；或在扩展选项启用单击截图权限（持续授权）。");
          failure.nativeReason=EaglePolicy.directCapturePage(tab.url)?"permission":"mirror-capture";throw failure;
        }
        const failure=Error("浏览器原生截图失败，未保存；请检查原帖可见范围、缩放和扩展工具栏。");
        failure.nativeReason="capture";throw failure;
      }
      stage="verification";
      if(edge){
        let full=data;data=null;
        try{
          if(!await current()||interrupted)throw Error("标签页已变化，未截图");
          data=await edgeCropVisiblePNG(full,measured.capture);
        }finally{full=null;}
      }
      EaglePolicy.checkImage(data,measured.capture);
      if(Math.abs(await browser.tabs.getZoom(tab.id)-zoom)>.00001)throw Error("截图期间页面缩放已变化，未保存，请重试");
      if(!await current()||interrupted)throw Error("标签页已变化，未截图，请重试");
      const verified=await send("native-verify",{token,capture:measured.capture});
      if(!await current()||interrupted)throw Error("截图期间标签页已变化，未提交");
      if(verified===true)break;
      if(attempt===0&&verified?.code==="geometry-drift"&&verified.retryable===true){
        // The earlier PNG may contain a stale region. Dispose it before a
        // fresh same-card measurement; never send it to Eagle or the page.
        data=null;
        const fresh=await send("native-remeasure",{token,capture:measured.capture});
        if(fresh?.token!==token||!fresh.capture)throw Object.assign(Error(fresh?.error||"原帖重测失败，未提交截图"),{nativeReason:fresh?.code||null,nativeOverlap:fresh?.overlap||null});
        if(!await current()||interrupted||Math.abs(await browser.tabs.getZoom(tab.id)-zoom)>.00001||interrupted)throw Error("截图重测期间标签页或缩放已变化，未提交");
        measured=fresh;continue;
      }
      throw Object.assign(Error(verified?.error||"原帖位置已变化，请重新截图"),{nativeReason:verified?.code||null,nativeOverlap:verified?.overlap||null});
    }
    if(edge){
      await edgeReceiptReady;
      for(const [key,value] of pendingReceipts)if(Date.now()-value.at>180000)pendingReceipts.delete(key);
      if(pendingReceipts.size>=64)throw Error("Screenshot receipt queue full");
      if(!await current()||interrupted)throw Error("Tab changed before screenshot submission");
    }
    const record={tabId:tab.id,at:Date.now(),state:"awaiting"};
    pendingReceipts.set(token,record);latestByTab.set(tab.id,token);
    if(edge){
      await persistEdgeReceipts();
      if(!await current()||interrupted)throw Error("标签页已变化，未提交截图，请重试");
    }
    setTimeout(()=>{
      if(pendingReceipts.get(token)!==record)return;
      pendingReceipts.delete(token);
      if(edge)persistEdgeReceipts().catch(()=>{});
      if(latestByTab.get(tab.id)===token)badge(tab.id,"?","快照入库尚未确认，请到 Eagle 查看");
    },180000);
    stage="submit";
    let result;
    if(edge&&data.length>8*1024*1024){
      const initial=await send("native-submit-start",{token,capture:measured.capture,length:data.length});
      if(!initial?.ok||initial.offset!==0)throw Object.assign(Error(initial?.error||"Screenshot transfer refused"),{nativeReason:initial?.code||null});
      for(let offset=0;offset<data.length;){
        if(!await current()||interrupted)throw Error("Screenshot transfer interrupted");
        const part=data.slice(offset,offset+EaglePolicy.BLOB_CHUNK_BYTES);
        const ack=await send("native-submit-part",{token,offset,data:part});
        offset+=part.length;
        if(!ack?.ok||ack.offset!==offset)throw Error("Incomplete screenshot transfer");
      }
      if(!await current()||interrupted)throw Error("标签页已变化，未提交截图，请重试");
      result=await send("native-submit-finish",{token});
    }else result=await send("native-submit",{token,capture:measured.capture,data});
    if(!result?.ok){
      if(["baseline","archive","submit"].includes(result?.stage))stage=result.stage;
      throw Object.assign(Error(result?.error||"Eagle 未接受截图"),{nativeReason:result?.code||null});
    }
    if(result.state==="existing"||result.state==="pending"){pendingReceipts.delete(token);if(edge)persistEdgeReceipts().catch(()=>{});await badge(tab.id,result.state==="existing"?"✓":"…",result.state==="existing"?"原帖截图已经存在，未重复保存":"该原帖截图正在处理");return {ok:true,state:result.state};}
    if(result.state!=="submitted")throw Error("快照状态未知，未确认入库");
    if(pendingReceipts.has(token)&&record.state==="awaiting"){
      record.state="submitted";if(edge)persistEdgeReceipts().catch(()=>{});await badge(tab.id,"…","快照入库中，尚未确认");
    }
    return {ok:true,state:"submitted"};
  }catch(error){
    if(token){pendingReceipts.delete(token);if(typeof EaglePlatform!=="undefined"&&EaglePlatform.chromium)persistEdgeReceipts().catch(()=>{});}
    const text=String(error?.message||"原生截图失败，请重新尝试").slice(0,240);
    let reason=error?.nativeReason||null;
    if(reason==="permission"&&selection.intent&&!interrupted){
      const outcome=await nativeTryDirectPermission(tab).catch(()=>"unsupported");
      if(outcome==="granted"){await notify(tab,"长期单击截图已授权，请再次点击相机",token||null,"permission-granted",stage);return {error:"Permission granted; click again"};}
      if(outcome==="popup")reason="permission-popup";
    }
    await notify(tab,text,token||null,reason,stage,error?.nativeOverlap||null);return {error:text};
  }finally{
    captures.delete(tab.id);
    browser.tabs.onActivated.removeListener(activate);
    browser.tabs.onUpdated.removeListener(update);
    browser.windows.onFocusChanged.removeListener(focus);
    browser.tabs.onZoomChange.removeListener(zoomChanged);
  }
}
function contentSender(sender){
  return sender?.id===browser.runtime.id&&sender.frameId===0&&Number.isInteger(sender.tab?.id)&&!sender.tab.incognito&&EaglePolicy.permittedPage(sender.url);
}
browser.runtime.onMessage.addListener((message,sender)=>{
  if(["native-permission-check","native-permission-result"].includes(message.kind))return nativePermissionMessage(message,sender);
  if(nativePrivateSender(sender))return nativePrivateMessage(message,sender);
  if(!contentSender(sender))return undefined;
  if(message.kind==="native-permission-help")return openNativePermissionPrompt({...sender.tab,url:sender.url}).catch(()=>false);
  if(message.kind==="native-snapshot-journal")return snapshotJournal.change(message,sender).catch(()=>({ok:false}));
  if(message.kind==="native-private-settings")return nativeLaunchPrivateSettings(sender);
  if(message.kind==="native-private-category")return nativeLaunchPrivate(message.payload,sender);
  if(message.kind==="native-media-error"&&typeof message.text==="string"&&message.text.length<=500){
    return badge(sender.tab.id,"!",message.text).then(()=>true);
  }
  if(message.kind==="native-inline-request"&&typeof message.intent==="string"&&/^[a-f0-9-]{36}$/i.test(message.intent)){
    return captureSnapshot({...sender.tab,url:sender.url},{intent:message.intent,documentId:sender.documentId});
  }
  if(message.kind==="native-terminal"&&["receipt","unconfirmed"].includes(message.state)&&typeof message.token==="string"){
    return (async()=>{
    if(edgePlatform){try{await edgeReceiptReady;}catch{return false;}}
    const record=pendingReceipts.get(message.token);
    if(!record||record.tabId!==sender.tab.id||Date.now()-record.at>180000)return false;
    pendingReceipts.delete(message.token);record.state=message.state;
    if(edgePlatform)persistEdgeReceipts().catch(()=>{});
    if(latestByTab.get(record.tabId)===message.token){
      badge(record.tabId,message.state==="receipt"?"✓":"?",String(message.text||"快照状态").slice(0,500));
      if(message.state==="receipt")setTimeout(()=>{if(latestByTab.get(record.tabId)===message.token){latestByTab.delete(record.tabId);browser.action.setBadgeText({tabId:record.tabId,text:""}).catch(()=>{});}},7000);
    }
    return true;
    })();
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
