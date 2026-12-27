#!/usr/bin/env node
/* Build the independent, unsigned Firefox/Zen preview from the single
 * canonical userscript. Fail if any expected source anchor has changed. */
const fs=require("node:fs"),path=require("node:path");
const root=path.resolve(__dirname,".."),src=path.join(root,"native-extension");
const dist=path.join(src,"dist");
fs.mkdirSync(dist,{recursive:true});
const read=f=>fs.readFileSync(f,"utf8").replace(/\r\n/g,"\n");
let code=read(path.join(root,"save-twitter-media-to-eagle.user.js"));
function once(from,to){
  if(!code.includes(from)||code.indexOf(from)!==code.lastIndexOf(from))throw Error("Missing/ambiguous integration anchor: "+from.slice(0,100));
  code=code.replace(from,()=>to);
}
function section(from,to,replacement){
  const a=code.indexOf(from),b=code.indexOf(to,a+from.length);
  if(a<0||b<=a)throw Error("Integration region changed: "+from);
  code=code.slice(0,a)+replacement+code.slice(b);
}
// Start after isolated storage initializes, instead of ever falling back
// to X's localStorage. The document_start metadata observer buffers early data.
once('(function () {\n  "use strict";','EagleAdapter.ready.then(() => {\n  "use strict";\n  const GM_getValue=EagleAdapter.get,GM_setValue=EagleAdapter.set,GM_xmlhttpRequest=EagleAdapter.request;\n  const GM_info={script:{version:browser.runtime.getManifest().version}};');
once("  installNetworkHooks();","  // The MAIN observer is already collecting; drain only after all collector state is initialized.");
once('  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);','  EagleAdapter.subscribe((text, kind)=>{if(kind==="fetch"){netStats.fetchSeen++;netStats.fetchMatched++;}else{netStats.xhrSeen++;netStats.xhrMatched++;}try{harvest(text);}catch(e){log("Metadata ignored",e?.message);}});\n  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);');
// Remove the redraw pipeline from the extension entirely. Keep the shared
// crop/receipt/transaction helper and original legacy userscript untouched.
section("  function snapshotRenderedRect(", "  async function submitVisibleSnapshot(", "");
section("  async function saveVisibleSnapshot(", "  /* =========================== 11. Settings", read(path.join(src,"native-snapshot.js"))+"\n");
once('    document.addEventListener("keydown",handleSnapshotShortcut,true);\n    document.addEventListener("pointerover",noteSnapshotSelection,true);\n    document.addEventListener("focusin",noteSnapshotSelection,true);','');
once('actionText("保存本帖可见内容快照","Save visible post snapshot")','actionText("原帖截图（浏览器右键）","Post screenshot (browser menu)")');
once('snapshotBtn.addEventListener("click",()=>{close();saveVisibleSnapshot(article).catch(e=>log("快照失败",e?.message));});','snapshotBtn.addEventListener("click",ev=>{if(!ev.isTrusted)return;close();explainNativeSnapshot();});');
// Both old and new typed names remain distinguishable from actual original PNGs.
once('/ \\d{4}-\\d\\d-\\d\\dT\\d\\d-\\d\\d-\\d\\d\\.\\d{3}Z 可见内容快照$/.test','/ \\d{4}-\\d\\d-\\d\\dT\\d\\d-\\d\\d-\\d\\d\\.\\d{3}Z (?:可见内容快照|原帖快照)$/.test');
once('+" 可见内容快照";','+" 原帖快照";');
once('/ \\d{4}-\\d\\d-\\d\\dT\\d\\d-\\d\\d-\\d\\d\\.\\d{3}Z 可见内容快照$/,""','/ \\d{4}-\\d\\d-\\d\\dT\\d\\d-\\d\\d-\\d\\d\\.\\d{3}Z (?:可见内容快照|原帖快照)$/,""');
// Browser's menu replaces the userscript-manager menu.
section("  // Register Tampermonkey menu entries", '  if (document.readyState === "loading")', "");
once("    registerMenu();","");
section("  // The offline browser fixtures", "})();", "");
// Require a trusted browser click at every direct collection/write entrypoint.
for(const k of ["btn","gear","quoteFab","collageFab"]){
  once(k+'.addEventListener("click", (ev) => {', k+'.addEventListener("click", (ev) => {\n        if(!ev.isTrusted)return;');
}
for(const k of ["saveBtn","ok"]){
  once(k+'.addEventListener("click", async () => {', k+'.addEventListener("click", async (ev) => {\n      if(!ev.isTrusted)return;');
}
once('  function handleCollageShortcut(ev) {','  function handleCollageShortcut(ev) {\n    if(!ev.isTrusted)return;');
// Guard failure semantics (background reports dispatch acceptance, never
// implies Eagle completion; shared receipt flow still determines terminal).
once('confirmAll([entry],data.status,excluded).then(()=>{if(entry.item)resolved([entry]);else if(entry.error)timeout();else track();}).catch(track);\n    }catch(error){finish("快照失败："+String(error?.message||"未知原因").slice(0,40),true);}',
     'confirmAll([entry],data.status,excluded).then(()=>{if(entry.item)resolved([entry]);else if(entry.error)timeout();else track();}).catch(track);\n      return true;\n    }catch(error){finish("快照失败："+String(error?.message||"未知原因").slice(0,40),true);return false;}');
once("\n})();\n",'}).catch(()=>console.warn("[Eagle] native collector startup blocked; reload after granting permissions"));');
// The source metadata comment retains authorship; actual extension version
// is the manifest, not the separate stable userscript release.
fs.writeFileSync(path.join(dist,"collector.js"),code);
for(const f of ["manifest.json","policy.js","adapter.js","observer.js","background.js","options.html","options.js","migration.js"])
  fs.copyFileSync(path.join(src,f),path.join(dist,f));
fs.copyFileSync(path.join(root,"LICENSE"),path.join(dist,"LICENSE"));
fs.copyFileSync(path.join(src,"README.md"),path.join(dist,"README.md"));
fs.writeFileSync(path.join(dist,"ATTRIBUTION.txt"),"Derived from Save Twitter/X Media to Eagle (Frostleaf0929), MIT; see LICENSE.\nRSLN-creator fork. Independent preview; not an Eagle or X official extension.\nNo official Eagle extension code is included.\n");
console.log("Independent Firefox/Zen preview generated in "+dist);
