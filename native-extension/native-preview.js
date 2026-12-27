  // Only fixed messages may enter a content page. Private diagnostics from
  // Eagle (paths, folder IDs, response bodies, URLs) stay in browser chrome.
  function nativeSafeMediaFailure(value){
    const raw=String(value||"");
    const hint=actionText("；详情见扩展工具栏","; see extension toolbar");
    if(/library changed|库已切换|图库已切换/i.test(raw))return actionText("Eagle 库已切换，未确认保存","Eagle library changed; save unconfirmed")+hint;
    if(/folder|归档|目录|文件夹/i.test(raw))return actionText("归档或文件夹处理失败","Folder routing failed")+hint;
    if(/HTTP\s*429|rate.?limit|限流|暂停提交/i.test(raw))return actionText("Eagle 请求暂缓","Eagle request paused")+hint;
    if(/network|connection|timeout|网络|连接|超时|HTTP\s*5\d\d/i.test(raw))return actionText("Eagle 连接或处理异常","Eagle connection or processing error")+hint;
    if(/原始素材|原始视频地址|original (?:media|video)|加载|等待/i.test(raw)){
      // Retain only the bounded count emitted by waitingTitle(), never any
      // private error detail or arbitrary substring from a server response.
      const pending=raw.match(/(?:^|[；;])\s*(\d{1,3})\s*(?:项\s*·\s*(?:请先加载视频|等待原始素材来源)|pending\s*·\s*(?:Waiting for original media source))/i);
      const lead=pending?actionText(pending[1]+" 项媒体尚未就绪",pending[1]+" media items not ready"):actionText("原始媒体尚未全部就绪","Original media not fully ready");
      return lead+actionText("；请重试，必要时打开媒体","; retry, or open media if needed")+hint;
    }
    if(/未确认|unconfirmed|not confirmed/i.test(raw))return actionText("保存尚未全部确认，请检查 Eagle","Save not fully confirmed; check Eagle")+hint;
    if(/部分已保存|partial/i.test(raw))return actionText("部分项目尚未保存","Some items not saved")+hint;
    return actionText("保存失败或未确认","Save failed or unconfirmed")+hint;
  }
  function nativeReportPrivateError(value){
    const text=String(value||"Save failed").replace(/[\r\n]+/g," ").slice(0,500);
    browser.runtime.sendMessage({kind:"native-media-error",text}).catch(()=>{});
  }
  let nativePreviewArticle=null,nativePreviewPostId=null,nativePreviewHydration=null;
  let nativeVisualGeneration=0,nativeDetachedPreview=null;
  function nativeDetachPreview(){
    const box=savePreviewEl;if(!box?.classList.contains("show"))return;
    nativeDetachedPreview={box,token:savePreviewSeq,after:savePreviewSeq+1,generation:nativeVisualGeneration};
    box.classList.add("eagle-sp-away");hideSavePreview(0);
  }
  function nativePulseDetachedPreview(token,state,label,started){
    const record=nativeDetachedPreview;
    if(!record||record.token!==token||record.after!==savePreviewSeq||record.generation!==nativeVisualGeneration||
       record.box!==savePreviewEl||!record.box.isConnected||!(state==="confirmed"||state==="duplicate"||state==="failed"&&started))return false;
    nativeDetachedPreview=null;
    const box=record.box;
    box.classList.remove("eagle-sp-away");nativePreviewStatus(box,label,state);box.classList.add("show");
    nativeLayoutPreview(box);nativePositionNotices();hideSavePreview(nativePreviewDelay(state,0));
    return true;
  }
  function nativeReplaceDerivedPreview(token,target){
    const detached=nativeDetachedPreview,box=token===savePreviewSeq?savePreviewEl:detached?.token===token&&detached.after===savePreviewSeq&&detached.generation===nativeVisualGeneration?detached.box:null;
    if(!box?.isConnected||!target?.previewThumb||!/^data:image\/png;base64,/.test(target.previewThumb)||target.previewThumb.length>1024*1024)return false;
    const row=box.querySelector(".eagle-sp-thumbs");if(!row)return false;
    nativeStopPreviewHydration();const thumb=el("div","eagle-sp-thumb single"),img=document.createElement("img");img.src=target.previewThumb;img.alt="";img.decoding="async";thumb.setAttribute("aria-hidden","true");thumb.append(img);
    if(target.previewWidth>0&&target.previewHeight>0)thumb.dataset.nativeRatio=String(target.previewWidth/target.previewHeight);
    row.replaceChildren(thumb);nativeRememberPreviewRatio(thumb,box);if(box.classList.contains("show")){nativeLayoutPreview(box);nativePositionNotices();}return true;
  }
  const nativeMediaAttempts=new Map();
  function nativePreviewVisible(article,id){
    if(!article?.isConnected)return false;
    if(id&&getStatusInfo(article)?.id!==id)return false;
    const r=article.getBoundingClientRect();
    return r.width>0&&r.height>0&&r.bottom>0&&r.top<innerHeight&&r.right>0&&r.left<innerWidth;
  }
  function nativeBeginMediaAttempt(article){
    const id=article&&getStatusInfo(article)?.id;
    if(!id)return null;
    const attempt={id,epoch:library.epoch,detail:""};
    nativeMediaAttempts.delete(id);nativeMediaAttempts.set(id,attempt);
    if(nativeMediaAttempts.size>64)nativeMediaAttempts.delete(nativeMediaAttempts.keys().next().value);
    return attempt;
  }
  function nativeMediaAttemptStatus(attempt,state,text){
    if(!attempt||attempt.epoch!==library.epoch||nativeMediaAttempts.get(attempt.id)!==attempt)return;
    if(state==="failed")attempt.detail=nativeSafeMediaFailure(text);
    else if(state==="confirmed"||state==="duplicate")attempt.detail="";
  }
  function nativeLastMediaError(article){
    const attempt=article&&nativeMediaAttempts.get(getStatusInfo(article)?.id);
    return attempt?.epoch===library.epoch&&attempt.detail?actionText("上次保存：","Last save: ")+attempt.detail:"";
  }
  function nativePreviewDelay(state,delay){
    if(state==="failed")return 2500;
    if(state==="confirmed")return matchMedia("(prefers-reduced-motion: reduce)").matches?600:1200;
    return delay;
  }
  function nativeStopPreviewHydration(){
    nativePreviewHydration?.();nativePreviewHydration=null;
  }
  function nativeResetPreviewAnchor(){
    nativeStopPreviewHydration();nativePreviewArticle=null;nativePreviewPostId=null;
  }
  function nativeHydratePreview(article,box,slots,token,id){
    if(!article||!slots.length)return;
    let frame=0,timer=0,stopped=false;
    const valid=()=>!stopped&&token===savePreviewSeq&&box.isConnected&&box.classList.contains("show")&&
      box.dataset.previewState==="pending"&&article.isConnected&&(!id||getStatusInfo(article)?.id===id)&&
      (!savePreviewOwnerValid||savePreviewOwnerValid());
    function stop(){
      if(stopped)return;stopped=true;observer.disconnect();cancelAnimationFrame(frame);clearTimeout(timer);
      article.removeEventListener("load",schedule,true);article.removeEventListener("loadeddata",schedule,true);
    }
    function fill(){
      frame=0;
      if(!valid()){stop();return;}
      let changed=false;
      for(let i=slots.length-1;i>=0;i--){
        const {thumb,target}=slots[i],model=previewModelForTarget(article,target);
        if(!thumb.isConnected)continue;
        if(nativeAppendInlinePreview(thumb,model,article)){
          delete thumb.dataset.placeholder;nativeRememberPreviewRatio(thumb,box);slots.splice(i,1);changed=true;
        }
      }
      if(changed){nativeLayoutPreview(box);nativePositionNotices();}
      if(!slots.length)stop();
    }
    function schedule(ev){
      if(ev&&!ev.target?.matches?.("img,video"))return;
      if(!frame&&!stopped)frame=requestAnimationFrame(fill);
    }
    const observer=new MutationObserver(records=>{
      // Observe only this post, and only potential media replacements. No
      // page-wide scans, no thumbnail requests, no autoplay.
      if(records.some(r=>r.type==="attributes"?r.target.matches?.("img,video"):
        [...r.addedNodes].some(n=>n.nodeType===1&&(n.matches?.("img,video")||n.querySelector?.("img,video")))))schedule();
    });
    observer.observe(article,{subtree:true,childList:true,attributes:true,attributeFilter:["src","srcset","poster"]});
    article.addEventListener("load",schedule,true);article.addEventListener("loadeddata",schedule,true);
    timer=setTimeout(stop,20000);nativePreviewHydration=stop;
    schedule();
  }
  // Layout only the already cached, decoded media. Keep each container at
  // that visual's intrinsic ratio; never stretch a portrait into a square.
  function nativeLayoutPreview(box) {
    const row=box?.querySelector(".eagle-sp-thumbs");
    if(!row)return;
    const thumbs=[...row.querySelectorAll(".eagle-sp-thumb")];
    if(!thumbs.length){box.style.width="36px";return;}
    const badge=row.querySelector(".eagle-sp-more");
    const gap=parseFloat(getComputedStyle(row).columnGap)||0;
    const boxCSS=getComputedStyle(box);
    const horizontalPadding=(parseFloat(boxCSS.paddingLeft)||0)+(parseFloat(boxCSS.paddingRight)||0);
    const maxRow=Math.min(284,Math.max(12,innerWidth-16-horizontalPadding));
    const badgeW=badge?.getBoundingClientRect().width||0;
    const maxHeight=box.dataset.nativeVisual==="generic"?32:Math.max(24,Math.min(thumbs.length===1?88:76,innerHeight*.18));
    const ratios=thumbs.map(t=>Number(t.dataset.nativeRatio)||1);
    let overlap=badgeW/2,stack=[],stackWidth=0,widths=[];
    // Echo the old slightly stacked 3.7.4 layout without burying a narrow
    // tile: cap each overlap at 7px and 18% of either adjacent tile. The
    // count pill still has half its width outside the final picture.
    for(let i=0;i<6;i++){
      const available=Math.max(1,maxRow-(badgeW-overlap)+stackWidth);
      const maxWidth=thumbs.length===1?available:Math.max(available/thumbs.length,available*.67);
      const desired=ratios.map(r=>Math.min(maxWidth,r*maxHeight));
      const scale=Math.min(1,available/desired.reduce((a,b)=>a+b,0));
      widths=desired.map(w=>w*scale);
      const allowed=Math.min(badgeW/2,widths[widths.length-1]/2);
      const nextStack=widths.slice(1).map((w,j)=>Math.min(7,w*.18,widths[j]*.18));
      const nextSum=nextStack.reduce((a,b)=>a+b,0);
      const done=Math.abs(overlap-allowed)<.01&&Math.abs(stackWidth-nextSum)<.01;
      overlap=allowed;stack=nextStack;stackWidth=nextSum;
      if(done)break;
    }
    // Use the actual stacked footprint for card width. An attribution or
    // status line must not widen a narrow one-photo or extreme-ratio card.
    const rowWidth=widths.reduce((a,b)=>a+b,0)-stackWidth+badgeW-overlap;
    box.style.width=Math.ceil(Math.max(24,rowWidth+horizontalPadding))+"px";
    if(badge)badge.style.marginInlineStart=(-(overlap+gap)).toFixed(3)+"px";
    thumbs.forEach((thumb,i)=>{
      const w=widths[i],h=w/ratios[i];
      thumb.style.width=w.toFixed(3)+"px";thumb.style.height=h.toFixed(3)+"px";
      thumb.style.marginInlineStart=i?(-(stack[i-1]+gap)).toFixed(3)+"px":"0px";
    });
  }
  function nativeRememberPreviewRatio(thumb,box){
    const media=thumb.querySelector("canvas,img");
    function measure(){
      const w=media?.tagName==="CANVAS"?media.width:media?.naturalWidth;
      const h=media?.tagName==="CANVAS"?media.height:media?.naturalHeight;
      if(w>0&&h>0){thumb.dataset.nativeRatio=String(w/h);return true;}
      return false;
    }
    if(!measure()&&media?.tagName==="IMG")media.addEventListener("load",()=>{
      // Never resize a completed status as its check animates. Any image was
      // already an in-memory data URI; no extra thumbnail request is made.
      if(thumb.isConnected&&box.dataset.previewState==="pending"&&measure())nativeLayoutPreview(box);
    },{once:true});
  }
  const NATIVE_PREVIEW_CUE='<svg class="eagle-sp-spin" viewBox="0 0 16 16" focusable="false"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-dasharray="22 16"/></svg>'+
    '<svg class="eagle-sp-check" viewBox="0 0 16 16" focusable="false"><path d="m3.5 8.3 3 3 6-6.3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>'+
    '<svg class="eagle-sp-cross" viewBox="0 0 16 16" focusable="false"><path d="m4.4 4.4 7.2 7.2m0-7.2-7.2 7.2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'+
    '<svg class="eagle-sp-duplicate" viewBox="0 0 16 16" focusable="false"><rect x="5" y="2.5" width="8" height="8" rx="1.4" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M10.5 11v1a1.5 1.5 0 0 1-1.5 1.5h-5A1.5 1.5 0 0 1 2.5 12V7A1.5 1.5 0 0 1 4 5.5h1" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>';
  function nativePreviewFooter(box,label){
    const footer=el("div","eagle-sp-footer");
    const loader=el("div","eagle-sp-label eagle-sp-status");loader.setAttribute("aria-hidden","true");
    const cue=nativeIconElement("span","eagle-sp-cue",NATIVE_PREVIEW_CUE);cue.setAttribute("aria-hidden","true");
    footer.append(loader,cue);box.append(footer);
    const announcement=el("span","eagle-sp-announcement");
    announcement.textContent=label||actionText("正在保存","Saving");
    box.append(announcement);cue.title=announcement.textContent;
  }
  function nativePreviewStatus(box,label,state){
    const announcement=box.querySelector(".eagle-sp-announcement"),cue=box.querySelector(".eagle-sp-cue");
    const message=state==="failed"&&!box.classList.contains("eagle-native-toast")?nativeSafeMediaFailure(label):label||actionText("正在保存","Saving");
    if(announcement&&announcement.textContent!==message)announcement.textContent=message;
    if(cue){
      cue.title=message;
      if(!box.classList.contains("eagle-native-toast")){
        if(state==="failed"){cue.removeAttribute("aria-hidden");cue.setAttribute("role","img");cue.setAttribute("aria-label",message);cue.tabIndex=0;}
        else{cue.setAttribute("aria-hidden","true");cue.removeAttribute("role");cue.removeAttribute("aria-label");cue.removeAttribute("tabindex");}
      }
    }
    box.dataset.previewState=["pending","confirmed","failed","duplicate","hint"].includes(state)?state:"pending";
  }
  function showSavePreview(anchor, article, targets, label, ownerValid) {
    clearTimeout(savePreviewTimer);nativeResetPreviewAnchor();nativeDetachedPreview=null;nativeVisualGeneration++;
    savePreviewSeq++;
    if(!customNotice())return;
    const box=ensureSavePreview();
    box.replaceChildren();box.style.removeProperty("width");box.classList.remove("eagle-sp-away");
    box.dataset.previewState="pending";
    savePreviewOwner=anchor&&anchor.nodeType===1?anchor:null;
    savePreviewOwnerValid=ownerValid||null;
    nativePreviewArticle=article||anchor?.closest?.("article")||null;
    nativePreviewPostId=nativePreviewArticle&&getStatusInfo(nativePreviewArticle)?.id;
    // Only three previews can be shown. Resolve cached DOM nodes for those
    // three, not every member of a large album; the complete submission and
    // count still use the untouched target array.
    const count=targets.length,models=previewModels(article,targets.slice(0,3)),thumbs=el("div","eagle-sp-thumbs"),slots=[];
    for(const model of models){
      const thumb=el("div","eagle-sp-thumb"+(count===1?" single":""));
      if(!nativeAppendInlinePreview(thumb,model,article)){
        thumb.dataset.placeholder="true";
        const rect=model.el?.getBoundingClientRect?.();
        if(rect?.width>0&&rect?.height>0)thumb.dataset.nativeRatio=String(rect.width/rect.height);
        slots.push({thumb,target:model.target});
      }
      thumb.setAttribute("aria-hidden","true");
      nativeRememberPreviewRatio(thumb,box);
      thumbs.append(thumb);
    }
    // Existing +N suffix count and three-image ceiling: deliberately unchanged.
    if(count>3)thumbs.append(el("span","eagle-sp-more","+"+(count-3)));
    box.append(thumbs);
    const authors=uniq(targets.map(t=>t.sourceStatus?.handle).filter(Boolean));
    if(authors.length)box.append(el("div","eagle-sp-label eagle-sp-origin",escapeHtml(actionText("原始素材：","Original media: ")+authors.map(h=>"@"+h).join(" · "))));
    nativePreviewFooter(box,label);
    hideButtonTip();box.classList.add("show");placeSavePreview(savePreviewOwner);
    if(box.classList.contains("show"))nativeHydratePreview(article,box,slots,savePreviewSeq,nativePreviewPostId);
  }
  function updateSavePreview(label,state="pending") {
    if(!savePreviewEl?.isConnected)return;
    nativePreviewStatus(savePreviewEl,label,state);
    if(state!=="pending")nativeStopPreviewHydration();
    // State changes alter only the fixed footer's visual contents, not its
    // size, badge, or thumbnail elements. The hidden status announces details.
    placeSavePreview(savePreviewOwner);
  }
  function nativeMediaTerminal(preview,entries,total,media,failure,expectedEpoch){
    if(library.epoch!==expectedEpoch){preview.status("Eagle 库已切换；原请求未确认",4500,"failed");return;}
    const verified=entries.filter(r=>r.item?.id&&!r.error);
    const existing=verified.filter(r=>r.existing).length,newCount=verified.length-existing;
    if(failure||media.pending>0||verified.length!==total||!total){
      const detail=[verified.length?("部分已保存或已存在 "+verified.length+" 项"):"",failure,
        media.pending>0?waitingTitle(media):"",!failure&&verified.length!==total?"Eagle 尚未确认全部项目，请到 Eagle 查看":""].filter(Boolean).join("；");
      preview.status(detail||"Eagle 尚未确认，请到 Eagle 查看",4500,"failed");return;
    }
    if(existing){
      preview.status(newCount?existing+" 项已存在 · 其余已保存到 Eagle":"已存在于 Eagle（未重复下载）",1800,"duplicate");return;
    }
    // All intended media verified with a new receipt, including late claims.
    if(newCount===total)preview.status("已保存到 Eagle",1800,"confirmed");
  }
