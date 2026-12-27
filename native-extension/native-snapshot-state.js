  /* Native-screenshot status is independent from original media and collage.
   * Use only actual, active Eagle PNG identity. UI values are generic. */
  const NATIVE_SCREENSHOT_RECORDS="nativeScreenshotReceiptsV1",nativeScreenshotViews=new Map();
  let nativeScreenshotDigest=null,nativeScreenshotDigestIdentity=null,nativeScreenshotViewEpoch=-1;
  async function nativeScreenshotKey(status){
    const identity=library.identity;
    if(typeof identity!=="string"||!identity||!/^\d{1,30}$/.test(String(status?.id)))return null;
    if(identity!==nativeScreenshotDigestIdentity){nativeScreenshotDigestIdentity=identity;nativeScreenshotDigest=crypto.subtle.digest("SHA-256",new TextEncoder().encode(identity)).then(buf=>Array.from(new Uint8Array(buf),b=>b.toString(16).padStart(2,"0")).join(""));}
    const digest=await nativeScreenshotDigest;
    return identity===library.identity?digest+":"+status.id+":native-png":null;
  }
  function nativeScreenshotRecord(key){return key&&(getCfg(NATIVE_SCREENSHOT_RECORDS)||{})[key]||null;}
  function nativeScreenshotJournal(key,op,token,itemId){
    if(!key)return Promise.resolve({ok:false});
    return browser.runtime.sendMessage({kind:"native-snapshot-journal",key,op,token,itemId}).catch(()=>({ok:false}));
  }
  function nativeNativeSnapshotSource(row,status){
    return !!row?.id&&row.isDeleted===false&&String(row.ext||"").toLowerCase()==="png"&&EaglePolicy.source(row.url)&&
      !/\/(?:photo|video)\/\d+$/.test(row.url)&&statusIdOfUrl(row.url)===String(status.id);
  }
  function nativeNativeSnapshotMarker(row,status){
    if(!nativeNativeSnapshotSource(row,status))return false;
    const name=String(row.name||""),annotation=String(row.annotation||"");
    return new RegExp("(?:^| )"+status.id+" \\d{4}-\\d\\d-\\d\\dT\\d\\d-\\d\\d-\\d\\d\\.\\d{3}Z 原帖快照$").test(name)||
      annotation.split(/\r?\n/)[0]==="原帖快照 / Native post screenshot"&&annotation.split(/\r?\n/).some(line=>line==="Source: "+row.url);
  }
  async function nativeVerifyScreenshotID(itemId,status,epoch,identity,known=false){
    const same=()=>library.epoch===epoch&&library.identity===identity;
    const classify=row=>{
      if(!row||typeof row.isDeleted!=="boolean"||typeof row.ext!=="string"||typeof row.url!=="string"||String(row.id)!==String(itemId))return {state:"unknown"};
      if(!nativeNativeSnapshotSource(row,status)||!known&&!nativeNativeSnapshotMarker(row,status))return {state:"absent"};
      return {state:"saved",item:row};
    };
    try{
      const r=await apiGet("/api/item/info?id="+encodeURIComponent(itemId),1500),row=r?.data;
      await ensureCurrentLibrary();if(!same())return {state:"unknown"};
      if(r?.status==="success"){if(row===null)return {state:"absent"};return classify(row);}
    }catch{}
    // Installed Eagle returned V1 HTTP 500 for a nonexistent item, while
    // the official V2 exact-ID query returned a complete total=0, data=[].
    // A 500 alone proves nothing: only that bounded same-library read can
    // invalidate a confirmed hard-deleted ID. No writes or retries here.
    try{
      await ensureCurrentLibrary();if(!same()||library.identityMode!=="v2")return {state:"unknown"};
      const response=await apiGet("/api/v2/item/get?id="+encodeURIComponent(itemId)+"&fields=id%2Cname%2Curl%2Cext%2CisDeleted&limit=1&offset=0",1500),rows=nativeV2Rows(response,1);
      await ensureCurrentLibrary();if(!same()||!rows)return {state:"unknown"};
      if(!rows.length)return {state:"absent"};
      // An existing exact row can still verify an established durable ID;
      // an unrecognized historical marker is not deletion evidence because
      // field projection may omit its annotation.
      if(rows[0].id!==String(itemId))return {state:"unknown"};
      const checked=classify(rows[0]);return checked.state==="absent"&&nativeNativeSnapshotSource(rows[0],status)?{state:"unknown"}:checked;
    }catch{return {state:"unknown"};}
  }
  async function nativeLookupScreenshot(status,{fresh=false}={}){
    if(fresh)await ensureCurrentLibrary();
    const epoch=library.epoch,identity=library.identity,key=await nativeScreenshotKey(status);
    if(!key||library.epoch!==epoch||!identity)return {state:"unknown",key:null};
    const record=nativeScreenshotRecord(key),same=()=>library.epoch===epoch&&library.identity===identity;
    const accept=async item=>{if(!same())return {state:"unknown",key};await nativeScreenshotJournal(key,"observed",crypto.randomUUID(),String(item.id));return same()?{state:"saved",item,key,epoch}:{state:"unknown",key};};
    if(record?.state==="confirmed"){
      const checked=await nativeVerifyScreenshotID(record.itemId,status,epoch,identity,true);
      if(checked.state==="saved")return {...checked,key,epoch};
      if(checked.state!=="absent")return {state:"unknown",key};
      const deleted=await nativeScreenshotJournal(key,"deleted",record.token,record.itemId);
      if(!deleted?.ok||!same())return {state:"unknown",key};
      forgetItem(String(record.itemId));
    }
    const candidates=new Map();
    for(const row of library.status.get(String(status.id))?.values()||[]){if(row.snapshot&&String(row.ext).toLowerCase()==="png")candidates.set(String(row.id),row);}
    let exact=false;
    if(fresh&&library.identityMode==="v2")try{
      const rows=await nativeV2URLRows({url:status.url,identity,epoch});
      if(rows&&same()){exact=true;for(const row of rows){if(nativeNativeSnapshotMarker(row,status))candidates.set(String(row.id),row);}}
    }catch{}
    let unverified=false;
    for(const [itemId] of candidates){
      const checked=await nativeVerifyScreenshotID(itemId,status,epoch,identity,false);
      if(checked.state==="saved")return accept(checked.item);
      if(checked.state==="unknown")unverified=true;
    }
    if(!same()||unverified)return {state:"unknown",key};
    const latest=nativeScreenshotRecord(key);
    if(latest?.state==="reserved"&&Date.now()-latest.at<=180000||latest?.state==="writing"&&Date.now()-latest.at<=180000)return {state:"pending",key};
    if(latest?.state==="unknown"||latest?.state==="writing")return {state:"unknown",key};
    if(latest?.state==="confirmed"&&latest!==record)return {state:"unknown",key};
    // A different historical handle can share this exact post ID. If the
    // history is still hydrating and there is no trusted prior journal, an
    // exact current-URL empty result does not prove all aliases absent.
    if(!library.loaded||library.hasMore||!exact&&!library.recentValid)return {state:"checking",key};
    return {state:latest?.state==="failed"?"failed":"empty",key,epoch};
  }
  function nativePaintScreenshotButton(btn,state){
    if(!btn)return;
    const classes={saved:"eagle-saved",pending:"eagle-pending",failed:"eagle-fail",unknown:"eagle-fail",checking:"eagle-checking"};
    for(const c of new Set(Object.values(classes)))btn.classList.toggle(c,c===classes[state]);
    const tip={saved:actionText("原帖截图已保存到 Eagle","Post screenshot saved in Eagle"),pending:actionText("原帖截图正在保存","Post screenshot pending"),failed:actionText("原帖截图未保存，可重试","Post screenshot failed; retry"),unknown:actionText("原帖截图状态待核实；请先查看 Eagle","Screenshot status unverified; check Eagle"),checking:actionText("正在核对 Eagle 原帖截图…","Checking Eagle screenshots…")};
    setButtonTip(btn,tip[state]||actionText("保存原帖截图","Save post screenshot"));
  }
  function nativeSyncScreenshot(article,btn){
    btn=btn||ownedWrap(article)?.querySelector(".eagle-native-snapshot");if(!btn||!article?.isConnected)return;
    const status=nativeStatus(article);if(!status)return nativePaintScreenshotButton(btn,"empty");
    if(nativeScreenshotViewEpoch!==library.epoch){nativeScreenshotViews.clear();nativeScreenshotViewEpoch=library.epoch;}
    if(snapshotPending.has(status.id)||snapshotJobs.has(status.id))return nativePaintScreenshotButton(btn,"pending");
    let view=nativeScreenshotViews.get(status.id),now=Date.now();
    if(view){nativePaintScreenshotButton(btn,view.state);if(view.inFlight||now-view.at<4000)return;}
    else nativePaintScreenshotButton(btn,library.loaded?"empty":"checking");
    // No lookup for invisible rows; foreground tick/hydration handles new views.
    const r=article.getBoundingClientRect();if(r.bottom<=0||r.top>=innerHeight)return;
    const record={state:view?.state||"checking",at:now,inFlight:true},epoch=library.epoch;
    if(nativeScreenshotViews.size>=2000&&!view)nativeScreenshotViews.delete(nativeScreenshotViews.keys().next().value);
    nativeScreenshotViews.set(status.id,record);
    nativeLookupScreenshot(status).then(result=>{
      if(library.epoch!==epoch||nativeScreenshotViews.get(status.id)!==record)return;
      record.state=result.state;record.at=Date.now();record.inFlight=false;
      if(btn.isConnected&&nativeStatus(article)?.id===status.id&&!snapshotPending.has(status.id)&&!snapshotJobs.has(status.id))nativePaintScreenshotButton(btn,record.state);
    }).catch(()=>{if(nativeScreenshotViews.get(status.id)===record){record.state="unknown";record.inFlight=false;}});
  }
  function nativeScreenshotInvalidate(){nativeScreenshotViews.clear();scheduleButtonSync();}
  browser.storage.onChanged.addListener((changes,area)=>{if(area==="local"&&changes[NATIVE_SCREENSHOT_RECORDS])nativeScreenshotInvalidate();});
  function nativeSetScreenshotState(status,state){
    if(!status?.id)return;nativeScreenshotViews.set(status.id,{state,at:Date.now(),inFlight:false});scheduleButtonSync();
  }
