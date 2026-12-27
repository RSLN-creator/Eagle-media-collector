  // Use X's already observed exact post metadata, not a guessed CDN URL or a
  // different post's video. A visible player/poster anchors this candidate.
  function nativeExactVideo(node,entries) {
    const visible=node?.getClientRects().length&&getComputedStyle(node).visibility==="visible";
    if(!visible)return null;
    const valid=entries.filter(e=>e.type==="video"&&e.url&&EaglePolicy.media(e.url)&&isPlainMp4(e.url));
    const raw=[node.getAttribute?.("poster"),node.currentSrc,node.getAttribute?.("src"),
      ...Array.from(node.querySelectorAll?.(VIDEO_POSTER_SEL)||[]).map(im=>im.currentSrc||im.getAttribute("src"))].filter(Boolean);
    const ids=new Set(raw.map(mediaIdOf).filter(Boolean));
    const exact=valid.filter(e=>ids.has(mediaIdOf(e.poster))||ids.has(mediaIdOf(e.url)));
    if(exact.length===1)return exact[0];
    // A genuine visible single-player placeholder can lack a poster until play.
    // Never fall back if it names a different known media ID or has two candidates.
    return !ids.size&&entries.length===1&&valid.length===1?valid[0]:null;
  }
