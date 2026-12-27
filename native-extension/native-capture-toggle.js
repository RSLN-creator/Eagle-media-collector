/* Bind a single native browser permission switch. Never config-only: blue is
 * the verified browser grant, and revocation invokes the real browser API. */
function bindNativeCaptureToggle(input, status, api) {
  const request={origins:["<all_urls>"]};let enabled=null,busy=false,ended=false;
  const paint=value=>{input.checked=!!value;input.setAttribute?.("aria-checked",String(!!value));};
  async function refresh(message=""){
    try{const current=await api.contains(request);if(ended)return;enabled=current===true;paint(enabled);input.disabled=busy;status.textContent=message|| (enabled?"已授权 · 可直接点击原帖相机。":"未授权 · 开启后由浏览器确认全站截图权限，本扩展只截取 X 原帖。");}
    catch{if(ended)return;enabled=null;paint(false);input.disabled=busy;status.textContent="无法确认浏览器权限；请在扩展原生选项中核对。";}
  }
  paint(false);input.disabled=true;
  input.addEventListener("click",async event=>{
    if(!event.isTrusted||busy||enabled===null)return;
    const was=enabled;paint(was);input.disabled=true;busy=true;
    let result=false,message="";
    try{
      // No await before permission request/remove: preserve this exact
      // trusted extension-origin click's browser user activation.
      result=await (was?api.remove(request):api.request(request));
      message=result?"":"未改变浏览器授权。";
    }catch{message="浏览器未完成授权；请在扩展原生选项的同一开关重试。";}
    finally{busy=false;await refresh(message);}
  });
  const changed=()=>{if(!busy)refresh();};
  api?.onAdded?.addListener(changed);api?.onRemoved?.addListener(changed);
  window.addEventListener("pagehide",()=>{ended=true;try{api?.onAdded?.removeListener(changed);api?.onRemoved?.removeListener(changed);}catch{}},{once:true});
  refresh();
}

/* Gecko exposes only a restricted WebExtension API inside a web-accessible
 * embedded frame. Its permissions API is absent even on trusted clicks.
 * Show the real grant (one boolean) from the authenticated broker and open
 * the existing native options tab; actual permission changes still require
 * the explicit trusted click in that top-level extension page. */
function bindNativeCaptureOptionsLink(input,status,runtime){
  let ended=false,busy=false;const paint=enabled=>{input.checked=enabled===true;input.setAttribute("aria-checked",String(enabled===true));};
  async function refresh(){
    let result;try{result=await runtime.sendMessage({kind:"native-capture-permission-state"});}catch{}
    if(ended)return;paint(result?.enabled);input.disabled=typeof result?.enabled!=="boolean"||busy;
    status.textContent=result?.enabled===true?"已授权 · 在扩展原生选项中关闭":"未授权 · 点击进入扩展原生选项，开启单击截图";
  }
  paint(false);input.disabled=true;
  input.addEventListener("click",async event=>{if(!event.isTrusted||input.disabled||busy)return;busy=true;input.disabled=true;try{const opened=await runtime.sendMessage({kind:"native-capture-permission-options"});if(!opened)status.textContent="请在浏览器的扩展原生选项中操作。";}catch{status.textContent="请在浏览器的扩展原生选项中操作。";}finally{busy=false;if(!ended)input.disabled=false;}});
  window.addEventListener("pagehide",()=>{ended=true;},{once:true});window.addEventListener("focus",refresh);refresh();
}
