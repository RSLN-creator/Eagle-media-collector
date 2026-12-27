"use strict";
const input=document.querySelector("#json"),result=document.querySelector("#result");
document.querySelector("#export").addEventListener("click",async e=>{
  if(!e.isTrusted)return;
  try{
    const cfg=await browser.storage.local.get(null),values=Object.fromEntries(Object.entries(cfg).filter(([k])=>EagleMigration.keys.has(k)));
    input.value=JSON.stringify({schema:1,values},null,2);
    result.textContent="已生成本机配置 JSON；可复制并妥善保存。";
  }catch(error){result.textContent=error.message;}
});
document.querySelector("#import").addEventListener("click",async e=>{
  if(!e.isTrusted)return;
  try{
    if(input.value.length>4*1024*1024)throw Error("配置过大。");
    const cfg=EagleMigration.validate(JSON.parse(input.value));
    await browser.storage.local.set(cfg);
    result.textContent="已导入 "+Object.keys(cfg).length+" 项。请重新加载 X 页面。";
  }catch(error){result.textContent="未修改："+error.message;}
});

// The same one-click switch as private collection settings; no intermediate popup.
bindNativeCaptureToggle(document.querySelector("#capture-permission-switch"),document.querySelector("#capture-permission-status"),browser.permissions);
