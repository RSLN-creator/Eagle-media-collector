/* Inserted inside shared collector's private closure, never page scope. */
  let nativeSelection=null,nativeContext=null,nativeHover=null,nativeInlineIntent=null,nativeToastEl=null,nativeToastTimer=null,nativeNoticeToken=null,nativeDiagnosticEl=null,nativeDiagnosticTimer=null,nativeDiagnosticText="";
  let nativeSnapshotArticle=null,nativeSnapshotPostId=null,nativeDetachedSnapshot=null,nativeLastSelectionStatus=null;
  const nativeDismissedSnapshotTokens=new Set(),nativeSnapshotVisuals=new Map(),nativeFinishedSnapshotTokens=new Set();
  let nativeDiagnosticOwner=null;
  function nativeRememberDismissedSnapshot(token){
    if(typeof token!=="string"||!token)return;
    nativeDismissedSnapshotTokens.add(token);
    if(nativeDismissedSnapshotTokens.size>32)nativeDismissedSnapshotTokens.delete(nativeDismissedSnapshotTokens.values().next().value);
  }
  const NATIVE_CAMERA='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 5.5h4l1.35-2h4.3l1.35 2h4A2.5 2.5 0 0 1 22 8v11a2.5 2.5 0 0 1-2.5 2.5h-15A2.5 2.5 0 0 1 2 19V8a2.5 2.5 0 0 1 2.5-2.5Zm0 2a.5.5 0 0 0-.5.5v11c0 .28.22.5.5.5h15a.5.5 0 0 0 .5-.5V8a.5.5 0 0 0-.5-.5h-5.07l-1.35-2h-2.16l-1.35 2H4.5ZM12 9a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9Zm0 2a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z"/></svg>';
  function nativeStatus(article){
    if(!article?.isConnected)return null;
    try{refreshQuoteScopes(article);const status=getStatusInfo(article);
      return status?.id&&EaglePolicy.source(status.url)?status:null;}catch{return null;}
  }
  function nativeTopArticle(node){
    const start=node?.nodeType===1?node:node?.parentElement;
    if(!start?.closest)return null;
    // A concrete article wins over generic role wrappers. Ascend actual
    // nested quote articles to their single outer X card, never a feed.
    let concrete=start.closest("article,[data-testid=tweet]");
    if(concrete){
      for(let p=concrete.parentElement;p;p=p.parentElement){
        if(p.matches("article,[data-testid=tweet]"))concrete=p;
      }
      return concrete;
    }
    const roles=[];
    for(let p=start;p;p=p.parentElement)if(p.getAttribute("role")==="article")roles.push(p);
    for(const role of roles){
      const nested=[...role.querySelectorAll("article,[data-testid=tweet]")].filter(a=>!a.parentElement?.closest("article,[data-testid=tweet]"));
      if(nested.length>1)continue;
      if(nested.length===1&&nested[0].contains(start))return nested[0];
      if(!nested.length&&nativeStatus(role))return role;
    }
    return null;
  }
  function nativeRecord(article){
    const status=nativeStatus(article);
    return status?{article,id:status.id,url:status.url,page:location.href,at:Date.now()}:null;
  }
  function nativeStill(record,ttl=15000){
    return !!record&&location.href===record.page&&Date.now()-record.at<=ttl&&record.article?.isConnected&&nativeStatus(record.article)?.id===record.id&&nativeStatus(record.article)?.url===record.url;
  }
  function nativeFromEvent(ev){
    for(const node of ev.composedPath?.()||[ev.target]){
      const article=nativeTopArticle(node);
      if(article)return article;
    }
    return null;
  }
  function nativeClearDiagnostic(){
    clearTimeout(nativeDiagnosticTimer);nativeDiagnosticEl?.remove();nativeDiagnosticEl=null;nativeDiagnosticOwner=null;
  }
  function nativePlaceDiagnostic(){
    const tip=nativeDiagnosticEl,node=nativeDiagnosticOwner||nativeToastEl;
    if(!tip?.isConnected)return;
    if(!node?.isConnected||node.dataset.nativeState!=="error"){nativeClearDiagnostic();return;}
    const r=node.getBoundingClientRect(),b=tip.getBoundingClientRect(),margin=8,gap=6;
    // The diagnostic is a viewport portal, not a child of the 40px card.
    // Prefer the space above its card/any overlapping stacked notice.
    const w=b.width,h=b.height;
    const left=Math.max(margin,Math.min(innerWidth-w-margin,(r.left+r.right-w)/2));
    const topEdge=Math.min(r.top,...nativeVisibleNotices().map(n=>n.getBoundingClientRect()).filter(a=>left<a.right&&left+w>a.left).map(a=>a.top));
    const above=topEdge-h-gap,below=r.bottom+gap;
    const top=above>=margin?above:below+h<=innerHeight-margin?below:Math.max(margin,Math.min(above,innerHeight-h-margin));
    tip.style.left=left+"px";tip.style.top=top+"px";tip.style.visibility="visible";
  }
  function nativeHideDiagnosticSoon(node){
    clearTimeout(nativeDiagnosticTimer);
    nativeDiagnosticTimer=setTimeout(()=>{
      const cue=node.querySelector(".eagle-sp-cue");
      if((nativeToastEl!==node&&nativeActiveReceipt?.node!==node)||!nativeDiagnosticEl?.isConnected)return;
      if(cue?.matches(":hover")||document.activeElement===cue||nativeDiagnosticEl.matches(":hover"))return;
      nativeClearDiagnostic();
    },400);
  }
  function nativeShowDiagnostic(node){
    if((nativeToastEl!==node&&nativeActiveReceipt?.node!==node)||!node?.isConnected||node.dataset.nativeState!=="error"||!(node.querySelector(".eagle-sp-announcement")?.textContent||nativeDiagnosticText))return;
    clearTimeout(nativeDiagnosticTimer);
    nativeDiagnosticOwner=node;let tip=nativeDiagnosticEl;
    if(!tip?.isConnected){
      tip=el("div","eagle-native-diagnostic");tip.setAttribute("aria-hidden","true");
      // The same fixed safe message is already announced by the status
      // region and exposed to keyboard/screen readers on the cross.
      tip.addEventListener("pointerenter",()=>clearTimeout(nativeDiagnosticTimer));
      tip.addEventListener("pointerleave",()=>nativeHideDiagnosticSoon(node));
      tip.style.visibility="hidden";document.body.append(tip);nativeDiagnosticEl=tip;
    }
    tip.classList.toggle("eagle-native-permission-tip",node.dataset.nativePermissionHint==="true");
    tip.replaceChildren(document.createTextNode(node.querySelector(".eagle-sp-announcement")?.textContent||nativeDiagnosticText));
    nativePlaceDiagnostic();
  }
  function nativeClearToast(){
    clearTimeout(nativeToastTimer);nativeClearDiagnostic();nativeDiagnosticText="";
    if(nativeDetachedSnapshot){clearTimeout(nativeDetachedSnapshot.expiry);nativeDetachedSnapshot=null;}
    // Remove only foreground paint. A submitted capture's small pixel
    // preview remains attached to its own token until a real terminal.
    if(nativeToastEl){nativeToastEl.classList.remove("show");nativeToastEl.remove();}
    nativeToastEl=null;nativeNoticeToken=null;nativeSnapshotArticle=null;nativeSnapshotPostId=null;nativePositionNotices();
  }
  function nativeMaybeDismissSnapshotAway(){
    const node=nativeToastEl;
    if(!node?.classList.contains("show")||!nativeSnapshotArticle||nativePreviewVisible(nativeSnapshotArticle,nativeSnapshotPostId))return;
    // Drop visual ownership now, keep the verified PNG transaction and
    // toolbar receipt alive. A newer snapshot may safely replace this node.
    clearTimeout(nativeToastTimer);nativeClearDiagnostic();
    const token=nativeNoticeToken;nativeRememberDismissedSnapshot(token);nativeNoticeToken=null;
    nativeSnapshotArticle=null;nativeSnapshotPostId=null;
    const record={token,node,expiry:null};
    nativeDetachedSnapshot=record;record.expiry=setTimeout(()=>{if(nativeDetachedSnapshot===record){record.node.remove();nativeDetachedSnapshot=null;}},180000);
    node.classList.add("eagle-sp-away");node.classList.remove("show");
    nativeToastTimer=setTimeout(()=>{if(nativeToastEl===node&&!node.classList.contains("show")){node.remove();nativeToastEl=null;nativePositionNotices();}},820);
  }
  function nativeSnapshotNoticeBox(text,visual="generic",ratio=1){
    const node=el("div","eagle-save-preview eagle-native-toast show");
    node.setAttribute("role","status");node.setAttribute("aria-live","polite");
    node.dataset.nativeVisual=visual;
    const row=el("div","eagle-sp-thumbs"),thumb=el("div","eagle-sp-thumb single");
    thumb.dataset.nativeRatio=String(ratio);
    const icon=nativeIconElement("span","eagle-native-generic-icon",NATIVE_CAMERA);icon.setAttribute("aria-hidden","true");thumb.append(icon);row.append(thumb);node.append(row);
    nativePreviewFooter(node,text);document.body.append(node);nativeToastEl=node;
    hideButtonTip();nativeLayoutPreview(node);nativePositionNotices();
    return node;
  }
  async function nativePaintSnapshotThumb(data,box,token,dimensions){
    // The source is the verified native PNG already held in the isolated
    // extension context. Decode it here (no request, URL or page serialization).
    // Only a <=220px visual derivative is ever attached to a closed shadow.
    // The raw PNG submitted to Eagle is untouched; the closed shadow is not
    // relied upon as the sole privacy boundary.
    const [w,h]=dimensions,ratio=Math.min(1,220/Math.max(w,h));
    const size=[Math.max(1,Math.round(w*ratio)),Math.max(1,Math.round(h*ratio))];
    let bitmap;
    const record=nativeSnapshotVisuals.get(token);const visualCurrent=()=>!!record&&(record.node===box||record.liveNode===box);
    try{
      await new Promise(resolve=>setTimeout(resolve,0));
      if(!visualCurrent())return;
      const raw=data.slice("data:image/png;base64,".length);
      let bytes;
      if(typeof Uint8Array.fromBase64==="function")bytes=Uint8Array.fromBase64(raw);
      else{
        const padding=raw.endsWith("==")?2:raw.endsWith("=")?1:0;
        bytes=new Uint8Array(raw.length/4*3-padding);
        let position=0;
        for(let i=0;i<raw.length;i+=65536){
          const chunk=atob(raw.slice(i,i+65536));
          for(let j=0;j<chunk.length;j++)bytes[position++]=chunk.charCodeAt(j);
        }
      }
      bitmap=await createImageBitmap(new Blob([bytes],{type:"image/png"}),{resizeWidth:size[0],resizeHeight:size[1],resizeQuality:"high"});
      if(!visualCurrent())return;
      const canvas=document.createElement("canvas");canvas.width=size[0];canvas.height=size[1];
      const ctx=canvas.getContext("2d");if(!ctx)return;
      ctx.drawImage(bitmap,0,0,size[0],size[1]);
      canvas.style.cssText="display:block;width:100%;height:100%;object-fit:contain;pointer-events:none";
      const host=el("span","eagle-native-snapshot-pixels");host.setAttribute("aria-hidden","true");
      host.attachShadow({mode:"closed"}).append(canvas);
      box.querySelector(".eagle-sp-thumb")?.replaceChildren(host);
      box.dataset.nativeVisual="pixels";
    }catch{/* Genuine capture still submits if only its small preview cannot decode. */}
    finally{try{bitmap?.close();}catch{}}
  }
  function nativeStartSnapshotNotice(token,data,article){
    nativeClearToast();nativeNoticeToken=token;nativeResumeReceipts();
    nativeSnapshotArticle=article||null;nativeSnapshotPostId=article&&getStatusInfo(article)?.id;
    if(!document.body||!customNotice())return;
    const dimensions=EaglePolicy.pngDimensions(data);
    const text=actionText("正在保存原帖快照","Saving post screenshot");
    const box=nativeSnapshotNoticeBox(text,"capture",dimensions[0]/dimensions[1]);
    box.dataset.nativeState="pending";nativePreviewStatus(box,text,"pending");
    const record=nativeTrackVisual({kind:"snapshot",node:box,token,done:false});nativeSnapshotVisuals.set(token,record);
    while(nativeSnapshotVisuals.size>64){const old=nativeSnapshotVisuals.keys().next().value;if(old===token)break;nativeForgetVisual(nativeSnapshotVisuals.get(old));nativeSnapshotVisuals.delete(old);}
    nativePaintSnapshotThumb(data,box,token,dimensions);
  }
  function nativeExpireToast(node,duration){
    clearTimeout(nativeToastTimer);
    if(!(duration>0))return;
    const expire=()=>{
      if(nativeToastEl!==node)return;
      // Give a keyboard user who has focused the Open shortcut time to act.
      if(node.contains(document.activeElement)){node.addEventListener("focusout",()=>{if(nativeToastEl===node)nativeToastTimer=setTimeout(expire,duration);},{once:true});return;}
      if(nativeDiagnosticEl?.matches(":hover")||node.querySelector(".eagle-sp-cue")?.matches(":hover")){nativeToastTimer=setTimeout(expire,500);return;}
      nativeClearToast();
    };
    nativeToastTimer=setTimeout(expire,duration);
  }
  function nativeOpenSnapshotItem(id,expectedEpoch){
    if(!id||library.epoch!==expectedEpoch)return;
    // Do not create the legacy hidden anchor containing a private item ID
    // in page DOM. The explicit click navigates directly to the Eagle
    // external protocol from the isolated extension context.
    try{window.location.assign("eagle://item/"+encodeURIComponent(String(id)));}catch{}
  }
  function nativeToast(text,{failed=false,itemId=null,epoch=null,token=null,duration=6500,permission=false,existing=false}={}){
    if(!customNotice()){nativeClearToast();return;}
    if(!document.body)return;
    if(existing){nativeQueueSnapshotResult(token,"existing",text,{item:itemId?{id:itemId}:null,epoch,duration:1200});return;}
    // A late receipt from a previous capture may still update the browser
    // toolbar, but must not replace a newer card or its actual pixels.
    if(token&&nativeNoticeToken&&token!==nativeNoticeToken)return;
    let node=token&&token===nativeNoticeToken?nativeToastEl:null;
    if(!node?.isConnected){
      nativeClearToast();nativeNoticeToken=token;node=nativeSnapshotNoticeBox(text);
    }
    node.dataset.nativeState=failed?"error":existing?"existing":itemId?"receipt":"pending";
    node.dataset.nativePermissionHint=permission?"true":"false";
    nativePreviewStatus(node,text,failed?"failed":existing?"duplicate":itemId?"confirmed":token?"pending":"hint");
    const cue=node.querySelector(".eagle-sp-cue");
    if(failed){
      nativeDiagnosticText=text;
      if(cue){
        // Native title would open a second uncontrolled tooltip. Keep the
        // safe reason directly accessible, and show our bounded portal.
        cue.removeAttribute("title");cue.removeAttribute("aria-hidden");cue.setAttribute("role","img");cue.setAttribute("aria-label",text);cue.tabIndex=0;
        if(!node.dataset.nativeDiagnosticBound){
          node.dataset.nativeDiagnosticBound="true";
          cue.addEventListener("pointerenter",()=>nativeShowDiagnostic(node));
          cue.addEventListener("pointerleave",()=>nativeHideDiagnosticSoon(node));
          cue.addEventListener("focus",()=>nativeShowDiagnostic(node));
          cue.addEventListener("blur",()=>nativeHideDiagnosticSoon(node));
        }
        if(nativeDiagnosticEl?.isConnected)nativeShowDiagnostic(node);
      }
    }else{
      nativeClearDiagnostic();nativeDiagnosticText="";
      if(cue){cue.setAttribute("aria-hidden","true");cue.removeAttribute("role");cue.removeAttribute("aria-label");cue.removeAttribute("tabindex");}
    }
    if(itemId&&!failed&&!node.querySelector(".eagle-native-toast-open")){
      // Item ID stays in this isolated closure; neither it nor its private
      // folder path/filename is written into a data attribute, title or DOM.
      const open=el("button","eagle-native-toast-open");
      open.type="button";open.setAttribute("aria-label",actionText("在 Eagle 中打开此快照","Open this screenshot in Eagle"));
      open.title=actionText("点击在 Eagle 中打开 · 目录与详情见扩展工具栏","Open in Eagle · Folder and details in browser toolbar");
      open.addEventListener("click",async ev=>{
        if(!ev.isTrusted||nativeToastEl!==node)return;ev.preventDefault();ev.stopPropagation();
        try{
          await ensureCurrentLibrary();
          nativeOpenSnapshotItem(itemId,epoch);
        }catch{}
      });
      node.append(open);
    }
    hideButtonTip();nativePositionNotices();nativeExpireToast(node,permission?4200:nativePreviewDelay(failed?"failed":itemId?"confirmed":"pending",duration));
  }
  function nativeClearOwnOverlays(){
    // Only our own temporary tooltips, previews and floating media controls.
    // The selected X card, official X controls, media, and external content
    // remain untouched. The previous transfer's receipt tracking is detached.
    nativeClearToast();
    try{
      // The normal preview now fades at its fixed position. During capture,
      // remove only our own transient nodes synchronously instead of waiting
      // for animation timing; their ensure() paths recreate them later.
      hideButtonTip();eagleTipEl?.remove();hideCollageFab();collageFab?.remove();
      hideQuoteFab();quoteFab?.remove();nativeArchiveMedia();
      document.querySelector("#eagle-collage-result.show-error")?.classList.remove("show-error");nativePositionNotices();
    }catch{}
  }
  function nativeTrackSelection(){
    document.addEventListener("keydown",ev=>{if(ev.isTrusted&&ev.key==="Escape"&&nativeDiagnosticEl?.isConnected)nativeClearDiagnostic();},true);
    window.addEventListener("resize",nativePlaceDiagnostic,{passive:true});
    document.addEventListener("contextmenu",ev=>{
      if(!ev.isTrusted||ev.button!==2&&ev.button!==0)return;
      // Record the context target only. A right-click (even one that never
      // chooses our menu) must not discard a pending first receipt.
      nativeContext=nativeRecord(nativeFromEvent(ev));
    },true);
    document.addEventListener("pointerover",ev=>{
      if(!ev.isTrusted)return;const article=nativeFromEvent(ev);if(article===nativeHover?.article&&nativeHover.page===location.href&&Date.now()-nativeHover.at<900){nativeHover.at=Date.now();return;}nativeHover=nativeRecord(article);
    },true);
    document.addEventListener("focusin",ev=>{
      if(!ev.isTrusted)return;const next=nativeRecord(nativeFromEvent(ev));if(next)nativeHover=next;
    },true);
  }
  function nativeSelectCommand(){
    // Hover is explicit; on an individual status page allow exactly one
    // matching card. No "first article" fallback for screenshot.
    if(nativeStill(nativeHover,15000))return nativeHover.article;
    const match=location.pathname.match(/^\/(?:[A-Za-z0-9_]+|i\/web)\/status\/(\d+)(?:\/|$)/);
    if(!match)return null;
    const candidates=collectPostArticles().filter(a=>nativeStatus(a)?.id===match[1]);
    return candidates.length===1?candidates[0]:null;
  }
  function nativeSnapshotButton(article){
    const button=nativeIconElement("button","eagle-bar-btn eagle-native-snapshot",NATIVE_CAMERA);
    button.type="button";setButtonTip(button,actionText("保存原帖截图","Save post screenshot"));bindButtonTip(button);
    button.addEventListener("click",ev=>{
      if(!ev.isTrusted)return;
      ev.preventDefault();ev.stopPropagation();
      if(!button.isConnected||!article.contains(button))return;
      requestNativeInline(article);
    });
    return button;
  }
  function requestNativeInline(article){
    // While a gesture is awaiting the background's reservation, preserve its
    // exact intent rather than replacing it. Only accepted measureNative
    // clears overlays, so a rejected duplicate cannot erase a first receipt.
    if(nativeInlineIntent)return;
    const record=nativeRecord(article);
    if(!record){if(!nativeNoticeToken&&!nativeSelection)nativeToast(actionText("24 · 未找到原帖，请在正文内右键。","24 · Post not found. Right-click its content."),{failed:true});return;}
    const intent=crypto.randomUUID();
    nativeInlineIntent={...record,intent};
    browser.runtime.sendMessage({kind:"native-inline-request",intent,page:record.page}).catch(()=>{
      if(!nativeNoticeToken&&!nativeSelection)nativeToast(actionText("28 · 截图入口暂不可用，请重试。","28 · Capture entry unavailable. Retry."),{failed:true});
    }).finally(()=>{if(nativeInlineIntent?.intent===intent)nativeInlineIntent=null;});
  }
  function nativeTranslationOnly(css){
    if(css.scale&&css.scale!=="none"&&!/^1(?: 1){0,2}$/.test(css.scale))return false;
    if(css.rotate&&css.rotate!=="none"&&css.rotate!=="0deg")return false;
    if(!css.transform||css.transform==="none")return true;
    try{const m=new DOMMatrixReadOnly(css.transform);return m.is2D&&Math.abs(m.a-1)<.0001&&Math.abs(m.d-1)<.0001&&Math.abs(m.b)<.0001&&Math.abs(m.c)<.0001;}catch{return false;}
  }
  function nativeCapturedBounds(capture){
    const r=capture.rect,k=capture.scale;
    if(capture.viewport){const v=capture.viewport;return {left:Math.ceil((r.x-v.scrollX)*k)/k,top:Math.ceil((r.y-v.scrollY)*k)/k,right:Math.floor((r.x+r.width-v.scrollX)*k)/k,bottom:Math.floor((r.y+r.height-v.scrollY)*k)/k};}
    // Gecko clips to its requested CSS region before native raster rounding.
    // Verified at DPR 1.25 with an immediately adjacent contrasting composer
    // and fixed header: no pixel/antialias bleed at a fractional boundary.
    // Outward rounding would falsely include pixels never requested.
    return {left:r.x-scrollX,top:r.y-scrollY,right:r.x+r.width-scrollX,bottom:r.y+r.height-scrollY};
  }
  function nativeZeroClip(css){
    const m=String(css.clipPath||"").match(/^inset\(([^()]*)\)$/);if(!m||css.filter&&css.filter!=="none"||css.backdropFilter&&css.backdropFilter!=="none"||css.maskImage&&css.maskImage!=="none")return false;
    // Only a mathematically empty percentage inset (or zero length). Never
    // infer from an arbitrary path, calc, rounded shape or unknown units.
    const values=m[1].trim().split(/\s+/).map(x=>/^0(?:px|%)?$/.test(x)?0:/^\d+(?:\.\d+)?%$/.test(x)?parseFloat(x):NaN);
    if(values.length<1||values.length>4||!values.every(Number.isFinite))return false;
    const [t,r=t,b=t,l=r]=values;return t+b>=100||l+r>=100;
  }
  function nativePaintTopLayer(node){
    // A top-layer item paints outside its DOM ancestors' clipping/opacity.
    // Do not use those ancestors to prove an actual visible overlay empty.
    try{return node.matches(":popover-open,:modal,:fullscreen");}catch{return node===document.fullscreenElement;}
  }
  function nativeOcclusion(code,text,node,rect,card,hitKind=""){
    // Private toolbar only: geometric/CSS diagnostics, no local IDs, post
    // content or raw ancestor class names. Page gets the fixed code alone.
    const bounds=r=>r?[r.left,r.top,r.right,r.bottom].map(v=>Number(v).toFixed(2)).join(","):"-";
    let detail="";
    if(node){try{const c=getComputedStyle(node),tag=String(node.tagName||"?").slice(0,15),test=String(node.getAttribute("data-testid")||"");
      detail=" node="+tag+( /^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(test)?" test="+test:"")+" position="+c.position+" display="+c.display+" pointer="+c.pointerEvents+" z="+c.zIndex+" rect="+bounds(rect||node.getBoundingClientRect());}catch{}}
    const r=rect||node?.getBoundingClientRect?.();let overlap=null;
    if(r&&card){const x=Math.max(r.left,card.left)-card.left,y=Math.max(r.top,card.top)-card.top,w=Math.min(r.right,card.right)-Math.max(r.left,card.left),h=Math.min(r.bottom,card.bottom)-Math.max(r.top,card.top);if([x,y,w,h].every(Number.isFinite)&&w>0&&h>0)overlap=[x,y,w,h].map(v=>Math.round(v*10)/10);}
    const error=Object.assign(Error(text+" ["+code+detail+" card="+bounds(card)+(hitKind?" hit="+hitKind:"")+"]"),{nativeReason:code,nativeOverlap:overlap});
    if(r&&card){const left=Math.max(r.left,card.left),top=Math.max(r.top,card.top),right=Math.min(r.right,card.right),bottom=Math.min(r.bottom,card.bottom);if([left,top,right,bottom].every(Number.isFinite)&&right>left&&bottom>top)error.nativeRawOverlap={left,top,right,bottom};}
    return error;
  }
  function nativeShadowRootState(node){try{if(typeof browser.dom?.openOrClosedShadowRoot==="function")return browser.dom.openOrClosedShadowRoot(node)===null?"none":"present";if("openOrClosedShadowRoot" in node)return node.openOrClosedShadowRoot===null?"none":"present";return "unknown";}catch{return "unknown";}}
  function nativeExternalOverlay(article,card){
    const nodes=document.querySelectorAll("body *");
    if(nodes.length>20000)throw Error(actionText("页面内容过多，请刷新后再截图","Page too complex; reload before capture"));
    const nonTransparent=value=>value&&value!=="transparent"&&value!=="rgba(0, 0, 0, 0)"&&!/rgba\([^)]*,\s*0(?:\.0+)?\s*\)$/.test(value);
    const opaque=value=>/^rgb\(/.test(value||"")||/rgba\([^)]*,\s*1(?:\.0+)?\s*\)$/.test(value||"");
    const intersects=r=>r.width>0&&r.height>0&&r.right>card.left&&r.left<card.right&&r.bottom>card.top&&r.top<card.bottom;
    const border=css=>["Top","Right","Bottom","Left"].some(side=>parseFloat(css["border"+side+"Width"])>0&&nonTransparent(css["border"+side+"Color"]));
    const structuralPaint=css=>border(css)||(css.backgroundImage&&css.backgroundImage!=="none")||
      (css.boxShadow&&css.boxShadow!=="none")||(css.outlineStyle&&css.outlineStyle!=="none"&&parseFloat(css.outlineWidth)>0)||
      (css.backdropFilter&&css.backdropFilter!=="none");
    const paint=css=>structuralPaint(css)||nonTransparent(css.backgroundColor);
    const cardCSS=getComputedStyle(article);
    let cardOpaque=opaque(cardCSS.backgroundColor)&&cardCSS.backgroundClip==="border-box"&&
      ["TopLeft","TopRight","BottomLeft","BottomRight"].every(c=>parseFloat(cardCSS["border"+c+"Radius"])===0);
    for(let p=article;p&&cardOpaque;p=p.parentElement){const c=getComputedStyle(p);
      if(Number(c.opacity)!==1||c.mixBlendMode!=="normal"||c.filter!=="none"||c.maskImage&&c.maskImage!=="none")cardOpaque=false;
    }
    // A descendant may have a large overlapping layout rect even though
    // an outside clipping ancestor proves it paints none of those pixels
    // (e.g. hidden/translated items in a host carousel). Only use a
    // conservative disjoint border-box proof; fixed or escaped absolute
    // descendants, transforms, filters and non-applicable inline clipping
    // remain ambiguous and still go through the original overlay guard.
    const clippedOutside=node=>{
      for(let clip=node.parentElement;clip&&clip!==document.body;clip=clip.parentElement){
        const c=getComputedStyle(clip),r=clip.getBoundingClientRect();
        if(!/^(?:block|inline-block|flow-root|flex|inline-flex|grid|inline-grid|list-item)$/.test(c.display))continue;
        const clipX=/^(?:hidden|scroll|auto)$/.test(c.overflowX),clipY=/^(?:hidden|scroll|auto)$/.test(c.overflowY);
        if(!(clipX&&(r.right<=card.left||r.left>=card.right)||clipY&&(r.bottom<=card.top||r.top>=card.bottom)))continue;
        let certain=true;
        // Positioned descendants whose containing block lies outside the
        // candidate clipping element can escape its overflow clip.
        for(let p=node;p&&p!==clip;p=p.parentElement){
          const x=getComputedStyle(p);
          if(x.position==="fixed"||nativePaintTopLayer(p)){certain=false;break;}
          if(x.position==="absolute"){
            const owner=p.offsetParent;
            // offsetParent can be a static table rather than the CSS
            // containing block; require a real positioned owner.
            if(!owner||!clip.contains(owner)||getComputedStyle(owner).position==="static"){certain=false;break;}
          }
        }
        // Rect-axis disjointness is only a proof without rotated/scaled or
        // filter-expanded coordinate spaces. The border box is deliberately
        // larger than the actual clipping padding box.
        for(let p=clip;p&&certain;p=p.parentElement){
          const x=getComputedStyle(p);
          if(!nativeTranslationOnly(x)||x.filter&&x.filter!=="none"||x.backdropFilter&&x.backdropFilter!=="none"||x.boxShadow&&x.boxShadow!=="none"||x.outlineStyle&&x.outlineStyle!=="none"&&parseFloat(x.outlineWidth)>0){certain=false;}
        }
        if(certain)return true;
      }
      return false;
    };
    const obstruction=(node,css,r,behind,backgroundOnly,hasPseudo)=>{
      let top=false;for(let p=node;p&&p!==document.body;p=p.parentElement)if(nativePaintTopLayer(p)){top=true;break;}
      const code=top?"occluded-top-layer":node.closest('[role="dialog"],dialog[open],[aria-modal="true"]')?"occluded-dialog":css.position==="fixed"||css.position==="sticky"?"occluded-fixed":behind?"occluded-behind":css.pointerEvents==="none"?"occluded-pointer-none":hasPseudo?"occluded-pseudo":backgroundOnly?"occluded-background":"occluded-paint";
      const error=nativeOcclusion(code,actionText("原帖与其他可见内容重叠，请移开后重试","Separate visible content overlaps this post"),node,r,card,behind?"behind":"unconfirmed");
      // No special case by row index. Only ordinary external paint with no
      // expanding effects/top-layer ancestors can be a microscopic edge-trim
      // candidate. A newly trimmed rectangle must pass every guard again.
      // Only ordinary, bounded HTML boxes with no element descendants may
      // establish that all paint is confined to this microscopic edge. CSS
      // border-image outsets, reflected/text-stroked or replaced content
      // can paint beyond getBoundingClientRect even without a transform.
      // Do not use any such node to authorize trimming the original region.
      const ordinary=n=>/^(?:DIV|SPAN|P|ARTICLE|SECTION|LI|HEADER|FOOTER|B|I|EM|STRONG|SMALL)$/i.test(n.tagName)&&n.namespaceURI==="http://www.w3.org/1999/xhtml"&&nativeShadowRootState(n)==="none";
      const clipped=v=>/^(?:hidden|clip|auto|scroll)$/.test(v||""),block=c=>/^(?:block|inline-block|flow-root|flex|inline-flex|grid|inline-grid|list-item)$/.test(c.display);
      const rootClips=block(css)&&clipped(css.overflowX)&&clipped(css.overflowY),subtree=node.querySelectorAll("*");
      let bounded=(code==="occluded-paint"||code==="occluded-background")&&!hasPseudo&&ordinary(node)&&subtree.length<=32&&(subtree.length===0||rootClips);
      const nonzero=v=>typeof v==="string"&&v.split(/\s+/).some(x=>{const n=parseFloat(x);return !Number.isFinite(n)||n!==0;});
      const expanded=(p,c)=>c.position==="fixed"||c.position==="sticky"||nativePaintTopLayer(p)||!nativeTranslationOnly(c)||c.filter&&c.filter!=="none"||c.backdropFilter&&c.backdropFilter!=="none"||c.boxShadow&&c.boxShadow!=="none"||c.outlineStyle&&c.outlineStyle!=="none"&&parseFloat(c.outlineWidth)>0||c.textShadow&&c.textShadow!=="none"||c.maskImage&&c.maskImage!=="none"||c.borderImageSource&&c.borderImageSource!=="none"||c.borderImageOutset&&nonzero(c.borderImageOutset)||c.webkitBoxReflect&&c.webkitBoxReflect!=="none"||c.webkitTextStrokeWidth&&nonzero(c.webkitTextStrokeWidth)||c.overflowClipMargin&&nonzero(c.overflowClipMargin)||c.clipPath&&c.clipPath!=="none";
      for(let p=node;p&&bounded;p=p.parentElement)if(expanded(p,getComputedStyle(p))||nativeShadowRootState(p)!=="none")bounded=false;
      // A genuinely clipped ordinary inline translation/decorative subtree
      // can have span children. Verify each cannot escape the root clip;
      // positioned/replaced/shadow/pseudo/top-layer/expanded paint stays
      // outside this proof. Don't infer clipping from translation class names.
      if(bounded&&subtree.length){for(const child of subtree){const c=getComputedStyle(child);if(!ordinary(child)||!['static','relative'].includes(c.position)||expanded(child,c)||["::before","::after"].some(k=>{const q=getComputedStyle(child,k);return q.content&&q.content!=="none"&&q.content!=="normal";})){bounded=false;break;}}}
      if(bounded){const directText=Array.from(node.childNodes).some(n=>n.nodeType===3&&n.textContent.trim());if(directText&&!rootClips)bounded=false;}
      if(!bounded&&(code==="occluded-paint"||code==="occluded-background")&&error.nativeRawOverlap){const o=error.nativeRawOverlap;if(o.right-o.left<=1&&o.bottom-o.top<=1)error.nativeReason="occluded-paint-unbounded";}
      error.nativeEdgeTrimProof=bounded;throw error;
    };
    for(const node of nodes){
      if(article.contains(node)||node.contains(article))continue;
      const r=node.getBoundingClientRect();if(!intersects(r))continue;
      const css=getComputedStyle(node);
      if(css.display==="none"||css.visibility!=="visible"||css.contentVisibility==="hidden"||Number(css.opacity)<=0)continue;
      let hidden=false,stable=true;
      for(let p=node;p&&p!==document.body;p=p.parentElement){
        const c=getComputedStyle(p);
        if(c.display==="none"||c.visibility==="hidden"||c.contentVisibility==="hidden"||Number(c.opacity)<=0||nativeZeroClip(c)){hidden=true;break;}
        if(c.position==="fixed"||c.position==="sticky"||nativePaintTopLayer(p))stable=false;
         if(nativePaintTopLayer(p))break;
      }
      if(hidden||clippedOutside(node))continue;
      const hasText=Array.from(node.childNodes).some(n=>n.nodeType===3&&n.textContent.trim());
      const pseudo=["::before","::after"].some(kind=>{const p=getComputedStyle(node,kind);return p.content&&p.content!=="none"&&p.content!=="normal"&&(p.content!=='""'||paint(p));});
      const content=hasText||pseudo||structuralPaint(css)||nativeShadowRootState(node)==="present"||/^(?:IMG|VIDEO|CANVAS|IFRAME|SVG|INPUT|TEXTAREA|BUTTON|SELECT|OBJECT|EMBED)$/i.test(node.tagName);
      const backgroundOnly=!content&&nonTransparent(css.backgroundColor);
      if(!content&&!backgroundOnly)continue;
      const l=Math.max(card.left,r.left,0),t=Math.max(card.top,r.top,0);
      const right=Math.min(card.right,r.right,document.documentElement.clientWidth);
      const fullBottom=Math.min(card.bottom,r.bottom),bottom=Math.min(fullBottom,document.documentElement.clientHeight);
      // Geometry overlap alone is not an occlusion. Resolve actual hit-test
      // paint order within each overlap region. Tiny non-hit-testable
      // overlays stay fail-closed: absence from the hit stack proves nothing.
      const behind=right>l&&bottom>t&&[.05,.5,.95].every(x=>[.05,.5,.95].every(y=>{
        const stack=document.elementsFromPoint(l+(right-l)*x,t+(bottom-t)*y);
        const own=stack.findIndex(n=>article.contains(n));
        const other=stack.findIndex(n=>n===node||node.contains(n));
        return own>=0&&other>own;
      }));
      if(behind&&(backgroundOnly||cardOpaque)&&(fullBottom<=bottom+.1||stable))continue;
      // A pointer-events:none sibling cannot be placed behind the card from
      // DOM order alone: CSS grid/flex order and stacking contexts may paint
      // it in front. Keep this uncertain path fail-closed.
      obstruction(node,css,r,behind,backgroundOnly,pseudo);
    }
  }
  function nativeMicroEdgeTrim(capture,bounds,error){
    if(!error?.nativeEdgeTrimProof||!error.nativeRawOverlap)return null;
    const o=error.nativeRawOverlap,w=o.right-o.left,h=o.bottom-o.top,rect=capture.rect;
    // Only an actual microscopic corner/edge intersection, not an entire
    // thin overlay across the middle. One CSS pixel is the maximum; no trim
    // of substantial content, and no second trim if a new guard fails.
    if(w<=0||h<=0||w>1||h>1||rect.width<100||rect.height<100)return null;
    const e=.015,choices=[];
    if(o.left<=bounds.left+e&&o.right-bounds.left<=1+e)choices.push({edge:"left",loss:rect.height});
    if(o.right>=bounds.right-e&&bounds.right-o.left<=1+e)choices.push({edge:"right",loss:rect.height});
    if(o.top<=bounds.top+e&&o.bottom-bounds.top<=1+e)choices.push({edge:"top",loss:rect.width});
    if(o.bottom>=bounds.bottom-e&&bounds.bottom-o.top<=1+e)choices.push({edge:"bottom",loss:rect.width});
    choices.sort((a,b)=>a.loss-b.loss);const edge=choices[0]?.edge;if(!edge)return null;
    const r={...rect};if(edge==="left"){r.x++;r.width--;}else if(edge==="right")r.width--;else if(edge==="top"){r.y++;r.height--;}else r.height--;
    return {...capture,rect:r};
  }
  function nativeGeometry(article){
    if(!article?.isConnected||document.querySelector(".eagle-panel-mask"))throw Error(actionText("请关闭设置/分类浮层后再截图","Close overlays before capture"));
    const card=article.getBoundingClientRect();
    if(!nativeTranslationOnly(getComputedStyle(article)))throw Error(actionText("原帖旋转或变形，无法安全截图","Transformed post geometry cannot be verified"));
    const doc=document.documentElement,edge=typeof EaglePlatform!=="undefined"&&EaglePlatform.chromium;
    const capture=EaglePolicy.geometry({
      left:card.left,top:card.top,right:card.right,bottom:card.bottom,
      scrollX:window.scrollX,scrollY:window.scrollY,viewportWidth:doc.clientWidth,viewportHeight:doc.clientHeight,documentHeight:Math.max(doc.scrollHeight,document.body?.scrollHeight||0),allowBelow:!edge,
      scale:devicePixelRatio,visualScale:visualViewport?.scale??1,visualX:visualViewport?.offsetLeft??0,visualY:visualViewport?.offsetTop??0
    });
    if(edge)capture.viewport={width:innerWidth,height:innerHeight,clientWidth:doc.clientWidth,clientHeight:doc.clientHeight,scrollX:window.scrollX,scrollY:window.scrollY};
    // Firefox's vertically long article may extend below the viewport; Edge
    // refuses it above, because its native API can capture only visible pixels.
    // A vertically long article may extend below the viewport, provided its
    // full horizontal width and starting edge are visible, document bounds
    // are valid, all outside paints and non-document ancestors are checked.
    const clipped=snapshotClipBounds(article,article,false);
    if(!clipped||clipped.left>card.left+.1||clipped.right<card.right-.1||clipped.top>card.top+.1||clipped.bottom<card.bottom-.1)throw Error(actionText("帖子内裁切，无法获取完整截图","Post is clipped"));
    for(let p=article.parentElement;p;p=p.parentElement){
      const css=getComputedStyle(p),r=p.getBoundingClientRect();
      if(!nativeTranslationOnly(css)||css.display==="none"||css.visibility!=="visible"||Number(css.opacity)<=0||css.clipPath&&css.clipPath!=="none"||css.filter&&css.filter!=="none"||css.maskImage&&css.maskImage!=="none")
        throw Error(actionText("原帖显示区域无法核实","Post visibility cannot be verified"));
      // Browser-native rectangle capture can render the document's lower
      // portion without scrolling. Nested scroll/clipping containers cannot.
      if(p===doc||p===document.body)continue;
      if(/hidden|clip|scroll|auto/.test(css.overflowX)&&(card.left<r.left-.1||card.right>r.right+.1)||
        /hidden|clip|scroll|auto/.test(css.overflowY)&&(card.top<r.top-.1||card.bottom>r.bottom+.1))throw Error(actionText("帖子被内嵌滚动区域裁切","Post is clipped by an inner scrolling region"));
    }
    const check=region=>{
    const {rect}=region,bounds=nativeCapturedBounds(region),visibleStart=Math.max(bounds.top,card.top,0),visibleEnd=Math.min(bounds.bottom,card.bottom,doc.clientHeight);
    // Check only actual visible hit test points, but check outside paints
    // over the entire bounded native document rectangle below as well.
    for(const fx of [0.01,.25,.5,.75,.99])for(const fy of [0.01,.25,.5,.75,.99]){
      const hits=document.elementsFromPoint(rect.x-scrollX+rect.width*fx,visibleStart+(visibleEnd-visibleStart)*fy);
      // Transparent wrappers may intercept hit tests without painting. The
      // chosen card must be present; outside painted nodes are checked below.
      if(!hits.some(hit=>article.contains(hit)))throw nativeOcclusion("occluded-hit",actionText("原帖被其他页面元素遮挡，请移开后重试","Another element overlaps this post"),hits[0],null,bounds,"own-card-missing");
    }
    // True browser-modal dialogs obscure the page even when their backdrop
    // has no normal DOM rectangle. A merely semantic tooltip/dialog wrapper
    // has no such guarantee: inspect its actual painted descendants below.
    if(document.querySelector("dialog:modal"))throw nativeOcclusion("occluded-top-layer",actionText("请关闭页面模态窗口后再截图","Close the page modal dialog before capture"),document.querySelector("dialog:modal"),null,bounds);
    nativeExternalOverlay(article,bounds);
    };
    let region=capture;for(let trim=0;;trim++){try{check(region);return region;}catch(error){if(trim>=2)throw error;const next=nativeMicroEdgeTrim(region,nativeCapturedBounds(region),error);if(!next)throw error;region=next;}}
  }
  function nativeIdentityIssue(selection){
    if(!selection)return {code:"stale-selection",error:actionText("截图选取已变化：没有有效原帖，请重试","Post selection changed: no active selection")};
    if(Date.now()>selection.expires)return {code:"expired",error:actionText("截图校验已超时，请重新截图","Post verification expired; capture again")};
    if(!selection.article.isConnected)return {code:"recycled",error:actionText("原帖节点已被页面列表回收，请重新截图","Post node changed: timeline recycled it")};
    if(location.href!==selection.page)return {code:"page-changed",error:actionText("截图页面地址已变化，请重试","Post page changed; capture again")};
    if(nativeStatus(selection.article)?.url!==selection.status.url)return {code:"identity-changed",error:actionText("原帖身份已变化，请重试","Post identity changed; capture again")};
    if(library.epoch!==selection.clickEpoch)return {code:"library-changed",error:actionText("Eagle 库已切换，未提交","Eagle library changed; not submitted")};
    return null;
  }
  function nativeVerificationIssue(selection,capture){
    const identity=nativeIdentityIssue(selection);
    if(identity)return identity;
    if(JSON.stringify(selection.capture)!==JSON.stringify(capture))return {error:actionText("截图请求矩形已变化，未提交","Capture request geometry changed; not submitted"),code:"request"};
    try{
      const now=nativeGeometry(selection.article);
      if(JSON.stringify(now)===JSON.stringify(capture))return null;
      // Never retry zoom/device-scale or Chromium viewport/scroll drift. A
      // one-time remeasurement is only for the very same DOM card whose
      // document rectangle moved/resized (e.g. X timeline reflow). The old
      // PNG is discarded; no tolerance or relaxed pixel/occlusion checks.
      if(now.scale!==capture.scale||JSON.stringify(now.viewport)!==JSON.stringify(capture.viewport))return {error:actionText("截图期间的页面尺寸、缩放或滚动已变化，请重试","Capture viewport or scale changed; capture again"),code:"viewport"};
      const fields=["x","y","width","height"].filter(k=>now.rect[k]!==capture.rect[k]);
      const detail=fields.map(k=>k+":"+capture.rect[k]+"→"+now.rect[k]).join(" ");
      return {error:actionText("原帖布局已变化，请重新截图","Post layout changed; capture again")+(detail?" ("+detail+")":""),code:"geometry-drift",retryable:fields.length>0&&!selection.remeasured};
    }catch(error){
      // Keep bounded, concrete visibility/occlusion diagnostics; those are
      // not geometry-retry candidates.
      return {error:String(error?.message||actionText("原帖校验失败，未提交","Post verification failed; not submitted")).slice(0,240),code:error?.nativeReason||"guard",overlap:error?.nativeOverlap||null};
    }
  }
  async function nativeRemeasure(message){
    const selection=nativeSelection;
    if(!selection||selection.token!==message.token||!selection.retryReady||selection.remeasured||JSON.stringify(selection.capture)!==JSON.stringify(message.capture))
      throw Error(actionText("原帖截图重测请求已变化，未提交","Post remeasurement request changed; not submitted"));
    selection.retryReady=false;selection.remeasured=true;
    const assertSame=()=>{
      if(nativeSelection!==selection)throw Error(actionText("原帖截图选取已变化，未提交","Post selection changed; not submitted"));
      const issue=nativeIdentityIssue(selection);if(issue){const e=Error(issue.error);e.nativeReason=issue.code;throw e;}
    };
    assertSame();
    // Give a single small layout update time to settle. This never awaits
    // unbounded page activity, moves the page, or selects another article.
    await new Promise(resolve=>setTimeout(resolve,100));
    assertSame();
    const capture=nativeGeometry(selection.article);
    if(capture.scale!==selection.capture.scale||JSON.stringify(capture.viewport)!==JSON.stringify(selection.capture.viewport))throw Object.assign(Error(actionText("截图重测时页面尺寸、缩放或滚动已变化，未提交","Remeasurement viewport or scale changed; not submitted")),{nativeReason:"viewport"});
    selection.capture=capture;selection.capturedAt=new Date().toISOString();
    return {token:selection.token,capture};
  }
  let nativeTransfer=null;
  async function measureNative(selection){
    nativeTransfer=null;nativeSelection=null;
    let article=null;
    if(selection?.intent){
      const stored=nativeInlineIntent;nativeInlineIntent=null;
      if(!stored||stored.intent!==selection.intent||!nativeStill(stored,4000))throw Error(actionText("原帖已切换，请重新点击截图","Post changed; click screenshot again"));
      article=stored.article;
    }else if(selection?.command){
      article=nativeSelectCommand();
    }else{
      let node;
      try{if(Number.isInteger(selection?.targetElementId))node=browser.menus.getTargetElement(selection.targetElementId);}catch{}
      const exact=nativeTopArticle(node),fallback=nativeStill(nativeContext,15000)?nativeContext.article:null;
      if(exact&&fallback&&nativeStatus(exact)?.id!==nativeStatus(fallback)?.id)
        throw Error(actionText("右键目标已变化，请重新在原帖内右键","Right-click target changed; try again"));
      article=nativeStatus(exact)?exact:fallback;
      nativeContext=null;
    }
    const status=nativeStatus(article);
    if(!status&&location.pathname.match(/\/(?:photo|video)\/\d+$/))throw Error(actionText("请先关闭大图/视频查看器，在原帖正文内截图","Close the media viewer and capture the post card"));
    if(!status)throw Error(actionText("找不到原帖：请在帖子正文、图片或操作栏内右键","Post not found; right-click its content"));
    if(snapshotPending.has(status.id)||snapshotJobs.has(status.id))return {state:"pending"};
    // Existing receipts do not need screenshot permission or any new pixels.
    const page=location.href;nativeLastSelectionStatus={status,epoch:library.epoch};
    let known=await nativeLookupScreenshot(status,{fresh:true});
    if(known.state==="checking"){await loadLibraryIndex();await waitForLibraryHistory();known=await nativeLookupScreenshot(status,{fresh:true});}
    if(page!==location.href||!article.isConnected||nativeStatus(article)?.url!==status.url)throw Object.assign(Error(actionText("原帖已切换，请重新截图","Post changed; capture again")),{nativeReason:"identity-changed"});
    if(known.state==="saved"){nativeSetScreenshotState(status,"saved");nativeToast(actionText("原帖截图已存在（未重复保存）","Screenshot already saved; no duplicate"),{itemId:known.item.id,epoch:known.epoch,existing:true});return {state:"existing"};}
    if(known.state==="pending"){nativeSetScreenshotState(status,"pending");return {state:"pending"};}
    if(!known.key||!["empty","failed"].includes(known.state))throw Object.assign(Error(actionText("不能确认此原帖先前的截图状态；请核对 Eagle 或等待索引后重试，未重复提交","Prior screenshot status cannot be verified. Check Eagle or wait for indexing; no duplicate submitted")),{nativeReason:"snapshot-unverified"});
    nativeSuspendReceipts();nativeClearOwnOverlays();
    // Existing extension-owned hover treatment fades naturally, not a page
    // mutation. A short bounded settle prevents a transient tooltip refusal.
    await new Promise(resolve=>setTimeout(resolve,160));
    if(!article.isConnected||nativeStatus(article)?.url!==status.url)throw Error(actionText("原帖已切换，请重新截图","Post changed; capture again"));
    const capture=nativeGeometry(article),token=crypto.randomUUID(),capturedAt=new Date().toISOString();
    const profile=authorProfileFor(article,status),published=publishedDateFor(article,status),clickEpoch=library.epoch;
    nativeSelection={token,article,status:{...status},capture,page:location.href,expires:Date.now()+9000,capturedAt,profile:{...profile},published:{...published},clickEpoch,receiptKey:known.key,
      options:{authorFolderEnabled:!!getCfg("authorFolderEnabled"),authorGroupEnabled:!!getCfg("authorGroupEnabled"),authorQuarterEnabled:!!getCfg("authorQuarterEnabled"),
        authorRootId:String(getCfg("authorRootId")||""),authorTagEnabled:!!getCfg("authorTag"),notification:officialNotice(),autoOpen:!!getCfg("autoOpen"),rememberFolder:!!getCfg("rememberFolder"),lastFolderId:String(getCfg("lastFolderId")||"")}};
    return {token,capture};
  }
  function nativeFolderPath(folders,id,prefix=[]){
    for(const f of folders||[]){
      if(!f)continue;const name=[...prefix,String(f.name||"未命名")];
      if(String(f.id)===String(id))return name.join(" / ");
      const child=nativeFolderPath(f.children,id,name);if(child)return child;
    }
    return "";
  }
  async function nativeDirectRoute(extra){
    if(extra.authorFolderEnabled)return prepareSaveExtra({...extra,snapshot:true},null);
    if(extra.rememberFolder&&extra.lastFolderId){
      const path=nativeFolderPath(await getFolders(true),extra.lastFolderId);
      if(!path)throw Error(actionText("上次目录不在当前 Eagle 库，请先在收藏设置中选择目录","Previous folder not in this Eagle library; choose folder in settings"));
      return {...extra,folderId:extra.lastFolderId,folderPrepared:true};
    }
    return {...extra,folderPrepared:true};
  }
  function nativeRouteFailure(message,extra){
    if(!extra?.folderPrepared||!extra.folderId)return String(message||"提交失败");
    const path=nativeFolderPath(foldersCache||[],extra.folderId)||"ID "+String(extra.folderId);
    return String(message||"提交失败")+actionText(" · 入库未确认，已确认目录保留："," · Import unconfirmed, folder retained: ")+path;
  }
  function nativeQueueSnapshotResult(token,state,text,opts={}){
    if(token&&nativeFinishedSnapshotTokens.has(token))return false;
    if(token){nativeFinishedSnapshotTokens.add(token);if(nativeFinishedSnapshotTokens.size>128)nativeFinishedSnapshotTokens.delete(nativeFinishedSnapshotTokens.values().next().value);}
    let record=nativeSnapshotVisuals.get(token);if(!record){record={kind:"snapshot",node:null,token,done:false};}
    if(record.done)return false;nativeSnapshotVisuals.delete(token);
    const actual=state==="receipt"?"confirmed":state==="existing"?"duplicate":"failed";
    if(token&&token===nativeNoticeToken){clearTimeout(nativeToastTimer);nativeToastEl=null;nativeNoticeToken=null;nativeSnapshotArticle=null;nativeSnapshotPostId=null;}
    if(nativeDetachedSnapshot?.token===token){clearTimeout(nativeDetachedSnapshot.expiry);nativeDetachedSnapshot=null;}
    if(!record.node&&customNotice()){
      const old=nativeToastEl;record.node=nativeSnapshotNoticeBox(text);record.node.remove();nativeToastEl=old;
    }
    if(record.node){const node=record.node;node.dataset.nativeState=actual==="confirmed"?"receipt":actual==="duplicate"?"existing":"error";const cue=node.querySelector(".eagle-sp-cue");
      if(actual==="failed"&&cue){cue.removeAttribute("aria-hidden");cue.setAttribute("role","img");cue.setAttribute("aria-label",text);cue.title=text;cue.tabIndex=0;cue.addEventListener("pointerenter",()=>nativeShowDiagnostic(node));cue.addEventListener("focus",()=>nativeShowDiagnostic(node));cue.addEventListener("pointerleave",()=>nativeHideDiagnosticSoon(node));cue.addEventListener("blur",()=>nativeHideDiagnosticSoon(node));record.onShow=()=>{nativeDiagnosticText=text;nativeShowDiagnostic(node);};}
      if(opts.item?.id&&actual!=="failed"){const id=opts.item.id,epoch=opts.epoch,open=el("button","eagle-native-toast-open");open.type="button";open.setAttribute("aria-label",actionText("在 Eagle 中打开此快照","Open this screenshot in Eagle"));open.addEventListener("click",async ev=>{if(!ev.isTrusted||nativeActiveReceipt?.node!==node)return;try{await ensureCurrentLibrary();nativeOpenSnapshotItem(id,epoch);}catch{}});node.append(open);}
    }
    return nativeQueueReceipt(record,actual,text,opts.duration||1200);
  }
  function nativeTerminal(token,state,text,opts){
    const {folder="",detail="",source="",item,epoch,duration}=opts||{};
    nativeQueueSnapshotResult(token,state,text,{item,epoch,duration});
    const privateText=[text,folder,detail,source].filter(Boolean).join(" · ");
    browser.runtime.sendMessage({kind:"native-terminal",token,state,text:String(privateText).slice(0,500)}).catch(()=>{});
  }
  async function nativeReceipt(token,item,expectedFolder,expectedEpoch,status,autoOpen=false,receiptKey=null){
    const unconfirmed=async(text)=>{await nativeScreenshotJournal(receiptKey,"unknown",token);if(library.epoch===expectedEpoch)nativeSetScreenshotState(status,"unknown");nativeTerminal(token,"unconfirmed",text,{failed:true});};
    if(library.epoch!==expectedEpoch){await unconfirmed(actionText("14 · Eagle 库已切换，原快照待确认","14 · Eagle library changed; previous screenshot unconfirmed"));return;}
    const verified=item?.id&&await nativeVerifyScreenshotID(String(item.id),status,expectedEpoch,library.identity,false),record=verified?.item;
    // The recent list is only a candidate. Deletion, changed identity or a
    // failed current item-info request must never confirm from a stale row.
    if(verified?.state!=="saved"||!record){await unconfirmed(actionText("18 · 未确认快照入库，请到 Eagle 查看","18 · Snapshot not confirmed; check Eagle"));return;}
    rememberSnapshotReceipt(record,status.id);
    const journal=await nativeScreenshotJournal(receiptKey,"confirmed",token,String(record.id));
    if(!journal?.ok){await unconfirmed(actionText("18 · 已找到截图，但回执记录未确认，请到 Eagle 查看","18 · Screenshot found; receipt record not verified. Check Eagle"));return;}
    nativeSetScreenshotState(status,"saved");
    const ids=Array.isArray(record.folders)?record.folders:null;
    let folder=ids?(ids.length?actionText("目录已确认","Folder confirmed"):actionText("未分类","Unfiled")):actionText("目录待核对","Folder not yet verified");
    if(ids?.length){
      try{const paths=await getFolders(true);const names=ids.map(id=>nativeFolderPath(paths,id)||"ID "+String(id));folder=names.join(" / ");}catch{/* Actual item is confirmed; folder name detail is optional. */}
    }
    if(library.epoch!==expectedEpoch){nativeTerminal(token,"unconfirmed",actionText("14 · 原图库的截图已确认，当前 Eagle 库已切换","14 · Previous library screenshot verified; current library changed"),{failed:true});return;}
    const mismatch=!!expectedFolder&&!!ids&&!ids.includes(expectedFolder)&&!ids.map(String).includes(String(expectedFolder));
    nativeTerminal(token,"receipt",mismatch?actionText("快照已入库（目录与设置不同）","Snapshot saved (different folder)"):actionText("快照已入库","Snapshot saved"),{item:{id:record.id,name:record.name},folder,detail:record.name,source:status.url,epoch:expectedEpoch,duration:7500});
    if(autoOpen)setTimeout(()=>nativeOpenSnapshotItem(record.id,expectedEpoch),300);
  }
  async function submitNativeSnapshot(selection,target,name,extra){
    const {token,status,article,clickEpoch,receiptKey}=selection,key=status.id;
    snapshotPending.add(key);nativeSetScreenshotState(status,"pending");
    const finish=()=>{snapshotPending.delete(key);scheduleButtonSync();};let route=null,stage="baseline",reserved=false,writing=false,postInvoked=false;
    try{
      await ensureCurrentLibrary();
      if(library.epoch!==clickEpoch)throw Error(actionText("Eagle 库已切换，未提交","Eagle library changed; not submitted"));
      const known=await nativeLookupScreenshot(status,{fresh:true});
      if(known.state==="saved"){finish();nativeSetScreenshotState(status,"saved");nativeToast(actionText("原帖截图已存在（未重复保存）","Screenshot already saved; no duplicate"),{token,itemId:known.item.id,epoch:known.epoch,existing:true});return {ok:true,state:"existing"};}
      if(known.state==="pending"){finish();nativeToast(actionText("另一标签页正在处理同一快照，未重复提交","Screenshot already processing in another tab; no duplicate"),{token,duration:2500});return {ok:true,state:"pending"};}
      if(known.key!==receiptKey||!["empty","failed"].includes(known.state))throw Error(actionText("先前截图状态未确认，未重复提交","Prior screenshot unverified; no duplicate submitted"));
      const reservation=await nativeScreenshotJournal(receiptKey,"reserve",token);
      if(!reservation?.ok){if(["writing","reserved","confirmed"].includes(reservation?.state)){finish();nativeScreenshotInvalidate();nativeToast(actionText("同一快照正在处理，未重复提交","Screenshot already processing; no duplicate"),{token,duration:2500});return {ok:true,state:"pending"};}throw Error(actionText("截图协调状态未确认，未重复提交","Screenshot coordination unverified; no duplicate submitted"));}
      reserved=true;
      const preflight=await snapshotReceiptKeys();
      if(!preflight||library.epoch!==clickEpoch)throw Error(actionText("无法读取 Eagle 入库基线，未创建目录","Cannot verify Eagle baseline; no folder created"));
      stage="archive";route=await nativeDirectRoute({...extra,snapshot:true});
      if(library.epoch!==clickEpoch)throw Error(actionText("Eagle 库已切换，未提交","Eagle library changed; not submitted"));
      stage="baseline";const excluded=await snapshotReceiptKeys();
      if(!excluded||library.epoch!==clickEpoch)throw Error(actionText("无法核对 Eagle 入库基线，未提交","Cannot verify Eagle receipt baseline; not submitted"));
      const entry={type:"image",url:target.url,name,snapshot:true,item:null,error:null};
      stage="submit";
      const planned=await nativeScreenshotJournal(receiptKey,"writing",token);
      if(!planned?.ok)throw Error(actionText("截图提交记录未确认，未重复提交","Screenshot submission record unavailable; no duplicate submitted"));
      writing=true;
      if(library.epoch!==clickEpoch)throw Error(actionText("Eagle 库已切换，未提交","Eagle library changed; not submitted"));
      const result=await submitOne(target.url,name,{...route,snapshot:true,nativePostInvoked:()=>{postInvoked=true;}},null);
      if(result.started)postInvoked=true;
      if(!result.started)throw Error(result.error||actionText("Eagle 未接受截图","Eagle did not accept screenshot"));
      if(token===nativeNoticeToken)try{nativeToast(actionText("快照入库中…","Screenshot importing…"),{token,duration:0});}catch{}
      const resolved=items=>{finish();nativeReceipt(token,items[0]?.item,route.folderId||"",clickEpoch,status,!!route.autoOpen,receiptKey).catch(async()=>{await nativeScreenshotJournal(receiptKey,"unknown",token);if(library.epoch===clickEpoch)nativeSetScreenshotState(status,"unknown");nativeTerminal(token,"unconfirmed",actionText("18 · 快照入库待核实","18 · Snapshot receipt unconfirmed"),{failed:true});});};
      const timeout=async()=>{finish();await nativeScreenshotJournal(receiptKey,"unknown",token);if(library.epoch===clickEpoch)nativeSetScreenshotState(status,"unknown");nativeTerminal(token,"unconfirmed",actionText("18 · Eagle 已接收，入库尚未确认","18 · Eagle accepted, receipt not confirmed"),{failed:true});};
      const track=()=>trackPendingSaveEntries([entry],status,excluded,resolved,timeout);
      confirmAll([entry],status,excluded).then(()=>{if(entry.item)resolved([entry]);else if(entry.error)timeout();else track();}).catch(track);
      return {ok:true,state:"submitted"};
    }catch(error){finish();if(reserved)await nativeScreenshotJournal(receiptKey,writing?(postInvoked?"unknown":"not-sent"):"failed",token);if(library.epoch===clickEpoch)nativeSetScreenshotState(status,postInvoked?"unknown":"failed");return {ok:false,error:nativeRouteFailure(String(error?.message||error),route),stage};}
  }
  async function acceptNative(message){
    const selection=nativeSelection;nativeSelection=null;
    if(!selection||message.token!==selection.token)throw Object.assign(Error(actionText("截图选取已变化，未提交","Post selection changed; not submitted")),{nativeReason:"stale-selection"});
    const issue=nativeVerificationIssue(selection,message.capture);if(issue)throw Object.assign(Error(issue.error),{nativeReason:issue.code});
    EaglePolicy.checkImage(message.data,message.capture);
    const {status,profile,published,capturedAt,clickEpoch,options}=selection,key=status.id;
    if(snapshotJobs.has(key)||snapshotPending.has(key))throw Error(actionText("快照已在处理","Snapshot already active"));
    const target={type:"image",url:message.data,sourceStatus:status};
    const name=snapshotFileName((profile.handle?"@"+profile.handle:"X")+" "+key,capturedAt);
    const extra={...options,mediaSource:status,authorProfile:profile,publishedAt:published.value,libraryEpoch:clickEpoch,
      annotation:["原帖快照 / Native post screenshot","Captured: "+capturedAt,"Source: "+status.url,"Published: "+(published.value||"Unknown")].join("\n")};
    snapshotJobs.add(key);
    try{
      // A preview rendering error must never block the already validated
      // PNG transaction or leak the per-post in-flight marker.
      try{nativeStartSnapshotNotice(selection.token,message.data,selection.article);}catch{}
      return await submitNativeSnapshot(selection,target,name,extra);
    }finally{snapshotJobs.delete(key);}
  }
  function explainNativeSnapshot(){
    nativeToast(actionText("原帖截图：右键选择保存原帖截图（当前页），或在扩展选项启用单击截图","Right-click the post to save on this tab, or enable one-click capture in extension Options"),{duration:5500});
  }
  browser.runtime.onMessage.addListener((message,sender)=>{
    if(sender.id!==browser.runtime.id||sender.tab)return undefined;
    try{
      if(message.kind==="native-settings"){openSettingsPanel(collectPostArticles()[0]||null);return Promise.resolve(true);}
      if(message.kind==="native-error"){
        nativeResumeReceipts();
        const token=typeof message.token==="string"?message.token:null;
        if(token&&nativeDismissedSnapshotTokens.has(token)&&!nativeSnapshotVisuals.has(token)){
          // Only an actual job's latest detached PNG preview may reappear
          // for a concrete submission/receipt error; unrelated stale errors
          // never replace a newer operation or resurrect an old prompt.
          return Promise.resolve(true);
        }
        if(typeof nativeLastSelectionStatus!=="undefined"&&nativeLastSelectionStatus?.epoch===library.epoch&&!token&&message.reason!=="permission-granted")nativeSetScreenshotState(nativeLastSelectionStatus.status,"failed");
        const permissionArticle=nativeSelection?.article||nativeInlineIntent?.article;
        nativeTransfer=null;nativeSelection=null;nativeInlineIntent=null;
        if(message.reason==="permission"){
          // No synthetic authorization popup, bottom preview or second
          // "Allow" control. A brief ordinary camera tooltip points to the
          // actual permission switch in private collection settings.
          nativeClearToast();const camera=permissionArticle&&ownedWrap(permissionArticle)?.querySelector(".eagle-native-snapshot");
          if(camera?.isConnected)flashButtonTip(camera,actionText("26 · 收藏设置 → 浏览收藏 → 允许单击截图","26 · Settings → Browsing → Allow one-click capture"),4200);
          return Promise.resolve(true);
        }
        // Background retains the precise reason in the toolbar. Only a
        // generic actionable description enters the X page (no folder paths).
        const safeReasons={
          "geometry-drift":actionText("01 · 原帖布局变动，请重试。","01 · Post layout changed. Retry."),
          "stale-selection":actionText("02 · 截图选取失效，请重试。","02 · Capture selection expired. Retry."),
          recycled:actionText("03 · 原帖已被列表回收，请重试。","03 · Timeline replaced the post. Retry."),
          "identity-changed":actionText("04 · 原帖身份变化，请重试。","04 · Post identity changed. Retry."),
          "page-changed":actionText("05 · 页面或标签页切换，请重试。","05 · Page or tab changed. Retry."),
          expired:actionText("06 · 截图校验超时，请重试。","06 · Capture verification timed out."),
          viewport:actionText("07 · 视口、滚动或缩放变化，请重试。","07 · Viewport, scroll or zoom changed."),
          occluded:actionText("08 · 原帖有遮挡，请移开浮层。","08 · Post is occluded. Move overlays."),
          "occluded-hit":actionText("08.01 · 原帖命中检测被挡。","08.01 · Post hit test blocked."),
          "occluded-paint":actionText("08.02 · 相邻内容可能覆盖原帖。","08.02 · Nearby painted content overlaps."),
          "occluded-paint-unbounded":actionText("08.02 · 微小相邻装饰的绘制边界无法核实。","08.02 · Tiny nearby decoration has unverified paint bounds."),
          "occluded-fixed":actionText("08.03 · 固定栏或悬浮层重叠。","08.03 · Fixed/sticky layer overlaps."),
          "occluded-dialog":actionText("08.04 · 页面弹窗重叠。","08.04 · Page dialog overlaps."),
          "occluded-top-layer":actionText("08.05 · 浏览器顶层浮窗重叠。","08.05 · Top-layer element overlaps."),
          "occluded-behind":actionText("08.06 · 底层内容可见性未核实。","08.06 · Background paint cannot be verified."),
          "occluded-pointer-none":actionText("08.07 · 非交互浮层可能遮挡。","08.07 · Non-interactive overlay overlaps."),
          "occluded-pseudo":actionText("08.08 · 相邻元素伪层可能遮挡。","08.08 · Adjacent pseudo-element overlaps."),
          "occluded-background":actionText("08.09 · 相邻背景绘制范围重叠。","08.09 · Adjacent background overlaps."),
          top:actionText("09 · 请将原帖顶部和完整宽度移入屏幕。","09 · Show post top and full width."),
          clipped:actionText("10 · 原帖被裁切，请调整显示。","10 · Post clipped. Adjust view."),
          transformed:actionText("11 · 原帖变形，无法安全截图。","11 · Post transformed; unsafe capture."),
          "too-large":actionText("12 · 原帖过大，超出截图限制。","12 · Post exceeds capture size limit."),
          complex:actionText("13 · 页面过于复杂，请刷新重试。","13 · Page too complex. Reload."),
          "library-changed":actionText("14 · Eagle 库已切换，未确认。","14 · Eagle library changed."),
          baseline:actionText("15 · 无法读取 Eagle 入库基线。","15 · Eagle receipt baseline unavailable."),
          archive:actionText("16 · 截图归档失败，请检查设置。","16 · Screenshot folder routing failed."),
          connection:actionText("17 · Eagle 连接失败，请检查连接。","17 · Eagle connection failed."),
          submit:actionText("18 · 截图提交或入库未确认。","18 · Screenshot submission/receipt unconfirmed."),
          selection:actionText("19 · 原帖定位失败，未提交。","19 · Post selection failed; not submitted."),
          capture:actionText("20 · 浏览器原生截图失败。","20 · Native browser capture failed."),
          verification:actionText("21 · 原帖截图范围校验失败。","21 · Capture region verification failed."),
          geometry:actionText("22 · 截图像素尺寸无法核实。","22 · Capture pixel geometry unverified."),
          changed:actionText("23 · 原帖状态变化，请重试。","23 · Post state changed. Retry."),
          "not-found":actionText("24 · 未找到原帖，请在正文内右键。","24 · Post not found. Right-click its content."),
          dialog:actionText("25 · 请关闭页面弹窗后截图。","25 · Close the page dialog."),
          permission:actionText("26 · 收藏设置 → 浏览收藏 → 允许单击截图","26 · Settings → Browsing → Allow one-click capture"),
          "mirror-capture":actionText("27 · 镜像页仅支持右键截图。","27 · Mirror page: right-click capture only."),
          "inline-capture":actionText("28 · 截图未完成，请查看扩展工具栏。","28 · Capture incomplete. See toolbar."),
          request:actionText("29 · 截图请求范围已变化，未提交。","29 · Capture request geometry changed."),
          "snapshot-unverified":actionText("30 · 先前截图状态待核实；请查看 Eagle 或等索引完成。","30 · Prior screenshot unverified; check Eagle or wait for indexing.")
        };
        // The token identifies the existing preview, not the failure reason.
        // Preserve known safe diagnoses even after native PNG capture; otherwise
        // a preflight/submit failure looks like an unexplained unconfirmed save.
        let hint=safeReasons[message.reason]||(token&&token===nativeNoticeToken?
          actionText("快照保存未确认；详情见扩展工具栏","Snapshot unconfirmed; see browser toolbar"):
          actionText("原帖截图未完成；请查看扩展工具栏","Capture incomplete; see the extension toolbar"));
        // Only finite relative geometry, never a raw selector/ID/content.
        if(/^occluded-/.test(message.reason||"")&&Array.isArray(message.overlap)&&message.overlap.length===4&&message.overlap.every(v=>Number.isFinite(v)&&v>=0&&v<=100000)){
          const [x,y,w,h]=message.overlap;hint+="\n"+actionText("交叠 ","Overlap ")+w+"×"+h+" px · "+actionText("偏移 ","Offset ")+x+", "+y;
        }
        if(token&&nativeSnapshotVisuals.has(token)){
          nativeQueueSnapshotResult(token,"unconfirmed",hint);return Promise.resolve(true);
        }
        if(nativeNoticeToken&&token!==nativeNoticeToken){nativeQueueSnapshotResult(token,"unconfirmed",hint);return Promise.resolve(true);}
        if(!nativeNoticeToken||token===nativeNoticeToken){
          const permission=message.reason==="mirror-capture";
          nativeToast(hint,{failed:true,token,permission});
          // Every actual authorization failure presents the viable path,
          // not only the first failure in this document.
          if(nativeToastEl?.isConnected)nativeShowDiagnostic(nativeToastEl);
        }
        return Promise.resolve(true);
      }
      if(message.kind==="native-bind-capture"){if(location.href!==message.expectedPage||!EaglePolicy.permittedPage(location.href)||typeof message.challenge!=="string")return Promise.resolve(false);return browser.runtime.sendMessage({kind:"native-bind-capture-ack",challenge:message.challenge,page:location.href}).catch(()=>false);}
      if(message.kind==="native-measure"){
        if(location.href!==message.expectedPage||!EaglePolicy.permittedPage(location.href))throw Error(actionText("页面已切换，请重新截图","Page changed; capture again"));
        return measureNative(message.selection).catch(error=>({error:String(error?.message||error),code:error?.nativeReason||"",overlap:error?.nativeOverlap||null}));
      }
      if(message.kind==="native-verify"){
        if(nativeSelection?.token!==message.token)return Promise.resolve({error:actionText("截图选取已变化，未提交","Post selection changed; not submitted"),code:"stale-selection"});
        const issue=nativeVerificationIssue(nativeSelection,message.capture);
        nativeSelection.retryReady=!!issue?.retryable;
        return Promise.resolve(issue||true);
      }
      if(message.kind==="native-remeasure")return nativeRemeasure(message).catch(error=>({error:String(error?.message||error),code:error?.nativeReason||"",overlap:error?.nativeOverlap||null}));
      if(message.kind==="native-submit-start"){
        if(typeof EaglePlatform==="undefined"||!EaglePlatform.chromium||nativeTransfer||
           nativeSelection?.token!==message.token||
           !Number.isSafeInteger(message.length)||message.length<=8*1024*1024||message.length>EaglePolicy.REQUEST_LIMIT)return Promise.resolve({ok:false});
        const issue=nativeVerificationIssue(nativeSelection,message.capture);if(issue)return Promise.resolve({ok:false,error:issue.error,code:issue.code});
        const transfer={token:message.token,capture:message.capture,length:message.length,offset:0,parts:[]};
        nativeTransfer=transfer;
        setTimeout(()=>{if(nativeTransfer===transfer)nativeTransfer=null;},Math.max(0,nativeSelection.expires-Date.now()));
        return Promise.resolve({ok:true,offset:0});
      }
      if(message.kind==="native-submit-part"){
        const t=nativeTransfer;
        if(!t||t.token!==message.token||nativeSelection?.token!==t.token||Date.now()>nativeSelection.expires||
           message.offset!==t.offset||typeof message.data!=="string"||!message.data.length||
           message.data.length>EaglePolicy.BLOB_CHUNK_BYTES||t.offset+message.data.length>t.length){nativeTransfer=null;return Promise.resolve({ok:false});}
        t.parts.push(message.data);t.offset+=message.data.length;
        return Promise.resolve({ok:true,offset:t.offset});
      }
      if(message.kind==="native-submit-finish"){
        const t=nativeTransfer;nativeTransfer=null;
        if(!t||t.token!==message.token||t.offset!==t.length)return Promise.resolve({ok:false,error:"Incomplete native screenshot transfer"});
        return acceptNative({token:t.token,capture:t.capture,data:t.parts.join("")}).catch(error=>({ok:false,error:String(error?.message||error),code:error?.nativeReason||""}));
      }
      if(message.kind==="native-submit")return acceptNative(message).catch(error=>({ok:false,error:String(error?.message||error),code:error?.nativeReason||""}));
    }catch(error){return Promise.resolve({error:String(error?.message||error)});}
    return undefined;
  });
