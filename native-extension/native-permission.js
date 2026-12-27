/* Browser-owned extension popup; not a web-accessible resource. */
"use strict";
(()=>{
  const token=location.hash.slice(1),grant=document.querySelector("#grant"),cancel=document.querySelector("#cancel"),status=document.querySelector("#status"),permission={origins:["<all_urls>"]};
  browser.runtime.sendMessage({kind:"native-permission-check",token}).then(ok=>{if(ok)grant.disabled=false;else status.textContent="本次授权请求已失效；请回到原帖重新点击相机。";}).catch(()=>{});
  grant.addEventListener("click",async ev=>{
    if(!ev.isTrusted||grant.disabled)return;grant.disabled=true;cancel.disabled=true;
    try{
      const allowed=await browser.permissions.request(permission),verified=allowed&&await browser.permissions.contains(permission);
      status.textContent=verified?"长期单击截图已授权。回到原帖再次点击相机即可。":"未授权。仍可右键原帖保存截图（当前标签页）。";
      await browser.runtime.sendMessage({kind:"native-permission-result",token,allowed:verified===true});
    }catch{status.textContent="浏览器未授予权限。仍可右键保存原帖截图。";await browser.runtime.sendMessage({kind:"native-permission-result",token,allowed:false}).catch(()=>{});}
    cancel.disabled=false;cancel.textContent="关闭";
  });
  cancel.addEventListener("click",ev=>{if(!ev.isTrusted)return;browser.runtime.sendMessage({kind:"native-permission-result",token,allowed:false}).catch(()=>{});window.close();});
})();
