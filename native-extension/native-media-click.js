  async function handleClick(btn, article) {
    if (btn.classList.contains("eagle-busy")) return;
    const wasPending = btn.classList.contains("eagle-pending");
    const clickRecord = nativeMediaClickRecord(article);
    if (!clickRecord) return nativeMediaClickAbort(btn, null);
    const current = () => nativeMediaClickStill(clickRecord);
    const anchor = () => quoteScopeStatus.has(article) ? article : btn;
    let media = collectMedia(article);
    if(nativePendingVideoGated(article,clickRecord.status)&&(!media.targets.length||media.targets.some(t=>t.type==="video"))){const reason=actionText("媒体有内容提示，请先在 X 内主动显示","Media warning: reveal it in X first");const gatedPreview=beginSavePreview(anchor(),article,[{type:"video",previewOnly:true,gated:true}],reason);gatedPreview.status(reason,2500,"failed");nativeReportPrivateError(reason);return;}
    let resolutionPreview = null;
    if (media.pending > 0 && !media.targets.length) {
      btn.classList.add("eagle-busy","eagle-waiting");
      const resolving = actionText("正在解析原始视频…", "Resolving original video…");
      setButtonTip(btn, resolving);
      resolutionPreview = beginSavePreview(anchor(), article, nativePendingVideoPreview(article), resolving);
      try {
        media = await nativeResolvePendingMedia(article, clickRecord.status, clickRecord.epoch);
      } finally {
        btn.classList.remove("eagle-busy", "eagle-waiting");
      }
      if (!current()) return nativeMediaClickAbort(btn, resolutionPreview);
      if (!media.targets.length) {
        const reason = media.gated
          ? actionText("媒体有内容提示，请先在 X 内主动显示", "Media warning: reveal it in X first")
          : media.cancelled
            ? actionText("原帖或图库已变化，未提交视频", "Post or library changed; video not submitted")
            : actionText("尚未取得原始视频地址，请重试；必要时打开媒体", "Original video address unavailable; retry or open media if needed");
        resolutionPreview.status(reason, 2500, "failed");
        nativeReportPrivateError(reason);
        btn.classList.add("eagle-fail");
        setButtonTip(btn, reason);
        setTimeout(() => syncButton(btn, article), 2500);
        return;
      }
      resolutionPreview.replace(media.targets, "");
    }
    if (!media.targets.length) {
      btn.classList.add("eagle-fail");
      flashButtonTip(btn, "没有可保存的媒体", 2500);
      setTimeout(() => { btn.classList.remove("eagle-fail"); syncButton(btn, article); }, 2500);
      return;
    }
    const preventResave = getCfg("preventResave");
    let preview = wasPending ? null : resolutionPreview || beginSavePreview(anchor(), article, media.targets, "");
    btn.classList.add("eagle-busy");
    try {
      await refreshLibrary(100);
      if (!current()) return nativeMediaClickAbort(btn, preview);
      await revalidateCachedCandidates(article, media);
      if (!current()) return nativeMediaClickAbort(btn, preview);
    } finally { btn.classList.remove("eagle-busy"); }
    if (btn.classList.contains("eagle-pending")) {preview?.cancel?.();return;}
    if (!preview) preview = beginSavePreview(anchor(), article, media.targets, "");
    let targets = preventResave ? unsavedTargets(article, media) : media.targets;
    if (preventResave && targets.length && library.hasMore) {
      preview.replace(targets, "");
      btn.classList.add("eagle-busy");
      try {
        await waitForLibraryHistory();
        if (!current()) return nativeMediaClickAbort(btn, preview);
        media = collectMedia(article);
        await revalidateCachedCandidates(article, media);
        if (!current()) return nativeMediaClickAbort(btn, preview);
      } finally { btn.classList.remove("eagle-busy"); }
      targets = unsavedTargets(article, media);
    }
    if (!targets.length && preventResave) {
      const epoch = library.epoch;
      btn.classList.add("eagle-busy");
      try {
        await ensureCurrentLibrary();
        if (!current() || library.epoch !== epoch) return nativeMediaClickAbort(btn, preview);
      } finally { btn.classList.remove("eagle-busy"); }
    }
    if (!targets.length) {
      if (preview) preview.status(media.pending ? waitingTitle(media) : "已存在于 Eagle（未重复下载）", media.pending?2500:1200,media.pending?"failed":"duplicate");
      if(media.pending)nativeReportPrivateError(waitingTitle(media));
      syncButton(btn, article);
      flashButtonTip(btn, media.pending ? waitingTitle(media) : "已存在于 Eagle（未重复下载）", 1800);
      return;
    }
    const save = extra => current()
      ? doSaveAll(btn, media, article, extra, preventResave, preview, clickRecord.epoch, clickRecord)
      : nativeMediaClickAbort(btn, preview);
    if (getCfg("askCategory")) {
      const first = targets[0];
      const previewName = targets.length === 1
        ? targetFileNameFor(article, first, media.targets.indexOf(first), media.targets.length) : "";
      preview?.cancel?.();
      preview = null; // A later submit from the category panel is a new user action.
      openCategoryPanel(targets, article, save, previewName);
    } else {
      await save(null);
    }
  }
