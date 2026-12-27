  // Run this UI only on a non-web-accessible extension-origin tab. Keep
  // local Eagle folder names, tags, template values and user notes away from
  // the X document entirely. The originating collector retains actual media
  // and submits once only after a trusted confirmation in the private tab.
  function nativePrivatePage(){
    return location.href.split("#")[0]===browser.runtime.getURL("private.html");
  }
  function nativeOpenPrivateSettings(){
    if(nativePrivatePage()){nativePrivateSettingsPanel(null);return;}
    browser.runtime.sendMessage({kind:"native-private-settings"}).catch(()=>{});
  }
  function nativeOpenPrivateCategory(targets,article,onConfirm,previewName,snapshot){
    const postId=article&&getStatusInfo(article)?.id;
    if(article&&!postId)return;
    const author=targets.length===1?(snapshot?.authorProfile||authorProfileFor(article,targets[0].sourceStatus||getStatusInfo(article))):null;
    const annotation=snapshot?.annotation??(article?[annotationTextOf(article,"",targets.length===1?targets[0].sourceStatus:null),
      derivedSourcesNote(targets.length===1?targets[0].derivedSources:null)].filter(Boolean).join("\n\n"):"");
    // No source media bytes/URLs, native paths, or library records cross
    // through this request. The private dialog needs only displayed fields.
    const payload={count:targets.length,previewName:previewName||"",annotation,
      author:author?{display:String(author.display||""),handle:String(author.handle||"")}:null,
      mixedSources:targets.length>1&&targets.some(t=>t.sourceStatus),
      authorFolderEnabled:!!(snapshot?.authorFolderEnabled??getCfg("authorFolderEnabled"))};
    browser.runtime.sendMessage({kind:"native-private-category",payload}).then(choice=>{
      if(!choice)return;
      if(article&&(!article.isConnected||getStatusInfo(article)?.id!==postId)){
        nativeReportPrivateError("Original post changed before private category confirmation; media not submitted");return;
      }
      return onConfirm(choice);
    }).catch(error=>nativeReportPrivateError(String(error?.message||error)));
  }
  let nativePrivateCategoryToken=null,nativePrivateCategoryConfirmed=false;
  function nativeClosePrivateCategory(){
    if(!nativePrivateCategoryToken||nativePrivateCategoryConfirmed)return;
    browser.runtime.sendMessage({kind:"native-private-cancel",token:nativePrivateCategoryToken}).catch(()=>{});
  }
  async function nativeBootPrivatePage(){
    injectCSS();
    const status=document.querySelector("#native-private-status");
    try{
      if(location.hash==="#settings"){nativePrivateSettingsPanel(null);return;}
      const match=location.hash.match(/^#category-([a-f0-9-]{36})$/i);
      if(!match)throw Error("No active private save selection");
      nativePrivateCategoryToken=match[1];
      const request=await browser.runtime.sendMessage({kind:"native-private-get",token:nativePrivateCategoryToken});
      if(!request)throw Error("This selection has expired. Return to X and select the post again.");
      const placeholders=Array.from({length:request.count},()=>({type:"image",url:"",sourceStatus:request.mixedSources?{}:null}));
      nativePrivateCategoryPanel(placeholders,null,async choice=>{
        const accepted=await browser.runtime.sendMessage({kind:"native-private-confirm",token:nativePrivateCategoryToken,choice});
        if(!accepted&&status)status.textContent="Selection expired; nothing was newly submitted.";
      },request.previewName,{annotation:request.annotation,authorProfile:request.author,authorFolderEnabled:request.authorFolderEnabled});
    }catch(error){if(status)status.textContent=String(error?.message||error);}
  }
