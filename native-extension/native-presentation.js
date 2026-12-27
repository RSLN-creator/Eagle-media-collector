  // One consistent fixed notice position. A concurrent independent receipt or
  // failed detached collage is stacked above it, never on top of another box.
  function nativeVisibleNotices(){
    const nodes=[nativeActiveReceipt?.node,savePreviewEl,nativeToastEl,document.querySelector(".eagle-collage-result.show-error")];
    return [...new Set(nodes)].filter(n=>n?.isConnected&&n.getClientRects().length&&(n.classList.contains("show")||getComputedStyle(n).visibility==="visible"&&Number(getComputedStyle(n).opacity)>.01));
  }
  function nativePositionNotices(){
    let offset=0;
    for(const box of nativeVisibleNotices()){
      if(box.classList.contains("eagle-native-toast"))nativeLayoutPreview(box);
      box.style.setProperty("--eagle-notice-offset",offset+"px");
      offset+=box.getBoundingClientRect().height+8;
    }
    nativePlaceDiagnostic();
  }
  function nativeNoticeCollision(left,top,width,height){
    return [...nativeVisibleNotices(),nativeDiagnosticEl].filter(box=>box?.isConnected).some(box=>{
      const r=box.getBoundingClientRect();
      return left<r.right+4&&left+width>r.left-4&&top<r.bottom+4&&top+height>r.top-4;
    });
  }
  function placeSavePreview(anchor) {
    // Fixed positioning while the original post is visible; after leaving
    // view, detach only the visual owner (the actual receipt job continues).
    if(savePreviewEl?.classList.contains("show")&&savePreviewEl.dataset.previewState==="pending"&&
       (savePreviewOwnerValid&&!savePreviewOwnerValid()||
        nativePreviewArticle&&!nativePreviewVisible(nativePreviewArticle,nativePreviewPostId))){
      nativeDetachPreview();
    }
    nativeMaybeDismissSnapshotAway();
    if(savePreviewEl?.classList.contains("show"))nativeLayoutPreview(savePreviewEl);
    nativePositionNotices();
    if(eagleTipEl?.classList.contains("show")){
      const r=eagleTipEl.getBoundingClientRect();
      if(nativeNoticeCollision(r.left,r.top,r.width,r.height))hideButtonTip();
    }
  }
