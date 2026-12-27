  function nativeNoticePosterURL(raw){try{const u=new URL(raw);if(u.protocol!=="https:"||u.hostname!=="pbs.twimg.com"||u.username||u.password||u.port||! /^(?:\/tweet_video_thumb\/|\/ext_tw_video_thumb\/|\/amplify_video_thumb\/|\/media\/)/.test(u.pathname)||u.href.length>2048)return "";if(u.pathname.startsWith("/media/")||u.searchParams.has("name")){u.pathname=u.pathname.replace(/:(?:orig|large|medium|small|thumb)$/i,"");u.searchParams.set("name","small");}return u.href;}catch{return "";}}
  function nativeObjectOffset(token,free,scale=1){
    const t=String(token||"").trim().toLowerCase();
    if(t==="center")return free*.5;
    if(t==="left"||t==="top")return 0;
    if(t==="right"||t==="bottom")return free;
    if(/^-?[\d.]+%$/.test(t))return free*parseFloat(t)/100;
    if(/^-?[\d.]+px$/.test(t))return parseFloat(t)*scale;
    if(t==="0")return 0;
    const calc=t.match(/^calc\(\s*(-?[\d.]+)%\s*([+-])\s*([\d.]+)px\s*\)$/);
    return calc?free*Number(calc[1])/100+(calc[2]==="+"?1:-1)*Number(calc[3])*scale:null;
  }
  function nativeObjectPosition(value,freeX,freeY,sx=1,sy=1){
    // CSSOM normally resolves keywords to two components; preserve calc
    // percentage/length anchors as one token instead of splitting at spaces.
    const parts=String(value||"50% 50%").match(/calc\([^)]*\)|[^\s]+/g)||[];
    if(parts.length===1)parts.push("center");
    if(parts.length!==2)return null;
    if(/^(top|bottom)$/.test(parts[0])||/^(left|right)$/.test(parts[1]))parts.reverse();
    const x=nativeObjectOffset(parts[0],freeX,sx),y=nativeObjectOffset(parts[1],freeY,sy);
    return Number.isFinite(x)&&Number.isFinite(y)?[x,y]:null;
  }
  function nativeInlineCrop(natural,frame,clip,fit,position,scaleX=1,scaleY=1){
    const nw=natural.width,nh=natural.height,fw=frame.right-frame.left,fh=frame.bottom-frame.top;
    if([nw,nh,fw,fh].some(v=>!Number.isFinite(v)||v<=0))return null;
    const cover=Math.max(fw/nw,fh/nh),contain=Math.min(fw/nw,fh/nh);
    // Never stretch a rendered image into a different aspect ratio. CSS fill
    // (when the host really stretches it) is approximated by a crop instead.
    const factor=fit==="cover"||fit==="fill"?cover:fit==="contain"?contain:fit==="scale-down"?Math.min(1,contain):fit==="none"?Math.min(scaleX,scaleY):null;
    if(!factor||!Number.isFinite(factor))return null;
    const rw=nw*factor,rh=nh*factor,offset=nativeObjectPosition(position,fw-rw,fh-rh,scaleX,scaleY);
    if(!offset)return null;
    const x=frame.left+offset[0],y=frame.top+offset[1];
    const left=Math.max(frame.left,clip.left,x),right=Math.min(frame.right,clip.right,x+rw);
    const top=Math.max(frame.top,clip.top,y),bottom=Math.min(frame.bottom,clip.bottom,y+rh);
    if(!(right>left&&bottom>top))return null;
    return {x:(left-x)/factor,y:(top-y)/factor,width:(right-left)/factor,height:(bottom-top)/factor};
  }
  function nativeInlineFrame(node,article){
    const rect=node.getBoundingClientRect(),css=getComputedStyle(node);
    if(!(rect.width>0&&rect.height>0))return null;
    const sx=rect.width/(node.offsetWidth||rect.width),sy=rect.height/(node.offsetHeight||rect.height);
    const num=key=>parseFloat(css[key])||0;
    const frame={left:rect.left+(num("borderLeftWidth")+num("paddingLeft"))*sx,right:rect.right-(num("borderRightWidth")+num("paddingRight"))*sx,
      top:rect.top+(num("borderTopWidth")+num("paddingTop"))*sy,bottom:rect.bottom-(num("borderBottomWidth")+num("paddingBottom"))*sy};
    const clip={...frame};
    // Account for X's stable per-media overflow crop, not cuts caused by
    // viewport/outer scrolling; a partly scrolled post still previews its
    // whole inline media tile. Never examine other posts or request pixels.
    for(let p=node.parentElement;p&&p!==article&&article?.contains(p);p=p.parentElement){
      const style=getComputedStyle(p),r=p.getBoundingClientRect();
      const cropX=/^(hidden|clip)$/.test(style.overflowX),cropY=/^(hidden|clip)$/.test(style.overflowY);
      if(cropX){clip.left=Math.max(clip.left,r.left+(parseFloat(style.borderLeftWidth)||0));clip.right=Math.min(clip.right,r.right-(parseFloat(style.borderRightWidth)||0));}
      if(cropY){clip.top=Math.max(clip.top,r.top+(parseFloat(style.borderTopWidth)||0));clip.bottom=Math.min(clip.bottom,r.bottom-(parseFloat(style.borderBottomWidth)||0));}
      // An overflow:auto/scroll carousel is allowed to scroll; don't slice
      // its offscreen tiles into artificial partial pictures.
      if(/^(auto|scroll)$/.test(style.overflowX)||/^(auto|scroll)$/.test(style.overflowY))break;
    }
    return {frame,clip,fit:css.objectFit,position:css.objectPosition,sx,sy};
  }
  function nativeAppendInlinePreview(parent,model,article){
    if(model.gated||model.type==="video"&&article&&nativePendingVideoGated(article,getStatusInfo(article)))return false;
    const node=model.el,w=node?.naturalWidth||node?.videoWidth||0,h=node?.naturalHeight||node?.videoHeight||0;
    // Generated collage data and unavailable/unloaded elements retain the
    // old cached whole-image/placeholder fallback, never fetch or play.
    if(!w||!h||!node?.isConnected||!article?.contains(node)||(node.tagName==="IMG"?!node.complete:node.readyState<2))return appendCachedPreview(parent,model);
    try{
      const visual=nativeInlineFrame(node,article);
      const crop=visual&&nativeInlineCrop({width:w,height:h},visual.frame,visual.clip,visual.fit,visual.position,visual.sx,visual.sy);
      if(!crop)return appendCachedPreview(parent,model);
      const scale=Math.min(1,220/Math.max(crop.width,crop.height));
      const canvas=document.createElement("canvas");canvas.width=Math.max(1,Math.round(crop.width*scale));canvas.height=Math.max(1,Math.round(crop.height*scale));
      const ctx=canvas.getContext("2d");if(!ctx)return appendCachedPreview(parent,model);
      ctx.drawImage(node,crop.x,crop.y,crop.width,crop.height,0,0,canvas.width,canvas.height);
      canvas.setAttribute("aria-hidden","true");parent.append(canvas);return true;
    }catch{return appendCachedPreview(parent,model);}
  }
