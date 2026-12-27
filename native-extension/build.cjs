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
section("  async function submitVisibleSnapshot(", "  /* =========================== 11. Settings", read(path.join(src,"native-snapshot.js"))+"\n");
once('    document.addEventListener("keydown",handleSnapshotShortcut,true);\n    document.addEventListener("pointerover",noteSnapshotSelection,true);\n    document.addEventListener("focusin",noteSnapshotSelection,true);','');
once('actionText("保存本帖可见内容快照","Save visible post snapshot")','actionText("原帖截图","Post screenshot")');
once('snapshotBtn.addEventListener("click",()=>{close();saveVisibleSnapshot(article).catch(e=>log("快照失败",e?.message));});','snapshotBtn.addEventListener("click",ev=>{if(!ev.isTrusted)return;close();requestNativeInline(article);});');
// Both old and new typed names remain distinguishable from actual original PNGs.
once('/ \\d{4}-\\d\\d-\\d\\dT\\d\\d-\\d\\d-\\d\\d\\.\\d{3}Z 可见内容快照$/.test','/ \\d{4}-\\d\\d-\\d\\dT\\d\\d-\\d\\d-\\d\\d\\.\\d{3}Z (?:可见内容快照|原帖快照)$/.test');
once('+" 可见内容快照";','+" 原帖快照";');
once('/ \\d{4}-\\d\\d-\\d\\dT\\d\\d-\\d\\d-\\d\\d\\.\\d{3}Z 可见内容快照$/,""','/ \\d{4}-\\d\\d-\\d\\dT\\d\\d-\\d\\d-\\d\\d\\.\\d{3}Z (?:可见内容快照|原帖快照)$/,""');
once('body.appendChild(snapshotBtn);','nativeQuickActions(body,article,snapshotBtn,close);');
once('    return { started: false, error: "Eagle 返回：" + JSON.stringify(r).slice(0, 120) };','    return { started: false, error: nativeRouteFailure("Eagle 返回：" + JSON.stringify(r).slice(0, 120),extra) };');
once('      return { started: false, error: e.message, rateLimited: !!e.rateLimited };','      return { started: false, error: nativeRouteFailure(e.message,extra), rateLimited: !!e.rateLimited };');
once('    const excludedKeys = await snapshotReceiptKeys();\n    if (library.epoch !== expectedEpoch) {','    const excludedKeys = await snapshotReceiptKeys();\n    const automaticRoute=getCfg("authorFolderEnabled")&&!(extra&&Object.prototype.hasOwnProperty.call(extra,"folderId")&&!extra.autoAuthorFolder);\n    if(!excludedKeys&&automaticRoute){btn.classList.remove("eagle-busy");preview.status("无法读取 Eagle 入库基线，未创建归档目录",5000);return;}\n    if (library.epoch !== expectedEpoch) {');
// Native camera is independent from original-media saves.
code=code.replaceAll('.eagle-bar-btn:not(.eagle-gear)', '.eagle-bar-btn:not(.eagle-gear):not(.eagle-native-snapshot)');
once('    const gear = el("button", "eagle-bar-btn eagle-gear", GEAR_SVG);','    wrap.appendChild(nativeSnapshotButton(article));\n    const gear = el("button", "eagle-bar-btn eagle-gear", GEAR_SVG);');
once('    if (!media || (!media.hasMedia && !hasQuote)) return;','    if (!media || (!media.hasMedia && !hasQuote && !nativeStatus(art))) return;');
once('    document.addEventListener("keydown", handleCollageShortcut, true);','    document.addEventListener("keydown", handleCollageShortcut, true);\n    nativeTrackSelection();');
once('  const CSS = `','  const CSS = `\n.eagle-native-toast{position:fixed;z-index:2147483000;bottom:22px;right:22px;display:flex;align-items:center;gap:12px;padding:8px 12px;border-radius:12px;background:#202327;color:#fff;font:13px/1.35 system-ui,sans-serif;max-width:min(480px,calc(100vw - 44px));box-shadow:0 2px 9px #0003}.eagle-native-toast-line{overflow-wrap:anywhere}.eagle-native-toast-open{font:inherit;border:0;padding:4px 7px;background:#fff;color:#202327;border-radius:6px;cursor:pointer;white-space:nowrap}.eagle-native-toast-error{background:#402b2b}');
once('    const work = (typeof navigator !== "undefined" && navigator.locks?.request)\n      ? navigator.locks.request("eagle-author-folder:" + key, task) : task();','    const work=EagleAdapter.lock("author",library.identity,rootId,handle,task);');
once('    const work=typeof navigator!=="undefined" && navigator.locks?.request\n      ? navigator.locks.request("eagle-quarter-folder:"+key,task) : task();','    const work=EagleAdapter.lock("archive",library.identity,parentId,quarter,task);');
once('    const work=typeof navigator!=="undefined" && navigator.locks?.request ? navigator.locks.request("eagle-grouped-author:"+rootId+":"+handle,task) : Promise.resolve().then(task);','    const work=EagleAdapter.lock("grouped",library.identity,rootId,handle,task);');
// Browser menu remains a single direct entry.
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
once("\n})();\n",'}).catch(()=>console.warn("[Eagle] native collector startup blocked; reload after granting permissions"));');
// The source metadata comment retains authorship; actual extension version
// is the manifest, not the separate stable userscript release.
fs.writeFileSync(path.join(dist,"collector.js"),code);
for(const f of ["manifest.json","policy.js","archive-lock.js","adapter.js","observer.js","background.js","options.html","options.js","migration.js"])
  fs.copyFileSync(path.join(src,f),path.join(dist,f));
fs.copyFileSync(path.join(root,"LICENSE"),path.join(dist,"LICENSE"));
fs.copyFileSync(path.join(src,"README.md"),path.join(dist,"README.md"));
fs.copyFileSync(path.join(src,"PARITY.md"),path.join(dist,"PARITY.md"));
fs.writeFileSync(path.join(dist,"ATTRIBUTION.txt"),"Derived from Save Twitter/X Media to Eagle (Frostleaf0929), MIT; see LICENSE.\nRSLN-creator fork. Independent preview; not an Eagle or X official extension.\nNo official Eagle extension code is included.\n");
console.log("Independent Firefox/Zen preview generated in "+dist);
