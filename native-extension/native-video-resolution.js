  function nativePendingVideoPreview(article){
    const status=getStatusInfo(article),own=n=>article.contains(n)&&!isInQuotedTweet(n,article)&&!isInForeignStatusCard(n,article,status?.id);
    const known=(postMediaById.get(status?.id)||[]).filter(e=>e.type==="video"),hints=Array.from(article.querySelectorAll("video, "+VIDEO_POSTER_SEL+", img, "+VIDEO_UI_SEL)).filter(n=>own(n)&&nativeVisibleVideoHint(n));
    const out=[],seen=new Set();
    for(const n of hints){
      if(n.matches("img")&&!n.matches(VIDEO_POSTER_SEL)&&!nativeVideoPosterMatches(n,known))continue;
      if(!n.matches("img,video")&&hints.some(m=>m!==n&&m.matches("img,video")&&(n.contains(m)||n.parentElement===m.parentElement)))continue;
      const key=[...nativeVideoIds(n,own)][0]||n;if(seen.has(key))continue;seen.add(key);
      out.push({type:"video",previewOnly:true,previewNode:n});if(out.length>=3)break;
    }
    return out.length?out:[{type:"video",previewOnly:true}];
  }
  function nativePendingVideoGated(article,status){
    return Array.from(article.querySelectorAll('[data-testid="mediaWarning"],[data-testid="contentWarning"],[data-testid="sensitiveMediaWarning"],[aria-label*="sensitive content" i]')).some(n=>!isInQuotedTweet(n,article)&&!isInForeignStatusCard(n,article,status?.id)&&nativeVisibleVideoHint(n));
  }
  async function nativeResolvePendingMedia(article,status,epoch,deadline=Date.now()+9000){
    const page=location.href;
    // Observe X's existing metadata and rendered players only. Don't force
    // autoplay, fetch private endpoints, consume an HLS playlist, or wait
    // for the entire media to download. Continue as soon as MP4 is exact.
    while(Date.now()<deadline){
      if(!article.isConnected||location.href!==page||getStatusInfo(article)?.url!==status?.url||library.epoch!==epoch)return {cancelled:true,targets:[],pending:1};
      if(nativePendingVideoGated(article,status))return {gated:true,targets:[],pending:1};
      const media=collectMedia(article);if(media.targets.length||!media.pending)return media;
      await new Promise(resolve=>setTimeout(resolve,200));
    }
    return {targets:[],pending:1,expired:true};
  }
