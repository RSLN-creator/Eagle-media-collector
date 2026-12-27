/* Browser-owned confirmation, never a web-accessible resource. */
"use strict";
(()=>{
  const status=document.getElementById("status"),details=document.getElementById("details"),approve=document.getElementById("approve"),cancel=document.getElementById("cancel");
  const labels={authorFolderEnabled:"按作者归档",authorRootId:"归档根目录 ID",authorGroupEnabled:"按账号首字母分组",authorQuarterEnabled:"按季度分组",authorTag:"作者标签",nameTemplate:"文件名模板",askCategory:"保存前选择目录",rememberFolder:"记住目录",tagUsage:"标签排序",hiddenTags:"隐藏标签",lastFolderId:"目录 ID",autoOpen:"自动打开 Eagle",likeOnSave:"收藏时喜欢",originalAndTranslation:"保存原文与翻译",preventResave:"防止重复",notificationMode:"通知",catchVideo:"视频",catchImage:"图片",catchQuoteImage:"引用媒体",darkMode:"深色模式",hidePromoted:"隐藏推广帖子",actionLanguage:"语言",showNativeScreenshotIcon:"相机按钮"};
  let port,ready=false;
  const add=(key,value)=>{const dt=document.createElement("dt"),dd=document.createElement("dd");dt.textContent=key;dt.style.fontWeight="600";dd.style.margin="0 0 8px";const v=typeof value==="boolean"?(value?"开启":"关闭"):typeof value==="string"?value:JSON.stringify(value);dd.textContent=String(v??"").slice(0,1200)+(String(v??"").length>1200?"…":"");details.append(dt,dd);};
  try{port=browser.runtime.connect({name:"eagle-private-confirm-v1"});port.onDisconnect.addListener(()=>window.close());port.onMessage.addListener(msg=>{
    if(msg?.kind==="unavailable"){status.textContent="当前没有待确认操作。";return;}
    if(msg?.kind==="closed"){window.close();return;}
    if(msg?.kind!=="review"||ready)return;ready=true;
    if(msg.mode==="category"){
      document.getElementById("heading").textContent="确认收藏到 Eagle";status.textContent="确认后才向本地 Eagle 提交以下内容。";
      add("选中数量",msg.category?.count||0);if(msg.category?.author?.handle)add("原帖作者","@"+msg.category.author.handle);add("文件名",msg.choice?.name||msg.category?.previewName||"");add("保存目录",msg.choice?.autoAuthorFolder?"自动按作者归档":(msg.folderLabel||msg.choice?.folderId||"未分类"));add("标签",(msg.choice?.tags||[]).join("、"));if(msg.choice?.annotation)add("备注",msg.choice.annotation);
    }else{document.getElementById("heading").textContent="确认收藏设置";status.textContent="以下设置会改变后续收藏方式，仅确认后保存。";for(const [key,value] of Object.entries(msg.changes||{}))add(labels[key]||key,key==="authorRootId"&&msg.folderLabel?msg.folderLabel+" ("+value+")":value);}
    approve.disabled=false;
  });}catch{status.textContent="操作已失效，请回到原帖重试。";}
  approve.addEventListener("click",ev=>{if(!ev.isTrusted||!ready)return;approve.disabled=true;cancel.disabled=true;status.textContent="正在核对并保存…";port.postMessage({kind:"approve"});});
  cancel.addEventListener("click",ev=>{if(!ev.isTrusted)return;try{port?.postMessage({kind:"cancel"});}catch{}window.close();});
})();
