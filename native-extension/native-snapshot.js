/* Inserted inside shared collector's private closure, never page scope. */
  let nativeSelection = null;
  function nativeTopArticle(node) {
    let article=mainArticleFromNode(node);
    if(!article)return null;
    // A right click on a quoted nested article selects the actual outer card.
    for(let parent=article.parentElement;parent;parent=parent.parentElement){
      const root=mainArticleFromNode(parent);
      if(!root||root===article)continue;
      if(root.contains(article))article=root;
    }
    return article;
  }
  function nativeTranslationOnly(css){
    if(css.scale&&css.scale!=="none"&&!/^1(?: 1){0,2}$/.test(css.scale))return false;
    if(css.rotate&&css.rotate!=="none"&&css.rotate!=="0deg")return false;
    if(!css.transform||css.transform==="none")return true;
    try{const m=new DOMMatrixReadOnly(css.transform);return m.is2D&&Math.abs(m.a-1)<.0001&&Math.abs(m.d-1)<.0001&&Math.abs(m.b)<.0001&&Math.abs(m.c)<.0001;}catch{return false;}
  }
  function nativeExternalOverlay(article,card){
    const nodes=document.querySelectorAll("body *");
    if(nodes.length>20000)throw Error("Page too complex to verify capture region");
    const nonTransparent=value=>value&&value!=="transparent"&&value!=="rgba(0, 0, 0, 0)"&&!/rgba\([^)]*,\s*0(?:\.0+)?\s*\)$/.test(value);
    const overlap=r=>r.width>0&&r.height>0&&r.right>card.left&&r.left<card.right&&r.bottom>card.top&&r.top<card.bottom;
    for(const node of nodes){
      if(article.contains(node)||node.contains(article))continue;
      const r=node.getBoundingClientRect();if(!overlap(r))continue;
      const css=getComputedStyle(node);
      if(css.display==="none"||css.visibility!=="visible"||Number(css.opacity)<=0)continue;
      // A sibling may paint over the card despite pointer-events:none or
      // missing semantic markers; do not rely only on sampled hit tests.
      const hasText=Array.from(node.childNodes).some(n=>n.nodeType===3&&n.textContent.trim());
      const border=["Top","Right","Bottom","Left"].some(side=>parseFloat(css["border"+side+"Width"])>0&&nonTransparent(css["border"+side+"Color"]));
      const pseudo=["::before","::after"].some(kind=>{const p=getComputedStyle(node,kind);return p.content&&p.content!=="none"&&p.content!=="normal";});
      const visual=hasText||border||pseudo||nonTransparent(css.backgroundColor)||(css.backgroundImage&&css.backgroundImage!=="none")||
        (css.boxShadow&&css.boxShadow!=="none")||(css.outlineStyle&&css.outlineStyle!=="none"&&parseFloat(css.outlineWidth)>0)||
        /^(?:IMG|VIDEO|CANVAS|IFRAME|SVG|INPUT|TEXTAREA|BUTTON|SELECT|OBJECT|EMBED)$/i.test(node.tagName)||
        (css.backdropFilter&&css.backdropFilter!=="none");
      if(visual||css.position==="fixed"||css.position==="sticky"||css.pointerEvents==="none"&&css.position==="absolute")
        throw Error("A separate rendered element overlaps the post");
    }
  }
  function nativeGeometry(article){
    if(!article?.isConnected||document.querySelector(".eagle-panel-mask"))throw Error(actionText("请关闭浮层后再截图","Close overlays before capture"));
    const card=article.getBoundingClientRect();
    if(!nativeTranslationOnly(getComputedStyle(article)))throw Error("Transformed post geometry cannot be verified");
    const capture=EaglePolicy.geometry({
      left:card.left,top:card.top,right:card.right,bottom:card.bottom,
      scrollX:window.scrollX,scrollY:window.scrollY,viewportWidth:document.documentElement.clientWidth,viewportHeight:document.documentElement.clientHeight,
      scale:devicePixelRatio,visualScale:visualViewport?.scale??1,visualX:visualViewport?.offsetLeft??0,visualY:visualViewport?.offsetTop??0
    });
    // A clipped scroll container or overlapping top-layer UI could include
    // pixels from another card. Do not scroll, re-render, or hide the page.
    const clipped=snapshotClipBounds(article,article,true);
    if(!clipped||clipped.left>card.left+.1||clipped.right<card.right-.1||clipped.top>card.top+.1||clipped.bottom<card.bottom-.1)throw Error("Post is clipped");
    for(let p=article.parentElement;p;p=p.parentElement){
      const css=getComputedStyle(p),r=p.getBoundingClientRect();
      if(!nativeTranslationOnly(css)||css.display==="none"||css.visibility!=="visible"||Number(css.opacity)<=0||css.clipPath&&css.clipPath!=="none"||css.filter&&css.filter!=="none"||css.maskImage&&css.maskImage!=="none")
        throw Error("Post visibility cannot be verified");
      if(/hidden|clip|scroll|auto/.test(css.overflowX)&&(card.left<r.left-.1||card.right>r.right+.1)||
        /hidden|clip|scroll|auto/.test(css.overflowY)&&(card.top<r.top-.1||card.bottom>r.bottom+.1))throw Error("Post is clipped");
    }
    const {rect}=capture;
    // Check the inward pixel rectangle, not a bordering neighbor.
    for(const fx of [0.01,.25,.5,.75,.99])for(const fy of [0.01,.25,.5,.75,.99]){
      const hit=document.elementFromPoint(rect.x-scrollX+rect.width*fx,rect.y-scrollY+rect.height*fy);
      if(!hit||!article.contains(hit))throw Error("Another element overlaps this post");
    }
    for(const e of document.querySelectorAll('[role="dialog"],dialog[open],[aria-modal="true"],[role="tooltip"],.eagle-save-preview.show,.eagle-quote-save-fab.show,.eagle-collage-fab.show')){
      if(article.contains(e)||e.contains(article))continue;
      const r=e.getBoundingClientRect(),css=getComputedStyle(e);
      if(r.width&&r.height&&css.visibility==="visible"&&css.display!=="none"&&Number(css.opacity)>0&&r.right>card.left&&r.left<card.right&&r.bottom>card.top&&r.top<card.bottom)
        throw Error("Another overlay intersects the post");
    }
    nativeExternalOverlay(article,card);
    return capture;
  }
  function nativeMatch(selection,capture){
    if(!selection||Date.now()>selection.expires||!selection.article.isConnected||location.href!==selection.page||
       getStatusInfo(selection.article)?.url!==selection.status.url)return false;
    try{return JSON.stringify(nativeGeometry(selection.article))===JSON.stringify(capture)&&JSON.stringify(selection.capture)===JSON.stringify(capture);}catch{return false;}
  }
  function measureNative(selection){
    nativeSelection=null;
    let node;
    if(Number.isInteger(selection?.targetElementId))node=browser.menus.getTargetElement(selection.targetElementId);
    const article=nativeTopArticle(node),status=article&&getStatusInfo(article);
    if(!status?.id||!EaglePolicy.source(status.url)||isNestedPostRoot(postRoot(article))||snapshotPending.has(status.id)||snapshotJobs.has(status.id))
      throw Error(actionText("请选择一条完整可见的原帖","Right-click one fully visible post"));
    const capture=nativeGeometry(article),token=crypto.randomUUID(),capturedAt=new Date().toISOString();
    const profile=authorProfileFor(article,status),published=publishedDateFor(article,status),clickEpoch=library.epoch;
    nativeSelection={token,article,status:{...status},capture,page:location.href,expires:Date.now()+9000,capturedAt,profile:{...profile},published:{...published},clickEpoch,
      options:{authorFolderEnabled:!!getCfg("authorFolderEnabled"),authorGroupEnabled:!!getCfg("authorGroupEnabled"),authorQuarterEnabled:!!getCfg("authorQuarterEnabled"),
        authorRootId:String(getCfg("authorRootId")||""),authorTagEnabled:!!getCfg("authorTag"),notification:officialNotice(),autoOpen:!!getCfg("autoOpen"),askCategory:!!getCfg("askCategory")}};
    return {token,capture};
  }
  async function acceptNative(message){
    const selection=nativeSelection;nativeSelection=null;
    if(!selection||message.token!==selection.token||!nativeMatch(selection,message.capture))throw Error("Selected post changed");
    EaglePolicy.checkImage(message.data,message.capture);
    const {article,status,profile,published,capturedAt,clickEpoch,options}=selection,key=status.id;
    if(snapshotJobs.has(key)||snapshotPending.has(key))throw Error("Snapshot already active");
    const data={status,profile,capturedAt},target={type:"image",url:message.data,sourceStatus:status};
    // Contents in the actual screenshot never travel through a page DOM element
    // (including preview strip), public window object, storage, or postMessage.
    const safeTarget={type:"image",url:"",sourceStatus:status};
    const name=snapshotFileName((profile.handle?"@"+profile.handle:"X")+" "+key,capturedAt);
    const extra={...options,mediaSource:status,authorProfile:profile,publishedAt:published.value,libraryEpoch:clickEpoch,
      annotation:["原帖快照 / Native post screenshot","Captured: "+capturedAt,"Source: "+status.url,"Published: "+(published.value||"Unknown")].join("\n")};
    const valid=()=>sameCollagePost(article,key);
    snapshotJobs.add(key);
    try{
      await ensureCurrentLibrary();
      if(library.epoch!==clickEpoch)throw Error("Eagle library changed; snapshot not submitted");
      if(options.askCategory){
        // Display a safe generic strip entry, not the PNG. User can choose
        // folder/tags/name without leaking screenshot data into X's DOM.
        openCategoryPanel([safeTarget],null,async choice=>{
          const preview=beginSavePreview(valid()?article:null,null,[],"",valid);
          await submitVisibleSnapshot(article,data,target,snapshotFileName(choice.name||name,capturedAt),{...extra,...choice},preview);
        },name,extra);
        return {ok:true,state:"category-pending"};
      }else{
        const preview=beginSavePreview(valid()?article:null,null,[],"",valid);
        if(!await submitVisibleSnapshot(article,data,target,name,extra,preview))throw Error("Eagle did not accept the snapshot.");
      }
      return {ok:true,state:"submitted"};
    }finally{snapshotJobs.delete(key);}
  }
  // The settings button only explains the native browser menu, never invokes
  // the capture API from an in-page gesture. No simulated alternative.
  function explainNativeSnapshot(){
    collageTerminal(null,actionText("在完整可见的帖子内右键，选择「保存原帖截图到 Eagle」","Right-click a fully visible post and choose Save native post snapshot"),true);
  }
  browser.runtime.onMessage.addListener((message,sender)=>{
    if(sender.id!==browser.runtime.id||sender.tab)return undefined;
    try{
      if(message.kind==="native-settings"){openSettingsPanel(collectPostArticles()[0]||null);return Promise.resolve(true);}
      if(message.kind==="native-error"){nativeSelection=null;collageTerminal(null,String(message.text||"截图失败"),true);return Promise.resolve(true);}
      if(message.kind==="native-measure"){if(location.href!==message.expectedPage||!EaglePolicy.permittedPage(location.href))throw Error("Page changed");return Promise.resolve(measureNative(message.selection));}
      if(message.kind==="native-verify")return Promise.resolve(nativeSelection?.token===message.token&&nativeMatch(nativeSelection,message.capture));
      if(message.kind==="native-submit")return acceptNative(message).catch(error=>({ok:false,error:String(error?.message||error)}));
    }catch(error){return Promise.resolve({error:String(error?.message||error)});}
    return undefined;
  });
