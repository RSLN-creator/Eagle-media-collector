  // Floating actions belong to a concrete currently hit-tested card, never
  // to an old CSS :hover or a scroll-generated pointerover on a recycled cell.
  let nativeFloatingIntent=null,nativeFloatingTimer=0,nativeFloatingPoint=null;
  function bindCollageTrigger(article) {
    if(article)collageBoundArticles.add(article);
  }
  function nativePointInside(point,rect) {
    return !!rect&&rect.width>0&&rect.height>0&&rect.bottom>0&&rect.right>0&&rect.top<innerHeight&&rect.left<innerWidth&&
      (!point||(point.x>=Math.max(0,rect.left)&&point.x<Math.min(innerWidth,rect.right)&&point.y>=Math.max(0,rect.top)&&point.y<Math.min(innerHeight,rect.bottom)));
  }
  function nativeFloatingDismiss(){
    clearTimeout(nativeFloatingTimer);nativeFloatingTimer=0;nativeFloatingIntent=null;
    hideQuoteFab();hideCollageFab();
  }
  function nativeFloatingNode(point){
    if(!point)return document.activeElement;
    // Test the actual paint/hit stack below our body-mounted overlay. A
    // floating marker may never supply its own proof that the card is hovered.
    return document.elementsFromPoint(point.x,point.y).find(n=>!quoteFab?.contains(n)&&!collageFab?.contains(n))||null;
  }
  function nativeFloatingRecord(node,point){
    if(!node||node.nodeType!==1||!node.isConnected||node.closest(".eagle-panel-mask,[role=tooltip],.eagle-bar-wrap"))return null;
    let quote=null,article=null;
    for(let p=node;p&&p!==document.body;p=p.parentElement){
      if(!quote&&quoteBoundScopes.has(p)&&quoteScopeStatus.has(p))quote=p;
      if(collageBoundArticles.has(p)){article=p;break;}
    }
    if(!article||!nativePointInside(point,article.getBoundingClientRect()))return null;
    const previous=nativeFloatingIntent;
    // Fast-path the much larger text/action area: only media descendants or
    // a currently recognized media container warrant an album-model scan.
    if(!quote&&!(previous?.kind==="collage"&&previous.root===article&&previous.container?.contains(node))&&
       !node.closest("img,video,[data-testid=tweetPhoto],a[href*='/photo/']")&&
       (node===article||!node.querySelector(MEDIA_NODE_SEL)))return null;
    const parent=getStatusInfo(article),id=parent?.id||"";
    if(!id)return null;
    if(quote){
      const cached=quoteScopeStatus.get(quote),current=cardStatus(quote,id);
      // Known permalink must still match. Preserve the previously supported
      // explicit quote card without a permalink, using its actual media node
      // as identity (never the enclosing post or an old DOM cell).
      const quoteId=cached?.id||"",proof=quoteId?null:quote.querySelector(MEDIA_NODE_SEL);
      const proofUrl=proof?(proof.currentSrc||proof.getAttribute("src")||proof.getAttribute("poster")||""):"";
      if(!quoteAllowed()||(current?.id||"")!==quoteId||quoteId===id||!hasMediaNode(quote)||!nativePointInside(point,quote.getBoundingClientRect()))return null;
      return {kind:"quote",root:quote,article,id,quoteId,proof,proofUrl,page:location.href,point};
    }
    const container=previous?.kind==="collage"&&previous.root===article&&previous.id===id&&previous.container?.isConnected?
      previous.container:collageMediaContainer(article,collageModelsForArticle(article));
    if(!container||!collageRegionContains(article,node,point,container))return null;
    return {kind:"collage",root:article,article,id,container,page:location.href,point};
  }
  function nativeFloatingSame(a,b){
    return !!a&&!!b&&a.kind===b.kind&&a.root===b.root&&a.article===b.article&&a.page===b.page&&a.id===b.id&&a.quoteId===b.quoteId&&a.proof===b.proof&&a.proofUrl===b.proofUrl&&a.container===b.container;
  }
  function nativeFloatingAlive(kind,root){
    const state=nativeFloatingIntent;
    if(!state||state.kind!==kind||state.root!==root||!root.isConnected||!state.article.isConnected||state.page!==location.href)return false;
    const node=nativeFloatingNode(state.point);
    // Keyboard focus on our *own* action is a valid continuation; the source
    // must still be the same connected card and visible, not a stale target.
    if(!state.point&&((kind==="quote"&&quoteFab?.contains(node))||(kind==="collage"&&collageFab?.contains(node)))){
      if(getStatusInfo(state.article)?.id!==state.id||!nativePointInside(null,root.getBoundingClientRect()))return false;
      return kind==="quote"?quoteAllowed()&&(quoteScopeStatus.get(root)?.id||"")===state.quoteId&&(cardStatus(root,state.id)?.id||"")===state.quoteId&&(state.quoteId||root.contains(state.proof)&&(state.proof.currentSrc||state.proof.getAttribute("src")||state.proof.getAttribute("poster")||"")===state.proofUrl):
        !!state.container?.isConnected&&state.article.contains(state.container)&&nativePointInside(null,state.container.getBoundingClientRect());
    }
    return nativeFloatingSame(state,nativeFloatingRecord(node,state.point));
  }
  function nativeFloatingPick(point){
    const node=nativeFloatingNode(point),next=nativeFloatingRecord(node,point);
    if(!next){nativeFloatingDismiss();return;}
    if(nativeFloatingSame(next,nativeFloatingIntent)){
      nativeFloatingIntent.point=point;
      if(next.kind==="collage")collagePointer=point;
      if(nativeFloatingTimer||next.kind==="quote"&&quoteFab?.classList.contains("show")||next.kind==="collage"&&collageFab?.classList.contains("show"))return;
    }else{
      nativeFloatingDismiss();nativeFloatingIntent=next;
    }
    const selection=nativeFloatingIntent;
    nativeFloatingTimer=setTimeout(()=>{
      nativeFloatingTimer=0;
      if(selection!==nativeFloatingIntent||!nativeFloatingAlive(selection.kind,selection.root)){nativeFloatingDismiss();return;}
      if(selection.kind==="quote")showQuoteFabFor(selection.root);
      else{collagePointer=selection.point;showCollageFabFor(selection.article);}
    },90);
  }
  function nativeFloatingClick(kind,ev){
    // Recheck at click time; only the live card under the physical pointer or
    // the still-visible keyboard-owned action is eligible.
    const state=nativeFloatingIntent;
    if(!state)return false;
    if(ev.detail!==0)state.point={x:ev.clientX,y:ev.clientY};
    if(!nativeFloatingAlive(kind,state.root)){nativeFloatingDismiss();return false;}
    return true;
  }
  function nativeFloatingMutation(records){
    const state=nativeFloatingIntent;
    if(!state)return;
    if(!state.root.isConnected||!state.article.isConnected){nativeFloatingDismiss();return;}
    if(records.some(r=>state.root.contains(r.target)||r.target?.contains?.(state.root))){
      if(!nativeFloatingAlive(state.kind,state.root))nativeFloatingDismiss();
      else if(state.kind==="quote")scheduleQuotePosition();else scheduleCollagePosition();
    }
  }
  function nativeInstallFloatingActions(){
    // Unlike pointerover, trusted pointermove with a changed viewport point
    // is not re-fired merely because wheel scrolling moved a feed beneath it.
    document.addEventListener("pointermove",ev=>{
      if(!ev.isTrusted||ev.pointerType==="touch")return;
      const point={x:ev.clientX,y:ev.clientY};
      if(nativeFloatingPoint&&nativeFloatingPoint.x===point.x&&nativeFloatingPoint.y===point.y)return;
      nativeFloatingPoint=point;nativeFloatingPick(point);
    },{capture:true,passive:true});
    document.addEventListener("pointerout",ev=>{
      if(!ev.relatedTarget){nativeFloatingPoint=null;nativeFloatingDismiss();}
    },true);
    document.addEventListener("focusin",ev=>{
      if(!ev.isTrusted)return;
      if(quoteFab?.contains(ev.target)||collageFab?.contains(ev.target))return;
      if(ev.target.matches?.(":focus-visible"))nativeFloatingPick(null);
      else nativeFloatingDismiss();
    },true);
    document.addEventListener("focusout",()=>{
      const state=nativeFloatingIntent;
      if(state&&!state.point)queueMicrotask(()=>{
        if(nativeFloatingIntent===state&&!nativeFloatingAlive(state.kind,state.root))nativeFloatingDismiss();
      });
    },true);
    document.addEventListener("keydown",ev=>{if(ev.key==="Escape")nativeFloatingDismiss();},true);
    window.addEventListener("blur",nativeFloatingDismiss);
    window.addEventListener("resize",nativeFloatingDismiss);
    document.addEventListener("visibilitychange",()=>{if(document.hidden)nativeFloatingDismiss();});
    // Both document and nested scrollers cancel the pending 90ms reveal and
    // immediately hide the overlay. A stationary pointer cannot re-arm it.
    window.addEventListener("scroll",nativeFloatingDismiss,{capture:true,passive:true});
    window.addEventListener("wheel",nativeFloatingDismiss,{capture:true,passive:true});
  }
