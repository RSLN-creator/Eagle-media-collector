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
const personalRequiredCapture=(browser.runtime.getManifest().host_permissions||[]).includes("<all_urls>");
const captureEnable=document.querySelector("#capture-enable"),captureRevoke=document.querySelector("#capture-revoke");
const captureStatus=document.querySelector("#capture-permission-status"),captureResult=document.querySelector("#capture-permission-result");
async function refreshCapturePermission(){
  try{
    const allowed=await browser.permissions.contains(capturePermission);
    if(personalRequiredCapture){
      captureStatus.textContent=allowed?"个人版：浏览器安装已授予单击截图权限（所有网站权限，实际截图仅限原站），无需再点启用。":"个人版：浏览器尚未授予安装所需的截图权限，请检查浏览器扩展权限。";
      captureEnable.disabled=true;captureRevoke.disabled=true;
      return;
    }
    captureStatus.textContent=allowed?"浏览器已授予单击截图权限（所有网站权限，实际截图仅限原站）。":"未授予额外权限；右键/工具栏/快捷键仍可截图。";
    captureEnable.disabled=allowed;captureRevoke.disabled=!allowed;
  }catch{captureStatus.textContent="无法检查可选权限；保持默认右键截图。";captureEnable.disabled=true;captureRevoke.disabled=true;}
}
captureEnable.addEventListener("click",async event=>{
  if(!event.isTrusted||personalRequiredCapture)return;
  try{
    const granted=await browser.permissions.request(capturePermission);
    captureResult.textContent=granted?"已启用：可在 X 原帖直接点击相机截图。":"未授权：仍可使用右键截图。";
  }catch{captureResult.textContent="浏览器没有授予权限；仍可右键截图。";}
  await refreshCapturePermission();
});
captureRevoke.addEventListener("click",async event=>{
  if(!event.isTrusted||personalRequiredCapture)return;
  try{
    await browser.permissions.remove(capturePermission);
    captureResult.textContent="已请求撤销；已通过右键授权的单个标签页仍按浏览器临时权限工作。";
  }catch{captureResult.textContent="撤销未完成，请在浏览器扩展权限页管理。";}
  await refreshCapturePermission();
});
browser.permissions.onAdded.addListener(refreshCapturePermission);
browser.permissions.onRemoved.addListener(refreshCapturePermission);
refreshCapturePermission();
