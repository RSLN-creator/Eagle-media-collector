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

// Optional browser authorization is separate from migration/export and never
// requested from a page script or merely because the settings page opens.
const capturePermission={origins:["<all_urls>"]};
const captureEnable=document.querySelector("#capture-enable"),captureRevoke=document.querySelector("#capture-revoke");
const captureStatus=document.querySelector("#capture-permission-status"),captureResult=document.querySelector("#capture-permission-result");
async function refreshCapturePermission(){
  try{
    const allowed=await browser.permissions.contains(capturePermission);
    captureStatus.textContent=allowed?"已确认长期单击截图权限（浏览器全站截图权限）。扩展只在允许的 X 原站截图。":"长期单击截图权限未授权。仍可在原帖右键选择保存原帖截图，取得当前标签页临时权限。";
    captureEnable.disabled=allowed;captureRevoke.disabled=!allowed;return allowed;
  }catch{captureStatus.textContent="无法确认长期授权；可在原帖右键截图。";captureEnable.disabled=false;captureRevoke.disabled=true;return null;}
}
captureEnable.addEventListener("click",async event=>{
  if(!event.isTrusted)return;
  try{
    const requested=await browser.permissions.request(capturePermission);
    const verified=await refreshCapturePermission();
    captureResult.textContent=requested&&verified===true?"已启用并确认长期权限；以后可在 X 原帖直接单击相机。":"未授权或未确认长期权限；仍可在原帖右键截图。";
  }catch{captureResult.textContent="浏览器未授予长期权限；仍可在原帖右键截图。";await refreshCapturePermission();}
});
captureRevoke.addEventListener("click",async event=>{
  if(!event.isTrusted)return;
  try{
    await browser.permissions.remove(capturePermission);
    const verified=await refreshCapturePermission();
    captureResult.textContent=verified===false?"已撤销长期权限；已有当前标签页临时授权可能仍保留。":"未确认撤销，请在扩展权限管理中查看。";
  }catch{captureResult.textContent="撤销未完成，请在扩展权限页检查。";await refreshCapturePermission();}
});
browser.permissions.onAdded.addListener(refreshCapturePermission);
browser.permissions.onRemoved.addListener(refreshCapturePermission);
refreshCapturePermission();
