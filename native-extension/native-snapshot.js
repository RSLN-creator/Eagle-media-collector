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
  function nativeGeometry(article){
    if(!article?.isConnected||document.querySelector(".eagle-panel-mask"))throw Error(actionText("请关闭浮层后再截图","Close overlays before capture"));
    const card=article.getBoundingClientRect();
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
      if(css.display==="none"||css.visibility!=="visible"||Number(css.opacity)<=0||css.clipPath&&css.clipPath!=="none"||css.filter&&css.filter!=="none"||css.maskImage&&css.maskImage!=="none")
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
      }else{
        const preview=beginSavePreview(valid()?article:null,null,[],"",valid);
        await submitVisibleSnapshot(article,data,target,name,extra,preview);
      }
      return {ok:true};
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
