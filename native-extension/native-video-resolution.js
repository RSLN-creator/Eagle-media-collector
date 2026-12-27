  function nativeMediaClickRecord(article){
    const status=getStatusInfo(article);if(!article?.isConnected||!status?.id||!status?.url)return null;
    const quote=quoteScopeStatus.has(article),owner=quote?nativeTopArticle(article):article,ownerStatus=owner&&getStatusInfo(owner);
    if(!owner?.isConnected||!ownerStatus?.url||quote&&(owner===article||!owner.contains(article)||ownerStatus.id===status.id))return null;
    const record={article,status:{...status},owner,ownerStatus:{...ownerStatus},quote,page:location.href,epoch:library.epoch,identity:library.identity};
    return nativeMediaClickStill(record)?Object.freeze(record):null;
  }
  function nativeMediaClickStill(record){
    if(!record?.article?.isConnected||location.href!==record.page||library.epoch!==record.epoch||record.identity!==undefined&&library.identity!==record.identity||
      !record.owner?.isConnected||getStatusInfo(record.owner)?.url!==record.ownerStatus.url||getStatusInfo(record.article)?.url!==record.status.url)return false;
    if(!record.quote)return record.owner===record.article;
    if(!record.owner.contains(record.article)||!quoteScopeStatus.has(record.article))return false;
    // The quote scope map can be stale after X recycles the card. Re-read
    // the actual foreign permalink in the current DOM, not only its cache.
    const current=cardStatus(record.article,record.ownerStatus.id);
    return !!current&&current.id===record.status.id&&canonicalPost(current.id,current.handle)?.url===record.status.url;
  }
  function nativeMediaClickAbort(btn,preview){
    btn?.classList.remove("eagle-busy","eagle-waiting");
    const reason=actionText("原帖或 Eagle 库已变化，未提交；请重新选择","Post or Eagle library changed; select again before saving");
    preview?.status(reason,2500,"failed");if(!preview&&btn)setButtonTip(btn,reason);nativeReportPrivateError(reason);return false;
  }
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
