  function nativeMediaClickRecord(article) {
    const status = getStatusInfo(article);
    if (!article?.isConnected || !status?.id || !status.url) return null;
    const quote = quoteScopeStatus.has(article);
    const owner = quote ? nativeTopArticle(article) : article;
    const ownerStatus = quote ? owner && getStatusInfo(owner) : status;
    if (!owner?.isConnected || !ownerStatus?.url) return null;
    if (quote && (owner === article || !owner.contains(article) || ownerStatus.id === status.id)) return null;

    const record = {
      article, status: { ...status }, owner, ownerStatus: { ...ownerStatus },
      quote, page: location.href, epoch: library.epoch, identity: library.identity,
    };
    return nativeMediaClickStill(record) ? Object.freeze(record) : null;
  }
  function nativeMediaClickStill(record) {
    if (!record?.article?.isConnected || !record.owner?.isConnected ||
        location.href !== record.page || library.epoch !== record.epoch ||
        (record.identity !== undefined && library.identity !== record.identity)) return false;
    // Never cache this across awaits. For an ordinary post, owner and target are the same DOM node.
    const ownerURL = getStatusInfo(record.owner)?.url;
    if (ownerURL !== record.ownerStatus.url) return false;
    if (!record.quote) return record.owner === record.article && ownerURL === record.status.url;
    if (getStatusInfo(record.article)?.url !== record.status.url ||
        !record.owner.contains(record.article) || !quoteScopeStatus.has(record.article)) return false;
    // X can recycle a quote while its scope map still holds the old permalink.
    const live = cardStatus(record.article, record.ownerStatus.id);
    return !!live && live.id === record.status.id && canonicalPost(live.id, live.handle)?.url === record.status.url;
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
      const ids=[...nativeVideoIds(n,own)],entry=known.find(e=>ids.includes(nativeVideoAssetId(e.poster||e.url)));out.push({type:"video",previewOnly:true,previewNode:n,previewPoster:n.getAttribute?.("poster")||entry?.poster||""});if(out.length>=3)break;
    }
    return out.length?out:[{type:"video",previewOnly:true,previewPoster:known.length===1&&postMediaById.get(status?.id)?.complete===true?known[0].poster||"":""}];
  }
  function nativePendingVideoGated(article,status){
    return Array.from(article.querySelectorAll('[data-testid="mediaWarning"],[data-testid="contentWarning"],[data-testid="sensitiveMediaWarning"],[aria-label*="sensitive content" i]')).some(n=>!isInQuotedTweet(n,article)&&!isInForeignStatusCard(n,article,status?.id)&&nativeVisibleVideoHint(n));
  }
  async function nativeResolvePendingMedia(article,status,epoch,deadline=Date.now()+30000){
    const page=location.href;
    // Observe X's existing metadata and rendered players only. Don't force
    // autoplay, fetch private endpoints, consume an HLS playlist, or wait
    // for the entire media to download. Continue as soon as MP4 is exact.
    const started=Date.now();
    while(Date.now()<deadline){
      if(!article.isConnected||location.href!==page||getStatusInfo(article)?.url!==status?.url||library.epoch!==epoch)return {cancelled:true,targets:[],pending:1};
      if(nativePendingVideoGated(article,status))return {gated:true,targets:[],pending:1};
      const media=collectMedia(article);if(media.targets.length||!media.pending)return media;
      await new Promise(resolve=>setTimeout(resolve,Date.now()-started<4000?160:500));
    }
    return {targets:[],pending:1,expired:true};
  }
