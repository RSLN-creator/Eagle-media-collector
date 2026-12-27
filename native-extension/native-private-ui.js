  // Render only inside a bound extension-origin modal or private fallback
  // tab. Keep Eagle folders/tags/template/note values out of the X DOM. The
  // originating collector retains media and submits after trusted confirmation.
  function nativeAddCapturePermissionSwitch(card){
    if(!nativePrivatePage())return;
    const row=el("div","eagle-row"),text=el("div","txt"),title=el("div","ttl",actionText("允许单击截图","Allow one-click capture")),status=el("div","desc"),input=el("button","eagle-switch eagle-native-permission-control");
    input.type="button";input.setAttribute("role","switch");input.dataset.eagleCapturePermission="";input.setAttribute("aria-label",title.textContent);status.setAttribute("role","status");text.append(title,status);input.append(el("span","slider"));row.append(text,input);card.append(row);
    if(browser.permissions?.contains&&browser.permissions?.request)bindNativeCaptureToggle(input,status,browser.permissions);
    else if(nativeFramedPage())bindNativeCaptureOptionsLink(input,status,browser.runtime);
    else {input.disabled=true;status.textContent="请在浏览器的扩展原生选项中操作。";}
  }
  function nativeFramedPage(){return typeof EagleFrame!=="undefined"&&EagleFrame.active()&&location.href===browser.runtime.getURL("frame.html");}
  function nativeSettingsPopup(){return typeof EagleSettingsPanel!=="undefined"&&EagleSettingsPanel.active()&&location.href.split("#")[0]===browser.runtime.getURL("settings-popup.html");}
  function nativeSettingsAutosave(){return nativeSettingsPopup()||location.href===browser.runtime.getURL("private.html")+"#settings"&&window===top;}
  function nativePrivatePage(){return nativeSettingsPopup()||nativeFramedPage()||location.href.split("#")[0]===browser.runtime.getURL("private.html");}
  let nativeFrameSource=null;const nativeFrameFallback=new Map();
  function nativeOpenEmbeddedPrivate(mode,category=null){
    if(nativeFrameSource||!EaglePolicy.directCapturePage(location.href))return Promise.resolve({unavailable:true});
    return new Promise(resolve=>{
      let port,host,shadow,style,dialog,frame,observer,interval,timer,loaded=false,ended=false,authenticated=false;const page=location.href;
      const frameURL=browser.runtime.getURL("frame.html"),u=new URL(frameURL),origin=u.protocol+"//"+u.host;
      const source={};nativeFrameSource=source;
      const end=(result={})=>{if(ended)return;ended=true;clearTimeout(timer);clearInterval(interval);observer?.disconnect();
        try{dialog?.close();host?.remove();}catch{}try{port?.disconnect();}catch{}if(nativeFrameSource===source)nativeFrameSource=null;resolve(result);};
      const safe=()=>{
        if(!host?.isConnected||host.parentElement!==document.body||host.childNodes.length!==0||!shadow||shadow.childNodes.length!==2||shadow.firstChild!==style||shadow.lastChild!==dialog||dialog.childNodes.length!==1||dialog.firstChild!==frame||!dialog.open||!dialog.matches(":modal")||!frame?.isConnected||frame.src!==frameURL||location.href!==page||document.visibilityState!=="visible")return false;
        const r=dialog.getBoundingClientRect(),b=frame.getBoundingClientRect(),w=document.documentElement.clientWidth,h=document.documentElement.clientHeight;
        const visible=node=>{const c=getComputedStyle(node);return c.visibility==="visible"&&Number(c.opacity)===1&&c.display!=="none"&&c.pointerEvents!=="none"&&c.transform==="none"&&c.filter==="none"&&(!c.backdropFilter||c.backdropFilter==="none")&&(!c.clipPath||c.clipPath==="none")&&(!c.maskImage||c.maskImage==="none")&&(!c.clip||c.clip==="auto")&&(!c.mixBlendMode||c.mixBlendMode==="normal")&&(!c.scale||c.scale==="none")&&(!c.rotate||c.rotate==="none")&&(!c.translate||c.translate==="none")&&c.contentVisibility!=="hidden";};
        const pseudoEmpty=node=>["::before","::after"].every(kind=>{const c=getComputedStyle(node,kind);return c.content==="none"||c.content==="normal"||c.display==="none";});
        if(![host,dialog,frame,document.body,document.documentElement].every(visible)||!pseudoEmpty(host)||!pseudoEmpty(dialog)||r.left>1||r.top>1||r.right<w-1||r.bottom<h-1||Math.abs(r.left-b.left)>1||Math.abs(r.top-b.top)>1||Math.abs(r.right-b.right)>1||Math.abs(r.bottom-b.bottom)>1)return false;
        // Detect visible ordinary/top-layer conflict. This is a useful
        // defense-in-depth check, NOT an absolute clickjacking proof; every
        // sensitive operation is confirmed separately in browser chrome.
        try{if(document.querySelector("dialog:modal,[popover]:popover-open,:fullscreen")||document.documentElement.matches(":active-view-transition"))return false;}catch{}
        return [.05,.5,.95].every(x=>[.05,.5,.95].every(y=>document.elementFromPoint(w*x,h*y)===host));
      };
      const mount=nonce=>{
        if(ended||dialog||location.href!==page)return end({unavailable:true});
        closeEaglePanels();nativeClearOwnOverlays();host=document.createElement("div");host.className="eagle-private-host";
        const harden=(node,rules)=>{for(const [key,value] of Object.entries(rules))node.style.setProperty(key.replace(/[A-Z]/g,v=>"-"+v.toLowerCase()),value,"important");};
        harden(host,{position:"fixed",left:"0",top:"0",width:"0",height:"0",margin:"0",padding:"0",border:"0",background:"transparent",opacity:"1",visibility:"visible",transform:"none",filter:"none",clipPath:"none",maskImage:"none",pointerEvents:"auto",transition:"none",animation:"none"});
        shadow=host.attachShadow({mode:"closed"});style=document.createElement("style");style.textContent="dialog::backdrop{background:transparent;overflow:hidden;overscroll-behavior:contain} :host::before,:host::after,dialog::before,dialog::after{content:none!important;display:none!important}";
        dialog=document.createElement("dialog");dialog.setAttribute("aria-label",mode==="settings"?"收藏设置":"保存前选择目录");
        harden(dialog,{position:"fixed",inset:"0",margin:"0",padding:"0",border:"0",width:"100vw",height:"100dvh",maxWidth:"none",maxHeight:"none",background:"transparent",overflow:"hidden",overscrollBehavior:"contain",boxSizing:"border-box",opacity:"1",visibility:"visible",transform:"none",filter:"none",pointerEvents:"auto",transition:"none",animation:"none"});
        frame=document.createElement("iframe");frame.title=mode==="settings"?"Eagle 收藏设置":"Eagle 保存选择";harden(frame,{display:"block",width:"100%",height:"100%",border:"0",background:"transparent",overscrollBehavior:"contain",opacity:"1",visibility:"visible",transform:"none",filter:"none",pointerEvents:"auto"});frame.src=frameURL;
        frame.addEventListener("load",()=>{if(loaded||!safe())return end({unavailable:!authenticated});loaded=true;try{frame.contentWindow.postMessage({kind:"eagle-private-frame-bootstrap",nonce},origin);}catch{end({unavailable:true});}});
        dialog.append(frame);shadow.append(style,dialog);dialog.addEventListener("close",()=>end());dialog.addEventListener("cancel",()=>end());
        document.body.append(host);try{dialog.showModal();}catch{return end({unavailable:true});}
        // Guard the host itself; the private child DOM is cross-origin. A
        // browser-native modal provides top-layer/inert/focus semantics.
        observer=new MutationObserver(records=>{if(records.some(r=>r.target===host)||!safe())end({unavailable:!authenticated});});observer.observe(document.body,{childList:true});observer.observe(host,{attributes:true,childList:true,subtree:true});
        interval=setInterval(()=>{if(!safe())end({unavailable:!authenticated});},250);
        timer=setTimeout(()=>{if(!authenticated)end({unavailable:true});},3500);
      };
      try{port=browser.runtime.connect({name:"eagle-private-source-v1"});
        port.onDisconnect.addListener(()=>end({unavailable:!authenticated}));
        port.onMessage.addListener(msg=>{
          if(msg?.kind==="mount")return mount(msg.nonce);
          if(msg?.kind==="check"){
            const ok=safe();let frameId,documentId;
            if(ok&&typeof EaglePlatform==="undefined"){try{frameId=browser.runtime.getFrameId(frame);documentId=browser.runtime.getDocumentId(frame);}catch{}}
            try{port.postMessage({kind:"checked",request:msg.request,ok,frameId,documentId});}catch{end();}return;
          }
          if(msg?.kind==="ready"){authenticated=true;clearTimeout(timer);try{frame.focus();}catch{}return;}
          if(msg?.kind==="closed")return end({choice:msg.choice||null,accepted:msg.accepted===true,unavailable:!authenticated&&msg.unavailable===true});
        });
        port.postMessage({kind:"open",mode,category,page});
      }catch{end({unavailable:true});}
    });
  }
  async function nativePrivateDialog(mode,payload=null){
    const fallback=()=>browser.runtime.sendMessage(mode==="settings"?{kind:"native-private-settings"}:{kind:"native-private-category",payload});
    if(!EaglePolicy.directCapturePage(location.href))return fallback();
    if(Date.now()<(nativeFrameFallback.get(mode)||0)){nativeFrameFallback.delete(mode);return fallback();}
    const result=await nativeOpenEmbeddedPrivate(mode,payload);
    if(result.unavailable){
      nativeFrameFallback.set(mode,Date.now()+15000);
      const message=mode==="settings"?actionText("小窗被页面阻止；再次点击可打开安全设置页。","The page blocked the panel. Click again for private settings."):actionText("目录小窗被页面阻止；再次保存打开安全选择页。","The page blocked the folder panel. Click Save again for private selection.");
      nativeToast(message,{failed:true});if(nativeToastEl?.isConnected)nativeShowDiagnostic(nativeToastEl);return null;
    }
    return result.choice;
  }
  function nativeOpenPrivateSettings(){
    if(nativePrivatePage()){nativePrivateSettingsPanel(null);return;}
    browser.runtime.sendMessage({kind:"native-settings-panel",page:location.href}).then(result=>{if(!result?.opened){const gear=document.querySelector(".eagle-gear:hover")||document.activeElement;if(gear?.classList?.contains("eagle-gear"))flashButtonTip(gear,actionText("点击浏览器工具栏 Eagle 图标打开收藏设置","Open collector settings from the browser toolbar"),2500);}}).catch(()=>{});
  }
  function nativeOpenPrivateCategory(targets,article,onConfirm,previewName,snapshot){
    const postId=article&&getStatusInfo(article)?.id;
    if(article&&!postId)return;
    const author=targets.length===1?(snapshot?.authorProfile||authorProfileFor(article,targets[0].sourceStatus||getStatusInfo(article))):null;
    const annotation=snapshot?.annotation??(article?[annotationTextOf(article,"",targets.length===1?targets[0].sourceStatus:null),
      derivedSourcesNote(targets.length===1?targets[0].derivedSources:null)].filter(Boolean).join("\n\n"):"");
    // No source media bytes/URLs, native paths, or library records cross
    // through this request. The private dialog needs only displayed fields.
    const payload={count:targets.length,previewName:previewName||"",annotation,
      author:author?{display:String(author.display||""),handle:String(author.handle||"")}:null,
      mixedSources:targets.length>1&&targets.some(t=>t.sourceStatus),
      authorFolderEnabled:!!(snapshot?.authorFolderEnabled??getCfg("authorFolderEnabled"))};
    nativePrivateDialog("category",payload).then(choice=>{
      if(!choice)return;
      if(article&&(!article.isConnected||getStatusInfo(article)?.id!==postId)){
        nativeReportPrivateError("Original post changed before private category confirmation; media not submitted");return;
      }
      return onConfirm(choice);
    }).catch(error=>nativeReportPrivateError(String(error?.message||error)));
  }
  let nativePrivateCategoryToken=null,nativePrivateCategoryConfirmed=false;
  function nativeClosePrivateCategory(){
    if(nativePrivateCategoryConfirmed)return;
    if(nativeFramedPage()){EagleFrame.cancel();return;}
    if(!nativePrivateCategoryToken)return;
    browser.runtime.sendMessage({kind:"native-private-cancel",token:nativePrivateCategoryToken}).catch(()=>{});
  }
  async function nativeBootPrivatePage(){
    injectCSS();
    const status=document.querySelector("#native-private-status");
    try{
      if(nativeSettingsPopup()){nativePrivateSettingsPanel(null);return;}
      if(nativeFramedPage()){
        if(EagleFrame.mode()==="settings"){nativePrivateSettingsPanel(null);return;}
        const request=EagleFrame.category();if(!request)throw Error("No active private selection");
        const placeholders=Array.from({length:request.count},()=>({type:"image",url:"",sourceStatus:request.mixedSources?{}:null}));
        nativePrivateCategoryPanel(placeholders,null,async (choice,review)=>{await EagleFrame.complete(choice,EagleAdapter.frameChanges(),review);},request.previewName,{annotation:request.annotation,authorProfile:request.author,authorFolderEnabled:request.authorFolderEnabled});return;
      }
      if(location.hash==="#settings"){nativePrivateSettingsPanel(null);return;}
      const match=location.hash.match(/^#category-([a-f0-9-]{36})$/i);
      if(!match)throw Error("No active private save selection");
      nativePrivateCategoryToken=match[1];
      const request=await browser.runtime.sendMessage({kind:"native-private-get",token:nativePrivateCategoryToken});
      if(!request)throw Error("This selection has expired. Return to X and select the post again.");
      const placeholders=Array.from({length:request.count},()=>({type:"image",url:"",sourceStatus:request.mixedSources?{}:null}));
      nativePrivateCategoryPanel(placeholders,null,async choice=>{
        const accepted=await browser.runtime.sendMessage({kind:"native-private-confirm",token:nativePrivateCategoryToken,choice,changes:EagleAdapter.frameChanges()});
        if(!accepted&&status)status.textContent="Selection expired; nothing was newly submitted.";
      },request.previewName,{annotation:request.annotation,authorProfile:request.author,authorFolderEnabled:request.authorFolderEnabled});
    }catch(error){if(status)status.textContent=String(error?.message||error);}
  }

  async function nativeFinishSettings(commit){
    if(nativeSettingsAutosave()&&!await EagleAdapter.flushPanel())return false;
    if(nativeSettingsPopup()){EagleSettingsPanel.close();return true;}
    if(nativeFramedPage()){
      if(!commit){EagleFrame.cancel();return true;}
      return EagleFrame.complete(null,EagleAdapter.frameChanges(),{folderLabel:String(document.querySelector("[data-eagle-setting=authorRootId]")?.selectedOptions?.[0]?.textContent||"").trim().slice(0,512)});
    }
    return (await browser.runtime.sendMessage({kind:"native-private-close",commit,changes:commit?EagleAdapter.frameChanges():{}}).catch(()=>false))===true;
  }
