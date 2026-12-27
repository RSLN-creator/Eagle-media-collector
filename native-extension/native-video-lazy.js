  // Each visible player/poster is a candidate, not just the first loaded video.
  // Never activate players, fetch X metadata, or convert an unresolved poster
  // into a photo. A hidden/ambiguous/missing original remains pending.
  function nativeInventoryVideo(article,metadata,hints,owned){
    const entries=metadata.filter(e=>e.type==="video");
    const allVisible=hints.filter(nativeVisibleVideoHint);
    const concrete=allVisible.filter(n=>n.matches("video")||n.matches(VIDEO_POSTER_SEL)||nativeVideoPosterMatches(n,entries));
    const players=allVisible.filter(n=>n.matches('[data-testid="videoPlayer"],[data-testid="videoComponent"]'));
    const buttons=allVisible.filter(n=>n.matches('[data-testid="playButton"],[aria-label^="Play video" i],[aria-label="Embedded video" i],[data-testid="videoPoster"],[data-testid="videoThumbnail"]'));
    // A player, its poster, and its play button refer to one slot. Preserve
    // multiple concrete siblings inside a shared media group.
    const inside=(a,b)=>a===b||a.contains(b);
    const buttonLeaves=buttons.filter(n=>!buttons.some(p=>p!==n&&inside(n,p)));
    const ownerId=getStatusInfo(article)?.id||"";
    const validUrl=u=>!!u&&/^https:\/\/video\.twimg\.com\//i.test(u)&&EaglePolicy.media(u)&&isPlainMp4(u);
    const ordinalAnchor=node=>{
      const a=node.closest('a[href*="/status/"][href*="/video/"]');
      return a&&article.contains(a)?a:null;
    };
    const shells=players.filter(n=>!players.some(p=>p!==n&&inside(n,p))&&!concrete.some(c=>inside(n,c))&&
      buttonLeaves.filter(b=>inside(n,b)).length<=1&&!buttonLeaves.some(b=>inside(n,b)&&ordinalAnchor(b)));
    const concreteOverlap=n=>concrete.some(p=>inside(p,n)||inside(n,p));
    function uniqueConcreteControl(node){
      // A sibling play control may duplicate one concrete player/poster.
      // This is safe only in the nearest enclosing player with a unique
      // concrete asset and a single unrelated control, not in a broad
      // carousel shell containing multiple loaded or anonymous slots.
      const enclosing=players.filter(p=>inside(p,node));
      const local=enclosing.find(p=>!enclosing.some(q=>q!==p&&inside(p,q)));
      if(!local){
        // A complete singleton quote may show its exact generic poster and
        // one sibling play control directly in the same media tile. That is
        // one video, not a second unresolved slot. Never merge unrelated or
        // multiple controls, partial metadata, or conflicting asset IDs.
        return !!metadata.complete&&metadata.length===1&&entries.length===1&&concrete.length===1&&buttonLeaves.length===1&&
          !ordinalAnchor(node)&&concrete[0].parentElement===node.parentElement&&!!nativeExactVideo(concrete[0],entries,false,owned);
      }
      const ownedMedia=concrete.filter(c=>inside(local,c));
      if(!ownedMedia.length||buttonLeaves.filter(b=>inside(local,b)&&!concreteOverlap(b)).length!==1)return false;
      if(ownedMedia.length===1)return true;
      const ids=ownedMedia.map(c=>nativeVideoIds(c,owned));
      return ids.every(x=>x.size===1)&&new Set(ids.flatMap(x=>[...x])).size===1;
    }
    const ordinalProof=node=>{
      const a=ordinalAnchor(node),ref=a&&mediaPermalink(a.getAttribute("href"));
      if(!ref||!ownerId||!owned(a)||ref.id!==ownerId||ref.mediaKind!=="video")return null;
      const matches=entries.filter(e=>e.mediaKind==="video"&&e.mediaIndex===ref.mediaIndex
        &&(e.sourceStatus?.id||ownerId)===ownerId);
      // Two metadata rows for the same ordinal are ambiguous even when only
      // one has a valid variant. Never guess which one the user is seeing.
      return matches.length===1&&validUrl(matches[0].url)?matches[0]:null;
    };
    // A linked ordinal leaf can be a separate lazy carousel tile even when
    // its broad player wrapper also contains a different loaded video. Keep
    // explicit malformed/foreign/ambiguous ordinal leaves as unresolved;
    // an ordinary unlinked play control on a loaded video is not a new slot.
    const leaves=buttonLeaves.filter(n=>!concreteOverlap(n)&&!shells.some(p=>inside(p,n)||inside(n,p))&&
      (ordinalAnchor(n)||!uniqueConcreteControl(n)));
    const slots=[...new Set([...concrete,...shells,...leaves])].sort((a,b)=>a===b?0:a.compareDocumentPosition(b)&4?-1:1);
    const exactSingle=nativeSingleVideoProof(metadata,allVisible,owned);
    const videoKey=u=>mediaKey(u)||u;
    const knownIds=e=>new Set([nativeVideoAssetId(e.poster),nativeVideoAssetId(e.url)].filter(Boolean));
    const targetKeys=new Set(),knownMatches=new Set(),unresolved=new Set(),targets=[];
    for(const node of slots){
      const ids=nativeVideoIds(node,owned);
      // A visible exact-owner /video/N link proves an otherwise anonymous
      // slot. Invalid or foreign explicit ordinal evidence must not be
      // overridden by the generic single-player fallback.
      const anchor=ordinalAnchor(node);
      let exact=nativeExactVideo(node,entries,exactSingle&&!anchor,owned);
      if(!exact&&!ids.size&&anchor)exact=ordinalProof(node);
      let url=exact?.url||null;
      if(!url&&node.matches("video"))url=videoUrlOf(node);
      // An already observed exact CDN asset ID can resolve a visible poster.
      // Do not synthesize a new URL for posters without an observed candidate.
      if(!url&&ids.size===1)url=mediaIdToUrl.get([...ids][0])||null;
      if(!validUrl(url)){
        unresolved.add(ids.size===1?"id:"+[...ids][0]:node);continue;
      }
      const key=videoKey(url);
      const matched=exact||entries.find(e=>e.url&&videoKey(e.url)===key);
      if(matched)knownMatches.add(matched);
      else for(const e of entries)if(ids.size===1&&knownIds(e).has([...ids][0]))knownMatches.add(e);
      if(targetKeys.has(key))continue;
      targetKeys.add(key);
      targets.push({...matched,type:"video",url,poster:matched?.poster||node.getAttribute("poster")||nativeVideoBackground(node)||(node.matches("img")?node.currentSrc||node.getAttribute("src"):"")});
    }
    // A visible duplicate poster can appear alongside a loaded video; that
    // same identity has already been accounted for, rather than counted twice.
    for(const t of targets){for(const id of [nativeVideoAssetId(t.url),nativeVideoAssetId(t.poster)])if(id)unresolved.delete("id:"+id);}
    const missing=entries.filter(e=>!knownMatches.has(e)&&!targets.some(t=>e.url&&videoKey(e.url)===videoKey(t.url)));
    // The metadata and visible unresolved slots can describe the same assets.
    // Count a definite minimum of outstanding originals; never claim all saved
    // when either evidence source is still outstanding.
    const pending=Math.max(unresolved.size,missing.length,allVisible.length&&!targets.length&&!entries.length?1:0);
    return {targets,pending};
  }

  function collectMedia(article){
    const targets=[];
    let pending=0,pendingSource=0;
    if(!article)return {targets,pending,hasMedia:false};
    const ownId=getStatusInfo(article)?.id||"";
    const quote=quoteScopeStatus.has(article);
    const owned=n=>!isInQuotedTweet(n,article)&&!isInForeignStatusCard(n,article,ownId);
    const known=postMediaById.get(ownId)||[];
    const gated=Array.from(article.querySelectorAll('[data-testid="mediaWarning"],[data-testid="contentWarning"],[data-testid="sensitiveMediaWarning"],[aria-label*="sensitive content" i]'))
      .some(n=>owned(n)&&nativeVisibleVideoHint(n));
    if(gated)return {targets:[],pending:1,pendingSource:1,hasMedia:true};
    const knownVideos=known.filter(e=>e.type==="video");
    const videoHints=Array.from(article.querySelectorAll("video, "+VIDEO_POSTER_SEL+", "+VIDEO_UI_SEL)).filter(owned);
    // X quote cards also render a video poster as a generic media image.
    // Require an exact observed owned-post poster identity before it can
    // anchor a video; never invent a download from a cached thumbnail.
    if(knownVideos.length)for(const img of article.querySelectorAll("img"))if(owned(img)&&nativeVideoPosterMatches(img,knownVideos)&&!videoHints.includes(img))videoHints.push(img);
    const quoteVideoHint=quote&&(knownVideos.length||videoHints.length);
    if(getCfg("catchVideo")){
      const inventory=nativeInventoryVideo(article,known,videoHints,owned);
      targets.push(...inventory.targets);pending+=inventory.pending;
    }
    if(getCfg("catchImage")){
      // Preserve the established exact-original-photo behaviour for quotes.
      // In incomplete quote metadata a video thumbnail never becomes a photo.
      if(quote&&known.complete){
        for(const e of known)if(e.type==="image"&&e.url)targets.push({...e});
      }else if(!quoteVideoHint){
        const videoPosters=new Set(knownVideos.flatMap(e=>[imgKeyOf(e.poster),mediaIdOf(e.poster)]).filter(Boolean));
        for(const u of imagesIn(article,ownId)){
          if(videoPosters.has(imgKeyOf(u))||videoPosters.has(mediaIdOf(u)))continue;
          targets.push({type:"image",url:u});
        }
      }
    }
    const seen=new Set(),out=[];
    for(const t of targets){
      const k=t.type+":"+(mediaKey(t.url)||t.url);
      if(seen.has(k))continue;seen.add(k);
      const target=attributedTarget(article,t,ownId);
      if(target.attributionPending){pending++;pendingSource++;continue;}
      out.push(target);
    }
    return {targets:out,pending,pendingSource,hasMedia:out.length>0||pending>0};
  }
