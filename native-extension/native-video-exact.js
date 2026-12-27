  // Use X's already observed exact post metadata, not a guessed CDN URL or a
  // different post's video. A visible player/poster anchors this candidate.
  function nativeVisibleVideoHint(node) {
    if(!node?.getClientRects().length)return false;
    for(let p=node;p;p=p.parentElement){
      const c=getComputedStyle(p);
      if(p.hidden||c.display==="none"||c.visibility!=="visible"||c.contentVisibility==="hidden"||Number(c.opacity)<=0)return false;
    }
    return true;
  }
  function nativeVideoIds(node,owned=()=>true){
    const raw=[node.getAttribute?.("poster"),node.currentSrc,node.getAttribute?.("src"),
      ...Array.from(node.querySelectorAll?.(VIDEO_POSTER_SEL)||[]).filter(im=>owned(im)&&nativeVisibleVideoHint(im)).map(im=>im.currentSrc||im.getAttribute("src"))].filter(Boolean);
    return new Set(raw.map(mediaIdOf).filter(Boolean));
  }
  function nativeSingleVideoProof(raw,hints,owned=()=>true){
    // Filtering a partial entities list to one video does NOT establish a
    // one-player post. Preserve the authoritative extended_entities marker.
    if(!raw?.complete||raw.length!==1||raw[0].type!=="video"||!raw[0].url)return false;
    const visible=hints.filter(nativeVisibleVideoHint);
    const outermost=list=>list.filter(n=>!list.some(other=>other!==n&&other.contains(n)));
    const innermost=list=>list.filter(n=>!list.some(other=>other!==n&&n.contains(other)));
    if(outermost(visible).length!==1||visible.filter(n=>n.matches("video")).length>1)return false;
    const players=visible.filter(n=>n.matches('[data-testid="videoPlayer"],[data-testid="videoComponent"]'));
    const buttons=visible.filter(n=>n.matches('[data-testid="playButton"],[aria-label^="Play video" i]'));
    if(innermost(players).length>1||innermost(buttons).length>1)return false;
    const candidateIds=new Set([mediaIdOf(raw[0].poster),mediaIdOf(raw[0].url)].filter(Boolean));
    // Any named but conflicting visible poster rules out even a full singleton.
    return visible.every(node=>[...nativeVideoIds(node,owned)].every(id=>candidateIds.has(id)));
  }
  function nativeExactVideo(node,entries,allowUnidentified=false,owned=()=>true) {
    if(!nativeVisibleVideoHint(node))return null;
    const valid=entries.filter(e=>e.type==="video"&&e.url&&EaglePolicy.media(e.url)&&isPlainMp4(e.url));
    const ids=nativeVideoIds(node,owned);
    const exact=valid.filter(e=>ids.size&&[...ids].every(id=>id===mediaIdOf(e.poster)||id===mediaIdOf(e.url)));
    if(exact.length===1)return exact[0];
    // Only full raw authoritative metadata and a single owned visible player
    // permit a posterless fallback. Missing/conflicting/partial evidence waits.
    return allowUnidentified&&!ids.size&&entries.length===1&&valid.length===1?valid[0]:null;
  }
