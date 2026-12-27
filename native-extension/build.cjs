#!/usr/bin/env node
/* Compose the unsigned native browsers’ previews from shared userscript code
 * and native-only modules. Public userscript installation stays independent. */
const fs=require("node:fs"),path=require("node:path");
const root=path.resolve(__dirname,".."),src=path.join(root,"native-extension");
const {values: args}=require("node:util").parseArgs({options:{edge:{type:"boolean"},"out-dir":{type:"string"}}});
const edge=args.edge===true;
const dist=args["out-dir"] ? path.resolve(args["out-dir"]) : path.join(src,edge?"dist-edge":"dist");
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
// Disclosed promoted-post hiding defaults ON; preserve explicit stored false.
// Start after isolated storage initializes, instead of ever falling back
// to X's localStorage. The document_start metadata observer buffers early data.
once('(function () {\n  "use strict";','EagleAdapter.ready.then(() => {\n  "use strict";\n  const GM_getValue=EagleAdapter.get,GM_setValue=EagleAdapter.set,GM_xmlhttpRequest=EagleAdapter.request;\n  const GM_info={script:{version:browser.runtime.getManifest().version}};');
once("  installNetworkHooks();","  // The MAIN observer is already collecting; drain only after all collector state is initialized.");
// Remove the redraw pipeline from the extension entirely. Keep the shared
// crop/receipt/transaction helper and original legacy userscript untouched.
section("  function snapshotRenderedRect(", "  async function submitVisibleSnapshot(", "");
section("  async function submitVisibleSnapshot(", "  /* =========================== 11. Settings", read(path.join(src,"native-snapshot-state.js"))+"\n"+read(path.join(src,"native-snapshot.js"))+"\n");
once('    document.addEventListener("keydown",handleSnapshotShortcut,true);\n    document.addEventListener("pointerover",noteSnapshotSelection,true);\n    document.addEventListener("focusin",noteSnapshotSelection,true);','');
// Ordinary auto-open must not create a page-DOM anchor containing a private Eagle ID.
section("  function openEagleItem(id) {", "  /* =========================== 10. Visible-post snapshot:", '  function openEagleItem(id){if(id)try{window.location.assign("eagle://item/"+encodeURIComponent(String(id)));}catch{}}\n\n');
// Construct text and fixed SVGs with DOM APIs, never interpret data as HTML.
section("  function el(tag, cls, html) {", "  function escapeHtml(s) {", `  function el(tag,cls,text){
    const e=document.createElement(tag);if(cls)e.className=cls;
    if(text!==undefined)e.textContent=String(text).replace(/&(?:amp|lt|gt|quot|#39);/g,v=>({"&amp;":"&","&lt;":"<","&gt;":">","&quot;":'"',"&#39;":"'"}[v]));
    return e;
  }
  function nativeAppendIcon(host,markup){
    const tags=new Set(["svg","g","path","circle","rect"]),attrs=new Set(["aria-hidden","class","cx","cy","d","fill","focusable","height","r","rx","stroke","stroke-dasharray","stroke-linecap","stroke-linejoin","stroke-width","viewBox","width","x","y"]);
    const parsed=new DOMParser().parseFromString(String(markup),"text/html");
    function copy(node){
      if(!tags.has(node.localName))return null;
      const e=document.createElementNS("http://www.w3.org/2000/svg",node.localName);
      for(const attr of node.attributes)if(attrs.has(attr.name)&&!/url\\s*\\(|javascript:|data:/i.test(attr.value))e.setAttribute(attr.name,attr.value);
      for(const child of node.children){const safe=copy(child);if(safe)e.append(safe);}return e;
    }
    for(const child of parsed.body.children){const safe=copy(child);if(safe)host.append(safe);}
  }
  function nativeIconElement(tag,cls,markup,label){const e=el(tag,cls);nativeAppendIcon(e,markup);if(label!==undefined)e.append(el("span",null,label));return e;}
  function nativePanelTitle(head,id,text,flex=false){nativeAppendIcon(head,HEAD_ICON);const title=el("span",null,text);title.id=id;if(flex)title.style.flex="1";head.append(title);}
`);
once("el(\"button\", \"eagle-bar-btn\", ICON_SVG)","nativeIconElement(\"button\",\"eagle-bar-btn\",ICON_SVG)");
once("el(\"button\", \"eagle-bar-btn eagle-gear\", GEAR_SVG)","nativeIconElement(\"button\",\"eagle-bar-btn eagle-gear\",GEAR_SVG)");
once("el(\"button\", \"eagle-media-action eagle-quote-save eagle-quote-fab\", QUOTE_SAVE_SVG + \"<span>\" + actionText(\"单独保存\", \"Save quote\") + \"</span>\")","nativeIconElement(\"button\",\"eagle-media-action eagle-quote-save eagle-quote-fab\",QUOTE_SAVE_SVG,actionText(\"单独保存\",\"Save quote\"))");
once("el(\"button\", \"eagle-media-action eagle-collage-fab\", COLLAGE_SVG + \"<span>\" + actionText(\"拼图\", \"Collage\") + \"</span>\")","nativeIconElement(\"button\",\"eagle-media-action eagle-collage-fab\",COLLAGE_SVG,actionText(\"拼图\",\"Collage\"))");
once("el(\"button\", \"eagle-tag-icon-btn\", TRASH_SVG + \"<span>管理</span>\")","nativeIconElement(\"button\",\"eagle-tag-icon-btn\",TRASH_SVG,\"管理\")");
once("head.innerHTML = HEAD_ICON + '<span id=\"eagle-collage-title\" style=\"flex:1\">拼接图片预览（' + models.length + \" 张）</span>\";","nativePanelTitle(head,\"eagle-collage-title\",\"拼接图片预览（\"+models.length+\" 张）\",true);");
once("head.innerHTML = HEAD_ICON + '<span id=\"eagle-settings-title\">收藏设置</span>';","nativePanelTitle(head,\"eagle-settings-title\",\"收藏设置\");");
once("head.innerHTML = HEAD_ICON + '<span id=\"eagle-cat-title\">保存到 Eagle（' + targets.length + \" 项）</span>\";","nativePanelTitle(head,\"eagle-cat-title\",\"保存到 Eagle（\"+targets.length+\" 项）\");");
once("item.innerHTML = segIcon(s.key) + '<span class=\"lbl\">' + s.label + \"</span>\";","nativeAppendIcon(item,segIcon(s.key));item.append(el(\"span\",\"lbl\",s.label));");
// Native capture has its own camera/menu/shortcut; settings is settings only.
once('    const snapshotBtn=el("button","eagle-btn ghost eagle-snapshot-action",actionText("保存本帖可见内容快照","Save visible post snapshot"));snapshotBtn.type="button";snapshotBtn.disabled=!article||!getStatusInfo(article)?.id;body.appendChild(snapshotBtn);\n','');
once('    snapshotBtn.addEventListener("click",()=>{close();saveVisibleSnapshot(article).catch(e=>log("快照失败",e?.message));});\n','');
// Both old and new typed names remain distinguishable from actual original PNGs.
once('/ \\d{4}-\\d\\d-\\d\\dT\\d\\d-\\d\\d-\\d\\d\\.\\d{3}Z 可见内容快照$/.test','/ \\d{4}-\\d\\d-\\d\\dT\\d\\d-\\d\\d-\\d\\d\\.\\d{3}Z (?:可见内容快照|原帖快照)$/.test');
once('+" 可见内容快照";','+" 原帖快照";');
once('/ \\d{4}-\\d\\d-\\d\\dT\\d\\d-\\d\\d-\\d\\d\\.\\d{3}Z 可见内容快照$/,""','/ \\d{4}-\\d\\d-\\d\\dT\\d\\d-\\d\\d-\\d\\d\\.\\d{3}Z (?:可见内容快照|原帖快照)$/,""');
once('    return { started: false, error: "Eagle 返回：" + JSON.stringify(r).slice(0, 120) };','    return { started: false, error: nativeRouteFailure("Eagle 返回：" + JSON.stringify(r).slice(0, 120),extra) };');
// Native screenshot reservation is durable before the attempt, but only
// this exact synchronous dispatch boundary marks an actual POST invoked.
once('    return apiPost("/api/item/addFromURL", payload);','    if(extra?.snapshot&&typeof extra.nativePostInvoked==="function"){if(library.epoch!==extra.libraryEpoch)throw Error("Eagle 库已切换，本项未提交");extra.nativePostInvoked();}\n    return apiPost("/api/item/addFromURL", payload);');
once('      return { started: false, error: e.message, rateLimited: !!e.rateLimited };','      return { started: false, error: nativeRouteFailure(e.message,extra), rateLimited: !!e.rateLimited };');
once('    const excludedKeys = await snapshotReceiptKeys();\n    if (library.epoch !== expectedEpoch) {','    const excludedKeys = await snapshotReceiptKeys();\n    const automaticRoute=getCfg("authorFolderEnabled")&&!(extra&&Object.prototype.hasOwnProperty.call(extra,"folderId")&&!extra.autoAuthorFolder);\n    if(!excludedKeys&&automaticRoute){btn.classList.remove("eagle-busy");preview.status("无法读取 Eagle 入库基线，未创建归档目录",5000,"failed");return;}\n    if (library.epoch !== expectedEpoch) {');
// Render settings/categories in the authenticated extension-origin modal.
// Private folder/tag/template/note values never render in the X document.
once('  function openSettingsPanel(article) {',read(path.join(src,"native-capture-toggle.js"))+"\n"+read(path.join(src,"native-private-ui.js"))+'\n  function openSettingsPanel(article){nativeOpenPrivateSettings();}\n  function nativePrivateSettingsPanel(article) {\n    if(!nativePrivatePage())return;');
once('  function openCategoryPanel(targets, article, onConfirm, previewName, snapshot) {','  function openCategoryPanel(targets, article, onConfirm, previewName, snapshot) {nativeOpenPrivateCategory(targets,article,onConfirm,previewName,snapshot);}\n  function nativePrivateCategoryPanel(targets, article, onConfirm, previewName, snapshot) {\n    if(!nativePrivatePage())return;');
once('    if (targets.length) body.appendChild(createMediaStrip(article, targets));','    if (targets.length && article) body.appendChild(createMediaStrip(article, targets));');
once('      const tg = collectTargets(article);','      const tg = article?collectTargets(article):[];');
once('    function close() {\n      setCfg("nameTemplate", tpl.value.trim() || DEFAULT_TEMPLATE);\n      mask.remove();','    async function close(commit=false) {\n      if(commit&&!rootReady()){cardFolders.open=true;updateRootHelp();rootSelect.focus();return;}\n      if(commit){if(getCfg("authorFolderEnabled")&&getCfg("authorRootId")!==rootSelect.value)setCfg("authorRootId",rootSelect.value);if(getCfg("nameTemplate")!==(tpl.value.trim()||DEFAULT_TEMPLATE))setCfg("nameTemplate", tpl.value.trim() || DEFAULT_TEMPLATE);}\n      if(!await nativeFinishSettings(commit))return;\n      mask.remove();');
once('    okBtn.addEventListener("click", close);','    okBtn.addEventListener("click", ev=>{if(ev.isTrusted)close(true);});');
once('    const rootSelect = choiceMap.authorRootId.select;\n    let rootChoiceLoading = false;','    const rootSelect = choiceMap.authorRootId.select;\n    const rootHelp=el("div","eagle-root-requirement");rootHelp.id="eagle-root-required";rootHelp.setAttribute("role","status");rootSelect.setAttribute("aria-describedby",rootHelp.id);rootSelect.closest(".eagle-row").after(rootHelp);\n    let validRootIds=new Set(),rootChoiceLoading=false;\n    function rootReady(){return !getCfg("authorFolderEnabled")||(!rootChoiceLoading&&validRootIds.has(rootSelect.value));}\n    function updateRootHelp(){const enabled=!!getCfg("authorFolderEnabled"),bad=enabled&&!rootReady();rootHelp.textContent=bad?(rootChoiceLoading?"正在读取 Eagle 根目录…":"请先选择归档根目录，或关闭按作者归档。"):"";rootHelp.hidden=!bad;rootSelect.setAttribute("aria-invalid",bad?"true":"false");}\n    rootSelect.addEventListener("change",updateRootHelp);');
once('      rootChoiceLoading = true;\n      try {\n        const list = await getFolders(true);','      rootChoiceLoading = true;validRootIds=new Set();updateRootHelp();\n      try {\n        const list = await getFolders(true);');
once('        for (const f of flattenFolders(list, 0)) {\n          const o = document.createElement("option");','        for (const f of flattenFolders(list, 0)) {\n          validRootIds.add(String(f.id));\n          const o = document.createElement("option");');
once('      } finally { rootChoiceLoading = false; }','      } finally { rootChoiceLoading = false; updateRootHelp(); }');
once('    if (getCfg("authorFolderEnabled")) refreshAuthorRootChoices();','    updateRootHelp();if (getCfg("authorFolderEnabled")) refreshAuthorRootChoices();');
once('"按作者归档", "新收藏按作者分类；手动选择优先。", () => refreshAuthorRootChoices()','"按作者归档", "开启后必须选择下方归档根目录；手动选择优先。", () => {updateRootHelp();if(getCfg("authorFolderEnabled"))refreshAuthorRootChoices();}');
once('    const hint = el("div", "hint", "更改会自动保存");','    const hint = el("div", "hint", "完成后保存");');
code=code.replaceAll('hint.textContent = "已保存"','hint.textContent = "待完成保存"');
once('      hint.textContent = "已恢复默认";','      updateRootHelp();hint.textContent = "已恢复默认，待完成";');

once('    function close() {\n      mask.remove();\n      document.removeEventListener("keydown", onKey, true);\n      document.removeEventListener("click", onDocClick);','    function close() {\n      nativeClosePrivateCategory();mask.remove();\n      document.removeEventListener("keydown", onKey, true);\n      document.removeEventListener("click", onDocClick);');
once('    ok.addEventListener("click", async () => {\n      const extra = {','    ok.addEventListener("click", async () => {\n      nativePrivateCategoryConfirmed=true;\n      const extra = {');
once('      close();\n      await onConfirm(extra);','      const review=Object.freeze({folderLabel:String(folderLabel.textContent||"").trim().slice(0,512)});\n      if(nativeFramedPage()){ok.disabled=true;await onConfirm(extra,review);return;}\n      close();\n      await onConfirm(extra,review);');
// Raw failures remain in the isolated collector until sent to browser chrome.
// Preserve original duplicate and rate-limit checks, then sanitize DOM tips.
once('    const reason = String(failed[0]?.error || "未知原因").replace(/\\s+/g, " ").trim().slice(0, 60);','    if(failed.length)nativeReportPrivateError(failed[0]?.error);\n    const reason = nativeSafeMediaFailure(failed[0]?.error);');
once('      setButtonTip(btn, failure);','      setButtonTip(btn, nativeSafeMediaFailure(failure));');
// Keep the legacy 3.7.4 source intact; extension-only UI/metadata repairs.
section("  let nativeTipStyle = null", "  function ensureTipBubble()", read(path.join(src,"native-tooltip.js"))+"\n");
section("  function readNativeButtonMetrics(", "  function applyButtonMetrics(", read(path.join(src,"native-metrics.js"))+"\n");
// Native-only 4.0.5 scope-bound floating actions and opt-in organization.
section("  function bindQuoteScope(", "  function ensureQuoteFab()", "  function bindQuoteScope(root) {if(root)quoteBoundScopes.add(root);}\n\n");
section("  function bindCollageTrigger(", "  function mainArticleFromNode(", read(path.join(src,"native-hover.js"))+"\n");
once("    if (!root || !root.isConnected) { hideQuoteFab(); return; }", "    if(!nativeFloatingAlive(\"quote\",root)){nativeFloatingDismiss();return;}");
once("    if (collagePointer) {\n      const hit = document.elementFromPoint(collagePointer.x,collagePointer.y);\n      if (hit && !collageFab.contains(hit) && !collageRegionContains(article,hit,collagePointer,container)) { hideCollageFab(); return; }\n    }", "    if(!nativeFloatingAlive(\"collage\",article)){nativeFloatingDismiss();return;}");
once("      const scope = quoteFabScope;\n      if (scope) {", "      if(!nativeFloatingClick(\"quote\",ev))return;\n      const scope = quoteFabScope;\n      if (scope) {");
once("      const article = collageFabArticle;\n      hideCollageFab();", "      if(!nativeFloatingClick(\"collage\",ev))return;\n      const article = collageFabArticle;\n      nativeFloatingDismiss();");
once("          if (removed) pruneBarObservers();", "          nativeFloatingMutation(records);\n          if (removed) pruneBarObservers();");
once("attributeFilter: [\"src\", \"data-testid\", \"data-promoted\", \"data-ad\", \"aria-label\"]", "attributeFilter: [\"src\", \"srcset\", \"href\", \"data-href\", \"data-testid\", \"data-promoted\", \"data-ad\", \"aria-label\"]");
once("      scheduleCollagePosition();\n      scheduleQuotePosition();\n    }, true);", "    }, true);");
once("      if (collageFab && collageFab.contains(ev.target)) return;\n      if (collageHoverArticle && !collageHoverArticle.contains(ev.target)) hideCollageFab();", "");
once("    authorTag: false,", "    authorTag: true,");
once("    authorGroupEnabled: true, // New author saves use A–Z / Others, not old direct folders.", "    authorGroupEnabled: false, // Explicit opt-in; stored choices remain authoritative.");
once("    authorQuarterEnabled: true, // Applies only when the user enables author routing.", "    authorQuarterEnabled: false, // Explicit opt-in; stored choices remain authoritative.");
once("    quoteFab.addEventListener(\"pointerenter\", () => clearTimeout(quoteHideTimer));\n    quoteFab.addEventListener(\"pointerleave\", () => scheduleHideQuote(160));\n    quoteFab.addEventListener(\"focusout\", (ev) => {\n      if (quoteFab.classList.contains(\"show\") && !quoteFab.contains(ev.relatedTarget) && !quoteFabScope?.root?.contains(ev.relatedTarget)) scheduleHideQuote(160);\n    });\n", "");
once("    collageFab.addEventListener(\"pointerenter\", (ev) => {\n      collagePointer = {x:ev.clientX,y:ev.clientY};\n    });\n    collageFab.addEventListener(\"pointerleave\", (ev) => {\n      if (!collageFabContainer?.contains(ev.relatedTarget)) hideCollageFab();\n    });\n", "");
// Native-only 4.0.3 presentation, without editing the stable userscript.
section("  function placeSavePreview(", "  function scheduleSavePreviewPosition(", read(path.join(src,"native-presentation.js"))+"\n");
once('    const card1 = section("capture", "浏览与收藏", true);\n    const cardAppearance = section("display", "界面与通知");\n    const cardFolders = section("organize", "归档与标签");\n    const card2 = section("names", "命名与备注");','    const card1 = section("capture", "浏览收藏");\n    const cardAppearance = card1;\n    const cardFolders = section("organize", "通知归档");\n    const card2 = section("names", "标签命名");\n    const cardNotes = section("notes", "原文备注");');
once('    addChoice(cardAppearance, "notificationMode",','    addChoice(cardFolders, "notificationMode",');
once('if (!customNotice()) { hideSavePreview(0); hideButtonTip(); }','if (!customNotice()) { hideSavePreview(0); hideButtonTip(); nativeClearToast(); }');
once('    addSwitch(card1, "autoOpen",','    addSwitch(cardFolders, "autoOpen",');
once('    addSwitch(cardFolders, "authorTag",','    addSwitch(card2, "authorTag",');
once('    addSwitch(card2, "originalAndTranslation",','    addSwitch(cardNotes, "originalAndTranslation",');
once('      refreshPromotedVisibility();\n      applyPanelTheme(panel);','      refreshPromotedVisibility();\n      nativeApplyCameraSetting();\n      applyPanelTheme(panel);');
once('      document.body.appendChild(savePreviewEl);','      document.body.appendChild(savePreviewEl);\n      savePreviewEl.addEventListener("transitionend",ev=>{if(ev.propertyName==="opacity")nativePositionNotices();});');
section("  function showSavePreview(", "  function hideSavePreview(", read(path.join(src,"native-inline-preview.js"))+"\n"+read(path.join(src,"native-preview.js"))+"\n");
once('          model.el = img;\n          break;','          model.el = img;\n          if(img.complete&&img.naturalWidth>0&&img.naturalHeight>0)break;');
once('  function syncButton(btn, article) {','  function syncButton(btn, article) {\n    nativeSyncButton(btn,article);\n    if(btn&&!btn.classList.contains("eagle-busy")&&!btn.classList.contains("eagle-pending")){const error=nativeLastMediaError(article);if(error)setButtonTip(btn,error);}\n  }\n  function nativeSyncButton(btn, article) {');
section("  function beginSavePreview(","  function makeBarButton(","  function beginSavePreview(anchor,article,targets,label,ownerValid){return nativeBeginOwnedPreview(anchor,article,targets,label,ownerValid); }\n\n");
once('        const result = await submitOne(plan.url, plan.name, { ...routed, mediaSource: plan.sourceStatus, mediaTarget: plan, libraryEpoch: expectedEpoch }, article);','        const result = await submitOne(plan.url, plan.name, { ...routed, mediaSource: plan.sourceStatus, mediaTarget: plan, libraryEpoch: expectedEpoch }, article);\n        if(result.started)preview.started?.();');
// The native gesture has one owner; do not patch its post-await guards as strings.
section("  async function handleClick(btn, article) {", "  async function doSaveAll(", read(path.join(src,"native-media-click.js"))+"\n");
once('  async function doSaveAll(btn, media, article, extra, preventResave, preview, expectedEpoch = library.epoch) {','  async function doSaveAll(btn, media, article, extra, preventResave, preview, expectedEpoch,clickRecord) {\n    if(!nativeMediaClickStill(clickRecord))return nativeMediaClickAbort(btn,preview);');
once('      await ensureCurrentLibrary();\n      if (!library.loaded) await loadLibraryIndex();\n      if (extra && Object.prototype.hasOwnProperty.call(extra, "folderId")) { await refreshLibrary(100); await revalidateCachedCandidates(article, media); }','      await ensureCurrentLibrary();if(!nativeMediaClickStill(clickRecord))return nativeMediaClickAbort(btn,preview);\n      if(!library.loaded){await loadLibraryIndex();if(!nativeMediaClickStill(clickRecord))return nativeMediaClickAbort(btn,preview);}\n      if(extra&&Object.prototype.hasOwnProperty.call(extra,"folderId")){await refreshLibrary(100);if(!nativeMediaClickStill(clickRecord))return nativeMediaClickAbort(btn,preview);await revalidateCachedCandidates(article,media);if(!nativeMediaClickStill(clickRecord))return nativeMediaClickAbort(btn,preview);}');
once('    } catch (e) {}\n    if (library.epoch !== expectedEpoch) { btn.classList.remove("eagle-busy"); preview.status("Eagle 库已切换，请重新选择后保存", 3000); return; }','    } catch (e) {}\n    if(!nativeMediaClickStill(clickRecord))return nativeMediaClickAbort(btn,preview);\n    if (library.epoch !== expectedEpoch) { btn.classList.remove("eagle-busy"); preview.status("Eagle 库已切换，请重新选择后保存", 3000); return; }');
once('    const saveStatus = getStatusInfo(article);\n    const excludedKeys = await snapshotReceiptKeys();','    const saveStatus=clickRecord.status;\n    const excludedKeys=await snapshotReceiptKeys();if(!nativeMediaClickStill(clickRecord))return nativeMediaClickAbort(btn,preview);');
once('    const art = article || null;\n    extra = await prepareSaveExtra(extra, art);','    const art=article||null;\n    if(extra?.nativeMediaClick&&!nativeMediaClickStill(extra.nativeMediaClick))throw Error("原帖或 Eagle 库已变化，未提交");\n    extra=await prepareSaveExtra(extra,art);if(extra?.nativeMediaClick&&!nativeMediaClickStill(extra.nativeMediaClick))throw Error("原帖或 Eagle 库已变化，未提交");');
once('    return apiPost("/api/item/addFromURL", payload);','    if(extra?.nativeMediaClick&&!nativeMediaClickStill(extra.nativeMediaClick))throw Error("原帖或 Eagle 库已变化，未提交");\n    return apiPost("/api/item/addFromURL", payload);');
once('      const plan = plans[i];\n      const exactExisting =','      if(!nativeMediaClickStill(clickRecord)){for(const unsubmitted of plans.slice(i))results.push({...unsubmitted,item:null,paused:true,error:"原帖或 Eagle 库已变化，未提交"});break;}\n      const plan = plans[i];\n      const exactExisting =');
once('        const routed = await routedBySource.get(sourceKey);\n        const result = await submitOne(plan.url, plan.name, { ...routed, mediaSource: plan.sourceStatus, mediaTarget: plan, libraryEpoch: expectedEpoch }, article);','        const routed=await routedBySource.get(sourceKey);if(!nativeMediaClickStill(clickRecord)){for(const unsubmitted of plans.slice(i))results.push({...unsubmitted,item:null,paused:true,error:"原帖或 Eagle 库已变化，未提交"});break;}\n        const result=await submitOne(plan.url,plan.name,{...routed,mediaSource:plan.sourceStatus,mediaTarget:plan,libraryEpoch:expectedEpoch,nativeMediaClick:clickRecord},article);');
once('    if (getCfg("likeOnSave") && accepted) likeOutcome = likeCurrentPost(article);','    if (getCfg("likeOnSave")&&accepted&&nativeMediaClickStill(clickRecord))likeOutcome=likeCurrentPost(article);');
// Preview decoded, exact owned poster/frame only; never a remote URL request.
once('    const owned = (node) => !isInQuotedTweet(node, article) && !isInForeignStatusCard(node, article, ownId);\n    try {\n      if (model.type === "image") {','    const owned = (node) => !isInQuotedTweet(node, article) && !isInForeignStatusCard(node, article, ownId);\n    if(target.previewOnly){const n=target.previewNode;if(n&&article.contains(n)&&owned(n)&&nativeVisibleVideoHint(n)){model.el=n;model.thumb=n.getAttribute("poster")||n.currentSrc||n.getAttribute("src")||"";}return model;}\n    try {\n      if (model.type === "image") {');
once('        const want = mediaIdOf(target.url);\n        for (const video of article.querySelectorAll("video")) {','        const want=nativeVideoAssetId(target.url),posterId=nativeVideoAssetId(target.poster);\n        const posterImg=Array.from(article.querySelectorAll("img")).find(img=>owned(img)&&nativeVisibleVideoHint(img)&&img.complete&&img.naturalWidth>0&&[want,posterId].filter(Boolean).includes(nativeVideoAssetId(img.currentSrc||img.getAttribute("src"))));\n        if(posterImg){model.thumb=posterImg.currentSrc||posterImg.getAttribute("src");model.el=posterImg;return model;}\n        for (const video of article.querySelectorAll("video")) {');
once('          const id = mediaIdOf(poster) || mediaIdOf(video.currentSrc || video.getAttribute("src") || "");\n          if (want && id && id !== want) continue;','          const ids=nativeVideoIds(video,owned);\n          if(![...ids].some(id=>id===want||id===posterId))continue;');
// Preserve the actual outstanding count in the accessible/tooltip reason;
// never imply that the two resolved items exhaust a partially known album.
once('  function waitingTitle(media) { return media?.pendingSource ? actionText("等待原始素材来源", "Waiting for original media source") : WAITING_TITLE; }','  function waitingTitle(media) { const reason=media?.pendingSource ? actionText("等待原始素材来源", "Waiting for original media source") : WAITING_TITLE; return media?.pending>0 ? actionText(media.pending+" 项 · ",media.pending+" pending · ")+reason : reason; }');
// Only explicit confirmed-asset callbacks get the check, never an accepted
// request or a string that happens to contain the word "saved".
once('      preview.status("已存在于 Eagle（未重复下载）", 1200);','      preview.status(media.pending ? waitingTitle(media) : "已存在于 Eagle（未重复下载）", media.pending ? 2500 : 1200, media.pending ? "failed" : "duplicate");');
const libraryChanged='preview.status("Eagle 库已切换，请重新选择后保存", 3000)';
if((code.split(libraryChanged).length-1)!==2)throw Error("Library receipt status anchor changed");
code=code.replaceAll(libraryChanged,'preview.status("Eagle 库已切换，请重新选择后保存", 3000,"failed")');
once('      preview.status(failure || "");','      preview.status(failure ? failure+"；其余仍待 Eagle 确认" : "",undefined,failure?"failed":"pending");');
once('        preview.status(failure ? "部分已保存；" + failure : resolved.every((entry) => entry.existing) && !okItems.length ? "已存在于 Eagle（未新增）" : "已保存到 Eagle", failure ? 4500 : 1800);','        nativeMediaTerminal(preview,[...results.filter(r=>r.item),...resolved],total,media,failure,expectedEpoch);');
once('        preview.status("Eagle 尚未确认，请到 Eagle 查看" + (failure ? "；" + failure : ""), 6000);','        preview.status("Eagle 尚未确认，请到 Eagle 查看" + (failure ? "；" + failure : ""), 6000,"failed");');
once('      preview.status(failure, 3200);','      nativeMediaTerminal(preview,results,total,media,failure,expectedEpoch);');
once('      preview.status(allExisting ? "已存在于 Eagle（未重复下载）" : skipped ? skipped + " 项已存在 · 其余已保存到 Eagle" : "已保存到 Eagle", 1800);','      nativeMediaTerminal(preview,results,total,media,"",expectedEpoch);');
once('  function collageTerminal(preview,text,failed = false) {\n    preview?.status(text,failed ? 4500 : 1800);','  function collageTerminal(preview,text,failed = false,state=failed?"failed":"pending") {\n    if(failed){nativeReportPrivateError(text);text=nativeSafeMediaFailure(text);}\n    preview?.status(text,failed ? 4500 : 1800,state);');
for(const needle of ['setButtonTip(btn,text); setTimeout(()=>{if(uiAllowed())','setButtonTip(btn,text); setTimeout(()=>{if(live())'])once(needle,needle.replace('setButtonTip(btn,text)','setButtonTip(btn,nativeSafeMediaFailure(text))'));
once('    status.textContent = text;\n    status.classList.toggle("show-error",','    status.replaceChildren(el("span","eagle-sp-announcement"));status.firstChild.textContent=text;\n    const mark=el("span","eagle-collage-failure-mark","×");mark.setAttribute("aria-hidden","true");status.append(mark);status.title=text;\n    status.classList.toggle("show-error",');
once('    const done = (text, failed) => {\n      pendingCollageIds.delete(key); collageTerminal(preview,text,failed);','    const done = (text, failed,state=failed?"failed":"pending") => {\n      pendingCollageIds.delete(key); collageTerminal(preview,text,failed,state);');
once('        done("拼图已保存到 Eagle",false);','        if(items.length!==1||!items[0]?.item?.id||items[0].error){done("拼图状态未确认，请到 Eagle 查看",true);return;}\n        done(items[0].existing?"拼图已存在于 Eagle（未新增）":"拼图已保存到 Eagle",false,items[0].existing?"duplicate":"confirmed");');
once('      savePreviewSeq++;\n    };\n    if (delay > 0) savePreviewTimer','      savePreviewSeq++;\n      nativeResetPreviewAnchor();nativePositionNotices();\n    };\n    if (delay > 0) savePreviewTimer');
once('    if (status.classList.contains("show-error")) collageResultTimer = setTimeout(()=>status.classList.remove("show-error"),4500);','    nativePositionNotices();\n    if (status.classList.contains("show-error")) {hideButtonTip();collageResultTimer = setTimeout(()=>{status.classList.remove("show-error");nativePositionNotices();},4500);}');
section('  function collageTerminal(preview,text,failed = false,state=failed?"failed":"pending") {','  function sameCollagePost(article, referenceId) {','  function collageTerminal(preview,text,failed=false,state=failed?"failed":"pending"){if(failed){nativeReportPrivateError(text);text=nativeSafeMediaFailure(text);}return preview?.status(text,failed?2500:1200,state);}\n');
once('    const preview = activePreview || beginSavePreview(anchor, article, [target], "", extra?.referenceId ? uiAllowed : undefined);','    const preview=activePreview||beginSavePreview(anchor,article,[target],"",extra?.referenceId?uiAllowed:undefined);preview.derived?.(target);preview.started?.();');
once('      const preview=beginSavePreview(anchor,live()?article:null,ordered.map(model=>model.target),"",live);','      const preview=beginSavePreview(anchor,live()?article:null,ordered.map(model=>model.target),"",live);preview.started?.();');
once('        const target={type:"image",url:result.dataUrl,sourceStatus:singleSource,derivedSources:derived};','        const target={type:"image",url:result.dataUrl,sourceStatus:singleSource,derivedSources:derived,previewThumb:result.previewThumb,previewWidth:result.width,previewHeight:result.height};preview.derived?.(target);');
once('    if (/^data:image\\//i.test(target.url || "")) { model.thumb = target.url; return model; }','    if (/^data:image\\//i.test(target.url || "")) { model.thumb=target.previewThumb||"";return model; }');
// A complete exact-source V2 baseline precedes the existing V1 write.
// An unsupported read never changes the write path or existing receipt logic.
once('    const routedBySource = new Map();','    await nativePrepareExactReceipt(plans,saveStatus,excludedKeys,expectedEpoch);\n    if(!nativeMediaClickStill(clickRecord))return nativeMediaClickAbort(btn,preview);\n    const routedBySource = new Map();');
// A very large Edge import can be accepted without a verified receipt.
// Never present acceptance as saved, and do not encourage a duplicate write.
once('      const timedOut = () => done("拼图状态未确认，请到 Eagle 查看",true);','      const timedOut=()=>done(typeof EaglePlatform!=="undefined"&&EaglePlatform.chromium&&target.url.length>64*1024*1024?"超大拼图已受理，入库未确认；请先查看 Eagle，勿重复提交":"拼图状态未确认，请到 Eagle 查看",true);');
// Native camera is independent from original-media saves.
code=code.replaceAll('.eagle-bar-btn:not(.eagle-gear)', '.eagle-bar-btn:not(.eagle-gear):not(.eagle-native-snapshot)');
once('      syncButton(wrap.querySelector(".eagle-bar-btn:not(.eagle-gear):not(.eagle-native-snapshot)"), art);','      syncButton(wrap.querySelector(".eagle-bar-btn:not(.eagle-gear):not(.eagle-native-snapshot)"), art);nativeSyncScreenshot(art,wrap.querySelector(".eagle-native-snapshot"));');
// A text-only article already has camera/settings; reuse it rather than reinjecting on every scan.
once('    if (saveButton) { syncButton(saveButton, art); return; }','    if (saveButton) { syncButton(saveButton, art);nativeSyncScreenshot(art,existing.querySelector(".eagle-native-snapshot"));return; }\n    if(existing?.querySelector(".eagle-native-snapshot"))nativeSyncScreenshot(art,existing.querySelector(".eagle-native-snapshot"));');
once('    syncButton(wrap.querySelector(".eagle-bar-btn:not(.eagle-gear):not(.eagle-native-snapshot)"), art);\n  }','    syncButton(wrap.querySelector(".eagle-bar-btn:not(.eagle-gear):not(.eagle-native-snapshot)"), art);nativeSyncScreenshot(art,wrap.querySelector(".eagle-native-snapshot"));\n  }');
once('    catchVideo: true,','    showNativeScreenshotIcon: true,\n    catchVideo: true,');
once('    addSwitch(card1, "hidePromoted",','    addSwitch(card1, "showNativeScreenshotIcon", "显示原帖截图按钮", "仅隐藏帖尾相机图标；右键原帖截图、媒体收藏、引用保存和拼图仍可用。", nativeApplyCameraSetting);\n    nativeAddCapturePermissionSwitch(card1);\n    addSwitch(card1, "hidePromoted",');
once('    injectCSS();\n    loadLibraryIndex();','    injectCSS();\n    nativeApplyCameraSetting();\n    browser.storage.onChanged.addListener((changes,area)=>{if(area==="local"&&changes.showNativeScreenshotIcon)nativeApplyCameraSetting();});\n    loadLibraryIndex();');
once('  function makeBarButton(article, hasMedia) {','  function nativeApplyCameraSetting(){document.documentElement.classList.toggle("eagle-hide-native-camera",!getCfg("showNativeScreenshotIcon"));hideButtonTip();refreshOwnedMetrics();}\n  function makeBarButton(article, hasMedia) {');
once('.eagle-bar-wrap[data-eagle-flow="flex"]{ display:contents; }','.eagle-bar-wrap[data-eagle-flow="flex"]{ display:inline-flex; gap:var(--eagle-tail-gap,0px); }\n.eagle-hide-native-camera .eagle-native-snapshot{display:none!important;}');
once('.eagle-bar-wrap[data-eagle-packed] > .eagle-bar-btn:first-child{ margin-inline-start:var(--eagle-leading,0px); }','.eagle-bar-wrap[data-eagle-packed]{ margin-inline-start:var(--eagle-leading,0px); }');
once('      "--eagle-icon": m.icon, "--eagle-leading": m.leading,','      "--eagle-icon": m.icon, "--eagle-leading": m.leading, "--eagle-tail-gap": m.gap,');
once('    if (m.fg) wrap.style.setProperty("--eagle-native-fg", m.fg);','    if (m.fg) wrap.style.setProperty("--eagle-native-fg", m.fg);\n    if(m.hoverBg)wrap.style.setProperty("--eagle-native-hover-bg",m.hoverBg);');
once('  padding:4px 9px;\n  border-radius:999px;', '  padding:3px 8px;\n  border-radius:999px;');
once('min-height:22px;\n  padding:3px 8px;','min-height:19px;\n  padding:3px 8px;');
once('  font-size:12px;\n  line-height:1.4;\n  white-space:normal;', '  font-size:11px;\n  line-height:1.3;\n  white-space:normal;');
once('    bubble.style.top = Math.round(edge + 2 + br.height <= innerHeight - 2 ? edge + 2 : Math.max(2, r.top - (Math.max(r.height, ring) - r.height) / 2 - br.height - 2)) + "px";','    const gap=nativeTipGap;\n    bubble.style.top = Math.round(edge + gap + br.height <= innerHeight - 2 ? edge + gap : Math.max(2, r.top - (Math.max(r.height, ring) - r.height) / 2 - br.height - gap)) + "px";');
once('    bubble.style.top = Math.round(edge + gap + br.height <= innerHeight - 2 ? edge + gap : Math.max(2, r.top - (Math.max(r.height, ring) - r.height) / 2 - br.height - gap)) + "px";','    const down=edge+gap,up=r.top-(Math.max(r.height,ring)-r.height)/2-br.height-gap;\n    const positions=[down,up].filter(top=>top>=2&&top+br.height<=innerHeight-2&&!nativeNoticeCollision(left,top,br.width,br.height));\n    if(!positions.length){bubble.classList.remove("show");return false;}\n    bubble.style.top=Math.round(positions[0])+"px";');
// Only collage original-image reads opt into the bounded streaming Blob
// channel; normal Eagle API responses keep their existing 32 MiB limit.
const collageBlobStart=code.indexOf("  function loadImageBlob("),collageBlobEnd=code.indexOf("  async function decodeImageBlob(",collageBlobStart);
if(collageBlobStart<0||collageBlobEnd<=collageBlobStart)throw Error("Collage Blob anchor missing");
let nativeBlobSource=code.slice(collageBlobStart,collageBlobEnd);
function blobOnce(from,to){
  if(!nativeBlobSource.includes(from)||nativeBlobSource.indexOf(from)!==nativeBlobSource.lastIndexOf(from))throw Error("Missing native Blob anchor "+from);
  nativeBlobSource=nativeBlobSource.replace(from,()=>to);
}
blobOnce('responseType: "arraybuffer"','responseType: "blob"');
blobOnce('if (!data || !data.byteLength) throw new Error("图片响应为空");\n                report(data.byteLength);\n                if (!settled) finish(null, new Blob([data]));','if(!(data instanceof Blob)||!data.size)throw new Error("图片响应为空");\n                report(data.size);\n                if(!settled)finish(null,data);');
blobOnce('onerror: () => finish(new Error("图片下载失败"))','onerror: event => finish(new Error(event?.code==="image-size"?"单张原图超过 128 MiB，请单独保存原图":event?.code==="image-busy"?"原图下载正在进行，请稍后重试":event?.code==="image-stream"?"原图数据传输未完成，请重试":"图片下载失败"))');
code=code.slice(0,collageBlobStart)+nativeBlobSource+code.slice(collageBlobEnd);
// Asynchronously encode the same lossless PNG and release its render surface before base64.
once("  async function composeCollage(models,",read(path.join(src,"native-collage-encode.js"))+"\n  async function composeCollage(models,");
once("      // Yield before synchronous PNG encoding so the phase can be painted.\n      await new Promise((resolve) => setTimeout(resolve, 0));\n      const dataUrl = canvas.toDataURL(\"image/png\");\n      if (!/^data:image\\/png;base64,/.test(dataUrl)) throw new Error(\"PNG 导出失败\");\n      return { dataUrl: dataUrl, width: canvas.width, height: canvas.height };\n","      return await nativeEncodeCollagePNG(canvas);\n");
// Native receipt wait shares only already completed, epoch-bound recent-page
// reads. It does not add a poll or treat HTTP acceptance as a receipt.
once("  async function confirmAll(results, statusInfo, excludedKeys) {", read(path.join(src,"native-receipt-wake.js"))+"\n"+read(path.join(src,"native-v2-receipts.js"))+"\n  async function confirmAll(results, statusInfo, excludedKeys) {");
// Coalesce receipt-map persistence only; all exact matching and live claims remain immediate.
once('    setCfg("assetReceipts", Array.from(map.entries()));','    nativeScheduleReceiptStorage(map);');
once("    while (excludedKeys) {\n      const recent = (await refreshLibrary(100)) || [];", "    let observed=null,earlyUsed=false,regularAt=0;\n    while (excludedKeys) {\n      const targeted=observed?null:await nativeReadExactReceipt(entries,statusId,excludedKeys);\n      const recent=observed??targeted??(await refreshLibrary(100))??[];observed=null;");
once("      const available = (it) => !excludedKeys.has(itemKeyOf(it, normalizeNameKey(it.name)));","      const available=it=>{const key=itemKeyOf(it,normalizeNameKey(it.name));return !excludedKeys.has(key)&&!nativeReceiptClaimed(key);};");
once("      entry.item = it;\n      excludedKeys.add(itemKeyOf(it, normalizeNameKey(it.name)));", "      entry.item=it;\n      const receiptKey=itemKeyOf(it,normalizeNameKey(it.name));excludedKeys.add(receiptKey);nativeRecordReceiptClaim(receiptKey);");
once("      await sleep(CONFIRM_INTERVAL_MS);","      let interval=CONFIRM_INTERVAL_MS;\n      if(excludedKeys.nativeExact?.active&&!earlyUsed){earlyUsed=true;regularAt=Date.now()+CONFIRM_INTERVAL_MS;interval=950;}\n      else if(regularAt){interval=Math.max(0,regularAt-Date.now());regularAt=0;}\n      observed=await nativeAwaitRecent(expectedEpoch,Math.min(interval,Math.max(0,deadline-Date.now())));");
once("        resolvePendingSaveGroups(arr.slice(0, 100));\n        library.nextPage = 1;","        resolvePendingSaveGroups(arr.slice(0, 100));\n        nativePublishRecent(arr,library.epoch);\n        library.nextPage = 1;");
once("        resolvePendingSaveGroups(arr.slice(0, 100));\n        library.lastRefresh = Date.now();","        resolvePendingSaveGroups(arr.slice(0, 100));\n        nativePublishRecent(arr,library.epoch);\n        library.lastRefresh = Date.now();");
once("        return group.excludedKeys !== null && !group.excludedKeys.has(key) && !pendingClaimedItemKeys.has(key);","        return group.excludedKeys!==null&&!group.excludedKeys.has(key)&&!pendingClaimedItemKeys.has(key)&&!nativeReceiptClaimed(key);");
once("        pendingClaimedItemKeys.add(key);","        pendingClaimedItemKeys.add(key);nativeRecordReceiptClaim(key);");
section("  function collectMedia(article) {", "  function collectTargets(article) {", read(path.join(src,"native-video-exact.js"))+"\n"+read(path.join(src,"native-video-lazy.js"))+"\n"+read(path.join(src,"native-video-resolution.js"))+"\n");
section("  function queueArticleNode(", "  function processPendingArticles(", read(path.join(src,"native-incremental-scan.js"))+"\n");
once('    const gear = nativeIconElement("button","eagle-bar-btn eagle-gear",GEAR_SVG);','    wrap.appendChild(nativeSnapshotButton(article));\n    const gear = nativeIconElement("button","eagle-bar-btn eagle-gear",GEAR_SVG);');
once('    if (!media || (!media.hasMedia && !hasQuote)) return;','    if (!media || (!media.hasMedia && !hasQuote && !nativeStatus(art))) return;');
once('    document.addEventListener("keydown", handleCollageShortcut, true);','    document.addEventListener("keydown", handleCollageShortcut, true);\n    nativeTrackSelection();\n    nativeInstallFloatingActions();');
once('    const work = (typeof navigator !== "undefined" && navigator.locks?.request)\n      ? navigator.locks.request("eagle-author-folder:" + key, task) : task();','    const work=EagleAdapter.lock("author",library.identity,rootId,handle,task);');
once('    const work=typeof navigator!=="undefined" && navigator.locks?.request\n      ? navigator.locks.request("eagle-quarter-folder:"+key,task) : task();','    const work=EagleAdapter.lock("archive",library.identity,parentId,quarter,task);');
once('    const work=typeof navigator!=="undefined" && navigator.locks?.request ? navigator.locks.request("eagle-grouped-author:"+rootId+":"+handle,task) : Promise.resolve().then(task);','    const work=EagleAdapter.lock("grouped",library.identity,rootId,handle,task);');
once('\n`;\n\n  function injectCSS() {','\n'+read(path.join(src,"native-presentation.css"))+'\n`;\n\n  function injectCSS() {');
// Group only new authors by a verified @handle; use only the
// new target group and preserve existing folders elsewhere untouched.
section("  const PINYIN_BOUNDARY", "  function folderAtId(", '  function authorInitialGroup(profile){const handle=validHandle(profile?.handle).replace(/^_+/,"");if(/^[A-Za-z]/.test(handle))return handle[0].toUpperCase();return /^[0-9]/.test(handle)?"0-9":ARCHIVE_OTHERS;}\n');
once('/^(?:[A-Z]|Others|\\d{4}-Q[1-4]|未知发布日期)$/.test(quarter)','/^(?:[A-Z]|0-9|Others|\\d{4}-Q[1-4]|未知发布日期)$/.test(quarter)');
once('  async function ensureGroupedAuthorFolder(rootId,profile,epoch) {','  async function ensureGroupedAuthorFolder(rootId,profile,epoch,withGroup=true) {');
once('    const key=rootId+":"+handle+":"+epoch;\n    if(groupedAuthorJobs.has(key))','    const key=rootId+":"+handle+":"+epoch+":"+(withGroup?"group":"flat");\n    if(groupedAuthorJobs.has(key))');

once("      const groups=root.children.filter(f=>/^(?:[A-Z]|Others)$/.test(String(f.name||\"\"))&&Array.isArray(f.children));\n      const matches=groups.filter(f=>authorChild(f,handle));\n      if(matches.length>1)throw new Error(\"多个分组中已有同一作者，请手动选择\");\n      const parent=matches[0]?.id || await ensureArchiveChild(rootId,authorInitialGroup(profile),epoch);\n      return ensureAuthorFolder(parent,profile,epoch);","      const parent=withGroup?await ensureArchiveChild(rootId,authorInitialGroup(profile),epoch):rootId;\n      return ensureAuthorFolder(parent,profile,epoch);");
once('    if ((withQuarter||withGroup)&&extra?.libraryEpoch===undefined) await ensureCurrentLibrary();','    if (extra?.libraryEpoch===undefined) await ensureCurrentLibrary();');
once('    const folderId=withGroup ? await ensureGroupedAuthorFolder(rootId,profile,epoch) : await ensureAuthorFolder(rootId,profile,withQuarter||extra?.collage||extra?.snapshot?epoch:undefined);','    const folderId=await ensureGroupedAuthorFolder(rootId,profile,epoch,withGroup);');
once("    addSwitch(cardFolders, \"authorGroupEnabled\", \"按作者首字母分组\", \"根目录下 A–Z / Others；重名用 @用户名 区分，不移动旧收藏。\");","    addSwitch(cardFolders, \"authorGroupEnabled\", \"按作者账号首字母分组\", \"按 @用户名（忽略前置下划线）分 A–Z / 0-9 / Others；仅在目标目录内复用，不扫描或移动旧收藏。\");");
// Browser menu remains a single direct entry.
once('if (preview.current()) hideSavePreview(0);','preview.cancel?.();');
// Browser-owned settings switch autosaves only validated root pair; Done closes.
once('rootSelect.addEventListener("change",updateRootHelp);','rootSelect.addEventListener("change",()=>{updateRootHelp();if(nativeSettingsAutosave())EagleAdapter.commitArchive(rootReady());});');
once('} finally { rootChoiceLoading = false; updateRootHelp(); }','} finally { rootChoiceLoading = false; updateRootHelp();if(nativeSettingsAutosave())EagleAdapter.commitArchive(rootReady()); }');
once('() => {updateRootHelp();if(getCfg("authorFolderEnabled"))refreshAuthorRootChoices();}','() => {updateRootHelp();if(nativeSettingsAutosave())EagleAdapter.commitArchive(rootReady());if(getCfg("authorFolderEnabled"))refreshAuthorRootChoices();}');
once('if(commit&&!rootReady()){','if(commit&&!nativeSettingsAutosave()&&!rootReady()){');
once('if(commit){if(getCfg("authorFolderEnabled")','if(commit&&!nativeSettingsAutosave()){if(getCfg("authorFolderEnabled")');
once('updateRootHelp();hint.textContent = "已恢复默认，待完成";','updateRootHelp();if(nativeSettingsAutosave())EagleAdapter.commitArchive(rootReady());hint.textContent = nativeSettingsAutosave()?"保存中…":"已恢复默认，待完成";');
code=code.replaceAll('hint.textContent = "待完成保存"','hint.textContent = nativeSettingsAutosave()?"保存中…":"待完成保存"').replace('el("div", "hint", "完成后保存")','el("div", "hint", nativeSettingsAutosave()?"自动保存":"完成后保存")');
once('    if (!article) return model;\n    const ownId = (getStatusInfo(article) || {}).id || "";','    if (!article) return model;\n    const ownId = (getStatusInfo(article) || {}).id || "";\n    if(target.gated||model.type==="video"&&nativePendingVideoGated(article,getStatusInfo(article))){model.gated=true;return model;}');
once('function appendCachedPreview(parent, model) {','function appendCachedPreview(parent, model) {\n    if(model.gated)return false;');
// Only an explicitly observed poster for this selected video may be used.
once('model.el=n;model.thumb=n.getAttribute("poster")||n.currentSrc||n.getAttribute("src")||"";}return model;','model.el=n;model.thumb=n.getAttribute("poster")||n.currentSrc||n.getAttribute("src")||"";}model.poster=model.el?(target.previewPoster||n?.getAttribute?.("poster")||(n?.tagName==="IMG"?(n.currentSrc||n.getAttribute("src")):"")||""):"";return model;');
once('const want=nativeVideoAssetId(target.url),posterId=nativeVideoAssetId(target.poster);','const want=nativeVideoAssetId(target.url),posterId=nativeVideoAssetId(target.poster);model.poster=target.poster||"";');
once('    // Only generated in-memory collage data is safe to display by URL here.','    // Reuse the exact observed video poster where no decoded DOM frame exists. A single bounded X CDN poster may use the browser cache; never fetch video/original data for a notice.\n    if(model.type==="video"&&!model.gated&&model.el&&nativeVisibleVideoHint(model.el)&&model.poster&&nativeNoticePosterURL(model.poster)){const img=document.createElement("img");img.alt="";img.decoding="async";img.referrerPolicy="no-referrer";img.addEventListener("error",()=>{img.remove();parent.dataset.placeholder="true";},{once:true});img.addEventListener("load",()=>{const box=parent.closest(".eagle-save-preview");if(box){nativeRememberPreviewRatio(parent,box);if(box.isConnected)nativeLayoutPreview(box);}} ,{once:true});parent.append(img);return true;}\n    // Only generated in-memory collage data is safe to display by URL here.');
section("  // Register Tampermonkey menu entries", '  if (document.readyState === "loading")', "");
once('  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);','  EagleAdapter.subscribe((text, kind)=>{if(kind==="fetch"){netStats.fetchSeen++;netStats.fetchMatched++;}else{netStats.xhrSeen++;netStats.xhrMatched++;}try{harvest(text);}catch(e){log("Metadata ignored",e?.message);}});\n  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);');
once('  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);\n  else boot();','  if(nativePrivatePage()){\n    if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",nativeBootPrivatePage,{once:true});else nativeBootPrivatePage();\n  }else{\n    browser.storage.onChanged.addListener((changes,area)=>{if(area!=="local")return;if(["hidePromoted","catchVideo","catchImage","catchQuoteImage","showNativeScreenshotIcon","actionLanguage","notificationMode"].some(k=>Object.hasOwn(changes,k))){nativeApplyCameraSetting();refreshPromotedVisibility();scheduleSync();if(!customNotice()){hideSavePreview(0);nativeClearToast();nativeClearQueuedReceipts();}}});\n    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);else boot();\n  }');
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
if((code.match(/EagleAdapter\.subscribe\(/g)||[]).length!==1||code.indexOf("EagleAdapter.subscribe(")<code.indexOf("let syncTimer = null;"))throw Error("Metadata subscription missing or too early");
if(code.includes("nativeQuickActions(")||code.includes("const snapshotBtn="))throw Error("Settings quick actions unexpectedly retained");
const edgeAPI=text=>edge?text.replace(/\bbrowser\./g,"EagleBrowser."):text;
fs.writeFileSync(path.join(dist,"collector.js"),edgeAPI(code));
for(const f of ["manifest.json","policy.js","archive-lock.js","adapter.js","observer.js","background.js","options.html","private.html","frame.html","native-private-frame.js","private-confirm.html","native-private-confirm.js","native-capture-toggle.js","settings-popup.html","settings-popup.js","snapshot-journal.js","options.js","migration.js"]){
  let text=read(path.join(src,f));
  if(f==="background.js")text=read(path.join(src,"native-private-broker.js"))+"\n"+text;
  if(edge&&f==="manifest.json"){
    const manifest=JSON.parse(text);delete manifest.browser_specific_settings;
    manifest.name="Eagle X Collector – Edge Preview";manifest.description="Independent X media collector and native screenshots for Edge. Hides promoted posts by default; switch off in settings.";
    manifest.minimum_chrome_version="148";manifest.message_serialization="structured_clone";
    manifest.permissions=manifest.permissions.map(p=>p==="menus"?"contextMenus":p);
    manifest.background={service_worker:"edge-worker.js"};
    manifest.content_scripts.find(x=>x.world==="ISOLATED").js.unshift("edge-platform.js");
    text=JSON.stringify(manifest,null,2)+"\n";
  }else if(edge&&f==="private-confirm.html")text=text.replace('<script src="native-private-confirm.js">','<script src="edge-platform.js"></script><script src="native-private-confirm.js">');
  else if(edge&&["private.html","frame.html","settings-popup.html"].includes(f))text=text.replace('<script src="policy.js">','<script src="edge-platform.js"></script><script src="policy.js">');
  else if(edge&&f==="options.html")text=text.replace("Firefox/Zen","Edge").replace('<p id="capture-permission-status"','<p>Edge 原帖截图仅限当前完整可见的卡片，不滚动、不自绘；无法核实设备像素、遮挡或边界时不会保存。</p><p id="capture-permission-status"').replace('<script src="migration.js">','<script src="edge-platform.js"></script><script src="migration.js">');
  else if(["adapter.js","background.js","options.js","native-private-frame.js","native-private-confirm.js","settings-popup.js"].includes(f))text=edgeAPI(text);
  fs.writeFileSync(path.join(dist,f),text);
}
if(edge)for(const f of ["edge-platform.js","edge-capture.js","edge-worker.js","edge-session.js"])fs.writeFileSync(path.join(dist,f),read(path.join(src,f)));
fs.writeFileSync(path.join(dist,"LICENSE"),read(path.join(root,"LICENSE")));
fs.writeFileSync(path.join(dist,"README.md"),read(path.join(src,"README.md")));
fs.writeFileSync(path.join(dist,"PARITY.md"),read(path.join(src,"PARITY.md")));
for(const doc of ["PRIVACY.md","SOURCE-BUILD.md"])fs.writeFileSync(path.join(dist,doc),read(path.join(src,doc)));
fs.writeFileSync(path.join(dist,"ATTRIBUTION.txt"),"Derived from Save Twitter/X Media to Eagle (Frostleaf0929), MIT; see LICENSE.\nRSLN-creator fork. Independent preview; not an Eagle or X official extension.\nNo official Eagle extension code is included.\n");
console.log("Independent "+(edge?"Edge MV3":"Firefox/Zen")+" preview generated in "+dist);
