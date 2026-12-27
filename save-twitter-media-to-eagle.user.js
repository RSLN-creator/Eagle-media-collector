// ==UserScript==
// @name         Save Twitter/X Media to Eagle
// @name:zh-CN   Twitter/X 媒体收藏到 Eagle
// @namespace    https://github.com/Frostleaf0929/Eagle-media-collector
// @version      3.7.4
// @description  Add an Eagle button to the tweet action bar: one click saves the original video/images into Eagle. Visual settings panel, custom filename template with sequence numbers, optional categorize dialog, jump-to-Eagle links.
// @description:zh-CN  在推文操作栏加 Eagle 按钮，一键把原视频/原图存进 Eagle；可视化设置面板、自定义文件名与序号、可选分类面板、可跳转 Eagle
// @author       Frostleaf0929
// @license      MIT
// @homepageURL  https://github.com/Frostleaf0929/Eagle-media-collector
// @supportURL   https://github.com/Frostleaf0929/Eagle-media-collector/issues
// @match        https://x.com/*
// @match        https://twitter.com/*
// @match        https://fixupx.com/*
// @match        https://fxtwitter.com/*
// @match        https://vxtwitter.com/*
// @icon         data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%233B9BFF'/%3E%3Cpath d='M9 19h14l-2.5 3.2H11.5z' fill='%23fff'/%3E%3Cpath d='M12 12.5l4-4 4 4-2.2 1.6h-3.6z' fill='%23fff'/%3E%3C/svg%3E
// @grant        GM_xmlhttpRequest
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// @connect      localhost
// @connect      127.0.0.1
// @connect      pbs.twimg.com
// @run-at       document-start
// ==/UserScript==

/* eslint-disable no-console */
(function () {
  "use strict";

  /* =========================== 00. Runtime foundation & persisted configuration =========================== */
  const EAGLE_API = "http://localhost:41595";
  const COLLAGE_LINK_HASH = "#eagle-collage";
  const COLLAGE_TAG = "Eagle 拼图"; // Read legacy saves only; no automatic tag on new imports.
  const TAG = "[Eagle媒体]";
  const DEBUG = false;
  const VIDEO_EXTS = ["mp4", "webm", "mov", "mkv", "m4v"];
  const IMAGE_EXTS = ["jpg", "jpeg", "png", "gif", "webp", "bmp", "avif"];
  const MAX_NAME_LEN = 126;

  const log = (...a) => { if (DEBUG) console.log(TAG, ...a); };

  // Tampermonkey may run this script in an isolated world. Hooks on `window`
  // would then never see X's own requests; use the page window when available.
  const pageWin = (function () {
    try { return (typeof unsafeWindow !== "undefined" && unsafeWindow) || window; } catch (e) { return window; }
  })();

  // Default template intentionally omits the long status id suffix.
  // Multi-file saves receive -01 / -02 suffixes (see applySeq).
  const DEFAULT_TEMPLATE = "{user-id} {full-text}";

  // Maximum wait for Eagle to finish downloading and expose the item in its library.
  // Overridable; tests shorten it to avoid a 45 second wait.
  let CONFIRM_TIMEOUT_MS = 45000;
  let CONFIRM_INTERVAL_MS = 1500;
  // Delay between submissions to avoid flooding Eagle's download queue.
  const submissionGapMs = () => 350 + Math.floor(Math.random() * 151);
  let submitTail = Promise.resolve(), queuedSubmissions = 0, nextSubmitAt = 0;
  const MAX_SUBMIT_QUEUE = 16, SUBMIT_QUEUE_WAIT_MS = 15000;

  const DEFAULTS = {
    catchVideo: true,
    catchImage: true,
    catchQuoteImage: true, // show a separate save action inside quoted cards; parent saves never merge quote media
    askCategory: false,
    rememberFolder: true,
    // Default is NOT to open Eagle automatically; only the button turns green.
    // The previous default stole focus and was explicitly rejected by users.
    autoOpen: false,
    likeOnSave: false,
    // When enabled, clicking a green (already saved) button is ignored.
    preventResave: true,
    // {full-text} uses the original GraphQL text when X shows a translation,
    // and the Grok translation is added to the Eagle annotation automatically.
    originalAndTranslation: true,
    // Panel appearance. Independent from the browser/X theme; default light.
    darkMode: false,
    hidePromoted: true, // Fallback only. getCfg always respects a stored false.
    notificationMode: "both", // v3.6.x always requested both native and custom notices
    actionLanguage: "zh-CN",
    authorTag: false,
    authorFolderEnabled: false,
    authorGroupEnabled: true, // New author saves use A–Z / Others, not old direct folders.
    authorQuarterEnabled: true, // Applies only when the user enables author routing.
    authorRootId: "",
    nameTemplate: DEFAULT_TEMPLATE,
    lastFolderId: "",
    lastTags: "",
    // Frequency map {tagName: count}; used to sort tag suggestions, never auto-select.
    tagUsage: {},
    // Tags removed from the script's own pool only (never touches Eagle data).
    hiddenTags: [],
  };

  function getCfg(k) {
    try {
      if (typeof GM_getValue === "function") {
        const v = GM_getValue(k, undefined);
        if (v !== undefined) return v;
      } else {
        const v = localStorage.getItem("eagle_save_" + k);
        if (v !== null) return JSON.parse(v);
      }
    } catch (e) {}
    return DEFAULTS[k];
  }
  function setCfg(k, v) {
    try {
      if (typeof GM_setValue === "function") GM_setValue(k, v);
      else localStorage.setItem("eagle_save_" + k, JSON.stringify(v));
    } catch (e) {}
  }

  function notificationMode() {
    const mode = getCfg("notificationMode");
    // No notification preference existed in the supported 3.6.x release.
    // Missing/unknown values preserve the prior both-notices behavior.
    if (mode === false) return "custom"; // legacy boolean treated as native disabled
    return ["custom", "official", "both"].includes(mode) ? mode : "both";
  }
  function customNotice() { return notificationMode() !== "official"; }
  function officialNotice() { return notificationMode() !== "custom"; }
  function actionText(zh, en) { return getCfg("actionLanguage") === "en" ? en : zh; }

  // One-time migration: v3.0 appended [{status-id}] to the default template.
  // Upgrade only unchanged legacy defaults; never overwrite custom templates.
  (function migrateTemplate() {
    try {
      const LEGACY_DEFAULT = "{user-id} {full-text} [{status-id}]";
      if (getCfg("nameTemplate") === LEGACY_DEFAULT) setCfg("nameTemplate", DEFAULT_TEMPLATE);
    } catch (e) {}
  })();

  /* =========================== 01. Network observation & original-media metadata =========================== */

  const mediaIdToUrl = new Map();
  const imageUrlSet = new Set();
  const MAX_VIDEO_CACHE = 1500;
  const MAX_IMAGE_CACHE = 2500;
  const MAX_PAYLOAD_CHARS = 32 * 1024 * 1024;
  const MAX_TWEET_TEXT_CACHE = 3000;

  // Original tweet text captured from GraphQL responses, keyed by status id.
  // Used for {full-text} when X/Grok is displaying a translation in the DOM.
  const tweetOriginalById = new Map();
  const postMediaById = new Map();
  const postAuthorById = new Map();
  const postPublishedById = new Map();

  // Diagnostics for network harvesting (exposed via __eagleMedia.netStats()).
  const netStats = {
    fetchSeen: 0, fetchMatched: 0, xhrSeen: 0, xhrMatched: 0,
    harvestCalls: 0, videosFound: 0, imagesFound: 0,
  };

  // v3.2.x matched "looks JSON" permissively and video harvesting worked.
  // v3.6.2 added a strict host+content-type filter that made every video
  // stay in "waiting for video URL" state. Keep the permissive behaviour.
  function looksLikeJsonPayload(url, contentType) {
    return (contentType && /json/i.test(contentType)) ||
      /graphql|Tweet|Timeline|Search/i.test(String(url || ""));
  }

  function mediaIdOf(u) {
    if (!u) return null;
    let m = String(u).match(/amplify_video(?:_thumb)?\/(\d+)/);
    if (m) return m[1];
    m = String(u).match(/ext_tw_video(?:_thumb)?\/(\d+)/);
    if (m) return m[1];
    // X GIFs are silent mp4s at video.twimg.com/tweet_video/<id>.mp4.
    // Their ids are base64-like alphanumeric strings with uppercase letters, not hex.
    // An early [0-9a-f] regex missed ids containing T/S/A and caused GIF failures.
    m = String(u).match(/tweet_video(?:_thumb)?\/([0-9A-Za-z_-]+)/);
    if (m) return m[1];
    return null;
  }

  function imgKeyOf(u) {
    if (!u) return null;
    // Extract ids from /media/, /card_img/, and all GIF/video poster paths.
    const m = String(u).match(/(?:pbs\.twimg\.com\/(?:media|card_img|amplify_video_thumb|ext_tw_video_thumb|tweet_video_thumb)\/|pbs\.twimg\.com\/[A-Za-z0-9_]+\/)([A-Za-z0-9_-]{10,})/);
    return m ? m[1] : null;
  }

  function qualityOf(u) {
    const s = String(u);
    const m = s.match(/\/vid\/(\d+)x(\d+)\//);
    if (m) return parseInt(m[1], 10) * parseInt(m[2], 10);
    const m2 = s.match(/(\d+)x(\d+)\/[\w.-]+\.mp4/);
    if (m2) return parseInt(m2[1], 10) * parseInt(m2[2], 10);
    if (/[?&]name=orig/.test(s)) return 1e9;
    if (/[?&]name=large/.test(s)) return 1e8;
    return 0;
  }

  function isPlainMp4(u) {
    const s = String(u);
    if (!/^https?:\/\//.test(s)) return false;
    if (s.includes(".m3u8")) return false;
    if (/\/(pl|playlist)\//i.test(s)) return false;
    return /\.mp4(\?|$)/i.test(s);
  }

  function offerVideo(mediaId, url) {
    if (!mediaId || !isPlainMp4(url)) return;
    const clean = String(url).replace(/\\\//g, "/");
    const prev = mediaIdToUrl.get(mediaId);
    if (!prev || qualityOf(clean) > qualityOf(prev)) {
      if (prev) mediaIdToUrl.delete(mediaId);
      mediaIdToUrl.set(mediaId, clean);
      while (mediaIdToUrl.size > MAX_VIDEO_CACHE) mediaIdToUrl.delete(mediaIdToUrl.keys().next().value);
      netStats.videosFound++;
      log("收录视频", mediaId, clean);
      scheduleSync();
    }
  }

  // X images look like pbs.twimg.com/media/<id>?format=jpg&name=small.
  // Rewrite name= to orig, matching Eagle's built-in Twitter rule.
  //
  // Link cards use pbs.twimg.com/card_img/<id>/<name>?format=jpg&name=small.
  // Older versions only recognized /media/ and missed link-card images.
  function toOriginalImage(u) {
    if (!u) return null;
    const s = String(u).replace(/\\\//g, "/");
    const okHost = /^https?:\/\/pbs\.twimg\.com\/(media|card_img|amplify_video_thumb|ext_tw_video_thumb|tweet_video_thumb)\//.test(s);
    // Legacy fallback: accept only flat paths with a media-id-like segment,
    // excluding avatars, emoji, and other non-media images.
    const okLegacy = /^https?:\/\/pbs\.twimg\.com\/[A-Za-z0-9_]+\/[A-Za-z0-9_-]{10,}(?:[/?]|$)/.test(s) &&
      !/^https?:\/\/pbs\.twimg\.com\/(profile_images|profile_banners|emoji|hashflags|semantic_core_imgs)\//.test(s);
    if (!okHost && !okLegacy) return null;
    if (/[?&]name=orig/.test(s)) return s;
    if (/[?&]name=/.test(s)) return s.replace(/([?&]name=)[^&]*/, "$1orig");
    return s + (s.includes("?") ? "&" : "?") + "name=orig";
  }

  function offerImage(url) {
    const orig = toOriginalImage(url);
    if (!orig) return;
    if (!imgKeyOf(orig)) return;
    if (imageUrlSet.has(orig)) {
      imageUrlSet.delete(orig);
      imageUrlSet.add(orig);
      return;
    }
    imageUrlSet.add(orig);
    while (imageUrlSet.size > MAX_IMAGE_CACHE) imageUrlSet.delete(imageUrlSet.values().next().value);
    netStats.imagesFound++;
    log("收录图片", orig);
    scheduleSync();
  }

  const VIDEO_URL_RE = /https?:\/\/video\.twimg\.com\/[^"'\s\\<>]+?\.mp4[^"'\s\\<>]*/g;
  const IMG_URL_RE = /https?:\/\/pbs\.twimg\.com\/(?:media|card_img|amplify_video_thumb|ext_tw_video_thumb|tweet_video_thumb)\/[^"'\s\\<>]+/g;

  function decodeTextEntities(s) {
    return String(s)
      .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
      .replace(/&#x([0-9a-f]+);/gi, (m, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch (e) { return m; } })
      .replace(/&#(\d+);/g, (m, n) => { try { return String.fromCodePoint(parseInt(n, 10)); } catch (e) { return m; } });
  }

  function normalizePostText(text) {
    return String(text || "").replace(/\r\n?/g, "\n").split("\n").map((line) => line.trimEnd()).join("\n").trim();
  }

  function cachePostRecord(map, id, value) {
    map.delete(id); map.set(id, value);
    while (map.size > MAX_TWEET_TEXT_CACHE) map.delete(map.keys().next().value);
  }

  function validHandle(value) {
    const handle = String(value || "").replace(/^@/, "");
    return /^[A-Za-z0-9_]{1,15}$/.test(handle) && !RESERVED_HANDLES.has(handle.toLowerCase()) ? handle : "";
  }
  function reliableNumericId(value) {
    if (typeof value === "string" && /^\d+$/.test(value)) return value;
    return Number.isSafeInteger(value) && value > 0 ? String(value) : "";
  }

  function canonicalPost(id, handle) {
    id = reliableNumericId(id);
    if (!id) return null;
    const verified = postAuthorById.get(id)?.handle || validHandle(handle);
    return { id, handle: verified, url: "https://x.com/" + (verified || "i/web") + "/status/" + id };
  }
  function mediaPermalink(href) {
    const source = parseStatusHref(href);
    if (!source) return null;
    try {
      const m = new URL(href, "https://x.com/").pathname.match(/\/(photo|video)\/(\d+)(?:\/|$)/);
      const index = Number(m?.[2]);
      return m && Number.isSafeInteger(index) && index > 0 ? { ...source, mediaKind: m[1], mediaIndex: index } : null;
    }
    catch (e) { return null; }
  }
  function mediaSourceRef(m, ownId) {
    const linked = mediaPermalink(m?.expanded_url);
    const explicit = reliableNumericId(m?.source_status_id_str) || reliableNumericId(m?.source_status_id);
    const id = explicit || linked?.id;
    if (!id || id === ownId) return null;
    return { ...canonicalPost(id, linked?.id === id ? linked.handle : ""), mediaKind: linked?.id === id ? linked.mediaKind : "", mediaIndex: linked?.id === id ? linked.mediaIndex : 0 };
  }

  // Use media belonging to the *exact* post ID in a response X already loaded.
  // A video thumbnail never counts as an original photo. No extra private X
  // requests, token access, or guessed video CDN address is needed.
  function harvestOwnedMedia(id, legacy) {
    const extended = legacy.extended_entities?.media;
    const list = Array.isArray(extended) && extended.length ? extended : legacy.entities?.media;
    if (!Array.isArray(list) || !list.length) return;
    const previous = postMediaById.get(id) || [];
    const entries = [];
    for (const m of list) {
      if (!m || !["photo", "video", "animated_gif"].includes(m.type)) continue;
      const poster = toOriginalImage(m.media_url_https || m.media_url || "") || "";
      const mediaId = String(m.media_key || reliableNumericId(m.id_str) || reliableNumericId(m.id) || poster || "");
      const oldEntry = previous.find((entry) => mediaId && entry.mediaId === mediaId);
      const sourceStatus = mediaSourceRef(m, id) || oldEntry?.sourceStatus || null;
      const ref = mediaPermalink(m.expanded_url);
      const mediaKind = ref?.id === (sourceStatus?.id || id) ? ref.mediaKind : oldEntry?.mediaKind || "";
      const mediaIndex = ref?.id === (sourceStatus?.id || id) ? ref.mediaIndex : oldEntry?.mediaIndex || 0;
      if (m.type === "photo") {
        if (poster) entries.push({ type: "image", url: poster, mediaId, sourceStatus, mediaKind, mediaIndex });
        continue;
      }
      const variants = (m.video_info?.variants || []).filter((v) => v &&
        /^https:\/\/video\.twimg\.com\//i.test(v.url || "") && isPlainMp4(v.url));
      variants.sort((a,b) => Number(b.bitrate || b.bit_rate || 0) - Number(a.bitrate || a.bit_rate || 0) || qualityOf(b.url) - qualityOf(a.url));
      const old = previous.find((entry) => mediaId && entry.mediaId === mediaId && entry.type === "video");
      const best = variants[0];
      const score = Number(best?.bitrate || best?.bit_rate || 0) || qualityOf(best?.url || "");
      const keepOld = old?.url && (!best || old.score > score);
      const url = keepOld ? old.url : best?.url || null;
      entries.push({ type: "video", url, poster, mediaId, score: keepOld ? old.score : score, sourceStatus: sourceStatus || old?.sourceStatus || null, mediaKind, mediaIndex });
    }
    if (entries.length) {
      entries.complete = Array.isArray(extended) && extended.length > 0 && entries.length === extended.length;
      // A later partial response must not erase media already identified by a
      // full response. Equal-size lists can safely add newly resolved variants.
      if (previous.complete && (!entries.complete || previous.length > entries.length)) return;
      if (!entries.complete && previous.length > entries.length) return;
      cachePostRecord(postMediaById, id, entries);
      if (previous.complete !== entries.complete || JSON.stringify(previous) !== JSON.stringify(entries)) {
        scheduleSync();
        // Exact post metadata may arrive before a lazy video node or any injected button.
        if (entries.some(e=>e.type==="video") && !previous.some(e=>e.type==="video")) scheduleMediaScan(220);
      }
    }
  }

  // Pull the original (untranslated) tweet text out of X GraphQL responses.
  // The DOM may show Grok's translation; GraphQL keeps the original full_text
  // (and note_tweet for long posts). Media t.co links are removed to match
  // what X displays in the tweet body.
  function harvestTweetTexts(text) {
    if (!text || typeof text !== "string" || text.length > MAX_PAYLOAD_CHARS) return;
    if (!text.includes('"full_text"') && !text.includes('"extended_entities"')) return;
    let data;
    try { data = JSON.parse(text); } catch (e) { return; }
    const stack = [data];
    let guard = 0;
    while (stack.length && guard++ < 50000) {
      const node = stack.pop();
      if (!node || typeof node !== "object") continue;
      const legacy = node.legacy;
      if (legacy && typeof legacy === "object" && (typeof legacy.full_text === "string" || legacy.extended_entities)) {
        const id = reliableNumericId(node.rest_id) || reliableNumericId(legacy.id_str);
        if (id) {
          harvestOwnedMedia(id, legacy);
          const published = validPostDate(legacy.created_at);
          if (published) cachePostRecord(postPublishedById, id, published);
          const user = node.core?.user_results?.result;
          const handle = validHandle(user?.core?.screen_name || user?.legacy?.screen_name);
          const authorDisplay = normalizePostText(user?.core?.name || user?.legacy?.name);
          if (handle) cachePostRecord(postAuthorById, id, { handle, display: authorDisplay || postAuthorById.get(id)?.display || "" });
          let full = legacy.full_text || "";
          try {
            const noteText = node.note_tweet && node.note_tweet.note_tweet_results &&
              node.note_tweet.note_tweet_results.result && node.note_tweet.note_tweet_results.result.text;
            if (typeof noteText === "string" && noteText.length > full.length) full = noteText;
          } catch (e) {}
          const mediaUrls = [];
          try {
            const media = (legacy.extended_entities && legacy.extended_entities.media) ||
              (legacy.entities && legacy.entities.media) || [];
            for (const m of media) {
              if (m && typeof m.url === "string") mediaUrls.push(m.url);
            }
          } catch (e) {}
          let display = decodeTextEntities(full);
          for (const u of mediaUrls) display = display.split(u).join("");
          display = normalizePostText(display);
          if (display) {
            tweetOriginalById.delete(id);
            tweetOriginalById.set(id, display);
            while (tweetOriginalById.size > MAX_TWEET_TEXT_CACHE) {
              tweetOriginalById.delete(tweetOriginalById.keys().next().value);
            }
          }
        }
      }
      for (const k in node) {
        const v = node[k];
        if (v && typeof v === "object") stack.push(v);
      }
    }
  }

  function harvest(text) {
    if (!text || typeof text !== "string") return;
    if (text.length > MAX_PAYLOAD_CHARS) return;
    netStats.harvestCalls++;
    harvestTweetTexts(text);
    if (text.includes("video.twimg.com")) {
      try {
        let m;
        VIDEO_URL_RE.lastIndex = 0;
        while ((m = VIDEO_URL_RE.exec(text))) {
          const u = m[0].replace(/\\\//g, "/");
          const id = mediaIdOf(u);
          if (id) offerVideo(id, u);
        }
      } catch (e) {}
    }
    if (text.includes("pbs.twimg.com/")) {
      try {
        let m;
        IMG_URL_RE.lastIndex = 0;
        while ((m = IMG_URL_RE.exec(text))) offerImage(m[0]);
      } catch (e) {}
    }
  }

  // Install network hooks as early as possible. With @run-at document-start
  // this runs before X starts the first timeline request, so video URLs no
  // longer have to wait for a later play/scroll before the button becomes usable.
  function hookWindowNetwork(win) {
    if (!win) return;
    try {
      if (win.__eagleMediaNetHooked_v330) return;

      const origFetch = win.fetch;
      if (typeof origFetch === "function" && !origFetch.__eagleHookWrapped) {
        const wrapped = function (...args) {
          const p = origFetch.apply(this, args);
          try {
            p.then((res) => {
              try {
                netStats.fetchSeen++;
                const u = (res && res.url) || (args[0] && args[0].url) || String(args[0] || "");
                const ct = res && res.headers && res.headers.get && res.headers.get("content-type");
                if (!looksLikeJsonPayload(u, ct)) return;
                netStats.fetchMatched++;
                if (res.clone) res.clone().text().then(harvest).catch(() => {});
              } catch (e) {}
            }).catch(() => {});
          } catch (e) {}
          return p;
        };
        try { wrapped.__eagleHookWrapped = true; } catch (e) {}
        try { win.fetch = wrapped; } catch (e) {}
      }

      const OrigXHR = win.XMLHttpRequest;
      if (OrigXHR && OrigXHR.prototype && !OrigXHR.__eagleHookWrapped) {
        const origOpen = OrigXHR.prototype.open;
        const origSend = OrigXHR.prototype.send;
        OrigXHR.prototype.open = function (method, url, ...rest) {
          this.__eagleUrl = url;
          return origOpen.call(this, method, url, ...rest);
        };
        OrigXHR.prototype.send = function (...args) {
          try {
            this.addEventListener("load", () => {
              try {
                netStats.xhrSeen++;
                const u = this.__eagleUrl || "";
                if (/graphql|Tweet|Timeline|Search/i.test(u)) {
                  netStats.xhrMatched++;
                  harvest(this.responseText);
                }
              } catch (e) {}
            });
          } catch (e) {}
          return origSend.apply(this, args);
        };
        try { OrigXHR.__eagleHookWrapped = true; } catch (e) {}
      }
      win.__eagleMediaNetHooked_v330 = true;
    } catch (e) {
      log("网络钩子安装失败（降级为定期扫描）", e && e.message);
    }
  }

  // Hook both the sandbox window and the page window. Depending on the script
  // manager/browser, a request may be served by either fetch/XHR object. The
  // `__eagleHookWrapped` guards prevent double-wrapping shared objects.
  function installNetworkHooks() {
    hookWindowNetwork(pageWin);
    try {
      if (typeof window !== "undefined" && window !== pageWin) hookWindowNetwork(window);
    } catch (e) {}
  }
  installNetworkHooks();

  const seenPerf = new Set();
  function scanPerformance() {
    try {
      for (const e of performance.getEntriesByType("resource") || []) {
        const n = e && e.name;
        if (!n || seenPerf.has(n)) continue;
        if (/\.mp4(\?|$)/i.test(n)) {
          seenPerf.add(n);
          while (seenPerf.size > 4000) seenPerf.delete(seenPerf.values().next().value);
          const id = mediaIdOf(n);
          if (id) offerVideo(id, n);
        } else if (/pbs\.twimg\.com\/(media|card_img|amplify_video_thumb|ext_tw_video_thumb|tweet_video_thumb)\//.test(n)) {
          seenPerf.add(n);
          while (seenPerf.size > 4000) seenPerf.delete(seenPerf.values().next().value);
          offerImage(n);
        }
      }
    } catch (e) {}
  }

  const seenScripts = new WeakSet();
  function scanScripts() {
    try {
      for (const e of document.querySelectorAll('script[type="application/json"], script:not([src])')) {
        if (seenScripts.has(e)) continue;
        const t = e.textContent;
        if (!t || t.length <= 40) continue;
        seenScripts.add(e);
        if (t.includes("video.twimg.com") || t.includes("pbs.twimg.com/")) {
          harvest(t);
        }
      }
    } catch (e) {}
  }

  function scanDomImages() {
    try {
      for (const img of document.querySelectorAll('img[src*="pbs.twimg.com/media/"], img[src*="pbs.twimg.com/card_img/"]')) {
        const src = img.getAttribute("src") || img.currentSrc;
        if (src) offerImage(src);
      }
    } catch (e) {}
  }

  /* =========================== 02. Post ownership, provenance & media selection =========================== */

  function uniq(arr) { return Array.from(new Set(arr.filter(Boolean))); }

  /* Resolve the semantic post root for an element. New X-web wraps an inner
     <article role="none"> in a [role="article"] container for the SAME post;
     a genuinely quoted post has its own inner article / role=article root. */
  function postRoot(node) {
    try {
      let n = node && node.nodeType === 1 ? node : (node && node.parentElement);
      let first = null;
      while (n) {
        if (n.tagName === "ARTICLE" || (n.getAttribute && n.getAttribute("role") === "article")) { first = n; break; }
        n = n.parentElement;
      }
      if (!first) return null;
      if (first.tagName === "ARTICLE") {
        const wrap = first.closest && first.closest('[role="article"]');
        if (wrap && wrap !== first && wrap.querySelector("article") === first) return wrap;
      }
      return first;
    } catch (e) { return null; }
  }

  /* True when an element belongs to a quoted post rather than the given post.
     Compare semantic post roots instead of matching one <article> layer. */
  function isInQuotedTweet(el, article) {
    const root = postRoot(article);
    const other = postRoot(el);
    return !!(root && other && root !== other);
  }

  function isNestedPostRoot(root) {
    try {
      let n = root && root.parentElement;
      while (n) {
        if (n.tagName === "ARTICLE" || (n.getAttribute && n.getAttribute("role") === "article")) return true;
        n = n.parentElement;
      }
    } catch (e) {}
    return false;
  }

  function collectPostArticles() {
    const byRoot = new Map();
    try {
      for (const el of document.querySelectorAll('article, [role="article"]')) {
        const root = postRoot(el);
        if (!root || byRoot.has(root)) continue;
        byRoot.set(root, root.tagName === "ARTICLE" ? root : (root.querySelector("article") || root));
      }
    } catch (e) {}
    const out = [];
    for (const [root, art] of byRoot) {
      if (isNestedPostRoot(root)) continue;
      out.push(art);
    }
    return out;
  }

  // X labels paid placements "Ad" / "Promoted". Never infer advertising
  // from the author's name, post text, a link, or an ordinary sponsored hashtag.
  const AD_LABELS = new Set(["ad", "promoted", "广告", "廣告", "推广", "推廣", "広告", "werbung", "publicité", "publicidad", "anúncio", "광고"]);
  const AD_MARK = '[data-testid="promotedIndicator"], [data-testid="promotedLabel"], [data-testid="adLabel"], [data-testid="advertisementLabel"], [data-promoted="true"], [data-ad="true"]';
  function isPromotedArticle(article) {
    if (!article) return false;
    const ownId = getStatusInfo(article)?.id || "";
    const ownedLabel = (n) => !isInQuotedTweet(n, article) && !isInForeignStatusCard(n, article, ownId) &&
      !n.closest('[data-testid="tweetText"], [id$="-text"], [data-testid="User-Name"], [id$="-author"], a');
    try {
      if (article.matches(AD_MARK)) return true;
      if (Array.from(article.querySelectorAll(AD_MARK)).some(ownedLabel)) return true;
      for (const label of article.querySelectorAll('span,[aria-label]')) {
        const text = String(label.getAttribute("aria-label") || label.textContent || "").trim().toLowerCase();
        if (!AD_LABELS.has(text) || !ownedLabel(label)) continue;
        // A parent's textContent may be exactly a linked display name such as
        // "Ad". Only the actual own leaf badge is textual evidence.
        if (label.childElementCount || label.querySelector('a,[data-testid="User-Name"],[id$="-author"],[data-testid="tweetText"],[id$="-text"]')) continue;
        if (label.closest('[data-testid="placementTracking"], [data-testid="socialContext"]')) return true;
        // Current timeline badge is near the post's overflow menu, not in its
        // body. Require this structural corroboration for a plain text badge.
        let n = label.parentElement;
        for (let depth = 0; n && n !== article && depth < 3; depth++, n = n.parentElement) {
          if (n.querySelector('[data-testid="caret"]') && !n.querySelector('[data-testid="tweetText"], [id$="-text"]')) return true;
        }
      }
    } catch (e) {}
    return false;
  }
  function promotedHost(article) {
    const cell = article.closest('[data-testid="cellInnerDiv"]');
    if (!cell) return article;
    const top = new Set(Array.from(cell.querySelectorAll('article,[role="article"]')).map(postRoot).filter((r) => r && !isNestedPostRoot(r)));
    return top.size === 1 ? cell : article;
  }
  function applyPromotedVisibility(article) {
    if (!getCfg("hidePromoted")) { article.closest(".eagle-promoted-hidden")?.classList.remove("eagle-promoted-hidden"); return false; }
    const host = promotedHost(article);
    const hidden = isPromotedArticle(article);
    const cell = article.closest('[data-testid="cellInnerDiv"]');
    if (cell && cell !== host) cell.classList.remove("eagle-promoted-hidden");
    host.classList.toggle("eagle-promoted-hidden", hidden);
    if (host !== article) article.classList.remove("eagle-promoted-hidden");
    return hidden;
  }
  function refreshPromotedVisibility() {
    for (const node of document.querySelectorAll(".eagle-promoted-hidden")) node.classList.remove("eagle-promoted-hidden");
    injectAll();
  }

  // Show an independent save button inside recognized quote cards.
  function quoteAllowed() {
    return !!getCfg("catchQuoteImage");
  }

  /* Find the first element owned by this post rather than its quoted child. */
  function ownQuery(article, selector) {
    const ownId = (getStatusInfo(article) || {}).id || "";
    try {
      for (const node of article.querySelectorAll(selector)) {
        if (!isInQuotedTweet(node, article) && !isInForeignStatusCard(node, article, ownId)) return node;
      }
    } catch (e) {}
    return null;
  }

  const RESERVED_HANDLES = new Set([
    "home", "explore", "search", "notifications", "messages", "i", "web",
    "settings", "compose", "bookmarks", "communities", "premium", "lists",
  ]);
  const QUOTE_CARD_MARK = '[role="link"]:not(a), [data-href*="/status/"], [data-testid="quoteTweet"]';
  const VIDEO_POSTER_SEL = 'img[src*="pbs.twimg.com/ext_tw_video_thumb/"], img[src*="pbs.twimg.com/amplify_video_thumb/"], img[src*="pbs.twimg.com/tweet_video_thumb/"]';
  const VIDEO_UI_SEL = '[data-testid="videoPlayer"], [data-testid="videoComponent"], [data-testid="playButton"], [aria-label^="Play video" i], [aria-label="Embedded video" i], [data-testid="videoPoster"], [data-testid="videoThumbnail"]';
  const MEDIA_NODE_SEL = 'video, img[src*="pbs.twimg.com/media/"], img[src*="pbs.twimg.com/card_img/"], ' + VIDEO_POSTER_SEL + ', ' + VIDEO_UI_SEL;
  const POST_BODY_SEL = '[data-testid="User-Name"], [id$="-author"], [data-testid="tweetText"], [id$="-text"]';
  const quoteScopeStatus = new WeakMap();
  const quoteScopesByContainer = new WeakMap();

  function parseStatusHref(href) {
    if (!href) return null;
    try {
      const url = new URL(String(href), "https://x.com/");
      if (!/^https?:$/.test(url.protocol) || !/^(?:www\.)?(?:x|twitter|fixupx|fxtwitter|vxtwitter)\.com$/i.test(url.hostname)) return null;
      const m = url.pathname.match(/^\/(?:i\/web\/status|i\/status|([A-Za-z0-9_]{1,15})\/status(?:es)?)\/(\d+)(?:\/|$)/);
      return m ? { id: m[2], handle: validHandle(m[1]) } : null;
    } catch (e) { return null; }
  }

  function ownAuthorHandle(article) {
    try {
      if (!article) return "";
      let nodes = article.querySelectorAll('[data-testid="User-Name"]');
      if (!nodes.length) nodes = article.querySelectorAll('[id$="-author"]');
      for (const node of nodes) {
        if (isInQuotedTweet(node, article)) continue;
        const card = node.closest(QUOTE_CARD_MARK);
        if (card && card !== article && article.contains(card) && cardStatus(card)) continue;
        for (const a of node.querySelectorAll('a[href^="/"]')) {
          const m = (a.getAttribute("href") || "").match(/^\/([A-Za-z0-9_]+)(?:[/?#]|$)/);
          if (m && !RESERVED_HANDLES.has(m[1].toLowerCase())) return m[1];
        }
      }
    } catch (e) {}
    return "";
  }

  function domDepthWithin(node, article) {
    let d = 0;
    let n = node;
    while (n && n !== article) { d++; n = n.parentElement; }
    return n === article ? d : 1000;
  }

  function cardStatus(card, ownId) {
    const direct = parseStatusHref(card.getAttribute("data-href") || card.getAttribute("href"));
    if (direct || card.tagName === "A") return direct;
    let status = null;
    let bestRank = Infinity;
    for (const link of card.querySelectorAll('a[href*="/status/"]')) {
      const candidate = parseStatusHref(link.getAttribute("href"));
      if (!candidate) continue;
      if (candidate.id === ownId) return candidate;
      const rank = domDepthWithin(link, card) + (link.querySelector("time") ? 0 : 1000);
      if (rank < bestRank) { status = candidate; bestRank = rank; }
    }
    return status;
  }

  function hasMediaNode(root) {
    try { return !!(root && root.querySelector(MEDIA_NODE_SEL)); } catch (e) { return false; }
  }

  function hasPostBody(root) {
    try { return !!(root && root.querySelector(POST_BODY_SEL)); } catch (e) { return false; }
  }

  function hasOwnActionBar(root, container) {
    try {
      for (const el of root.querySelectorAll('[data-engagement-action="reply"]')) {
        if (!isInQuotedTweet(el, container)) return true;
      }
      for (const group of root.querySelectorAll('div[role="group"]')) {
        if (!isInQuotedTweet(group, container) && group.querySelectorAll("button").length >= 3) return true;
      }
    } catch (e) {}
    return false;
  }

  function deepestNestedMediaBody(root) {
    let found = null;
    try {
      for (const el of root.querySelectorAll("*")) {
        if (hasMediaNode(el) && el.querySelector('[data-testid="User-Name"], [id$="-author"]') &&
            el.querySelector('[data-testid="tweetText"], [id$="-text"]')) found = el;
      }
    } catch (e) {}
    return found;
  }

  /* Resolve quote scopes once from DOM structure, then reuse them for media
     collection, status lookup, saved-state, previews and save buttons.
     A shared ancestor holding main media plus a quote is never a quote scope. */
  function computeQuoteScopes(container, ownId) {
    const scopes = new Map();
    const baseRoot = postRoot(container);
    const usable = (root) => !!(root && root !== container && container.contains(root) &&
      !(baseRoot && root === baseRoot) && hasMediaNode(root));
    const hasOwnStatus = (root) => {
      try {
        for (const a of root.querySelectorAll('a[href*="/status/"]')) {
          const s = parseStatusHref(a.getAttribute("href"));
          if (s && s.id === ownId) return true;
        }
      } catch (e) {}
      return false;
    };
    const add = (root, status) => {
      if (!usable(root) || scopes.has(root)) return;
      scopes.set(root, status || null);
    };

    // 1) Semantic post roots are authoritative: nested article / role=article.
    for (const node of container.querySelectorAll('article, [role="article"]')) {
      const root = postRoot(node);
      if (!usable(root)) continue;
      const status = cardStatus(root, ownId);
      if (status && status.id === ownId) continue;
      add(root, status);
    }

    // 2) A foreign permalink finds its innermost card that owns media.
    for (const a of container.querySelectorAll('a[href*="/status/"]')) {
      if (isInQuotedTweet(a, container)) continue;
      const s = parseStatusHref(a.getAttribute("href"));
      if (!s || s.id === ownId) continue;
      if (mediaPermalink(a.getAttribute("href"))) {
        // Inline "from @" media links to an original photo; it is not a
        // quoted post unless a separate card actually owns post content.
        const card = a.closest('[data-testid="quoteTweet"], [role="link"]:not(a)');
        if (!card || card === container || !hasPostBody(card)) continue;
      }
      let boundary = a.closest(QUOTE_CARD_MARK);
      if (boundary && (boundary === container || !container.contains(boundary))) boundary = null;
      let region = boundary;
      if (!region) {
        const wrapsMedia = !!a.querySelector('img[src*="pbs.twimg.com/"], video');
        const isTime = !!a.querySelector("time") || /-time$/.test(a.id || "");
        if (!wrapsMedia && !isTime) continue;
        let n = a;
        while (n && n !== container) {
          if (hasMediaNode(n)) { region = n; break; }
          n = n.parentElement;
        }
      }
      if (!region || !usable(region) || hasOwnStatus(region)) continue;
      if (Array.from(scopes.keys()).some((root) => root !== region && region.contains(root))) continue;
      add(region, s);
    }

    // 3) Explicit cards without a usable permalink still isolate their media.
    const explicit = Array.from(container.querySelectorAll('[role="link"]:not(a), [data-testid="quoteTweet"]'))
      .filter((node) => usable(node) && !isInQuotedTweet(node, container))
      .sort((a, b) => domDepthWithin(b, container) - domDepthWithin(a, container));
    for (const node of explicit) {
      if (scopes.has(node)) continue;
      if (Array.from(scopes.keys()).some((root) => root !== node && node.contains(root))) continue;
      const status = cardStatus(node, ownId);
      if (status && status.id === ownId) continue;
      if (mediaPermalink(node.getAttribute("data-href") || node.getAttribute("href")) && !hasPostBody(node)) continue;
      if (!status) {
        const nestedBody = deepestNestedMediaBody(node);
        if (nestedBody) {
          add(nestedBody, null);
          continue;
        }
        if (hasOwnActionBar(node, container) || !hasPostBody(node)) continue;
      }
      add(node, status);
    }
    return scopes;
  }

  function refreshQuoteScopes(container) {
    if (!container) return [];
    const ownId = (getStatusInfo(container) || {}).id || "";
    const next = computeQuoteScopes(container, ownId);
    const previous = quoteScopesByContainer.get(container) || [];
    for (const old of previous) {
      if (!next.has(old.root) && quoteScopeStatus.get(old.root) === old.status) quoteScopeStatus.delete(old.root);
    }
    const list = [];
    for (const [root, status] of next) {
      quoteScopeStatus.set(root, status);
      list.push({ root: root, status: status });
    }
    quoteScopesByContainer.set(container, list);
    return list;
  }

  function getQuoteScopes(container) {
    return quoteScopesByContainer.get(container) || refreshQuoteScopes(container);
  }

  function isInsideQuoteScope(el, article) {
    if (!el || !article) return false;
    for (const scope of getQuoteScopes(article)) {
      if (scope.root === el || scope.root.contains(el)) return true;
    }
    return false;
  }

  // Shared naming kept for callers: semantic roots plus resolved plain cards.
  function isInForeignStatusCard(el, article) {
    return isInQuotedTweet(el, article) || isInsideQuoteScope(el, article);
  }

  /* Owning post identity: { id, handle, url }.
     Prefer the wrapper's own href, then the shallowest time/status link whose
     author matches this post. Plain quote cards often precede the main time link. */
  function getStatusInfo(article) {
    if (!article) return null;
    const finish = (s) => {
      if (!s || !s.id) return null;
      return canonicalPost(s.id, s.handle);
    };
    try {
      if (quoteScopeStatus.has(article)) {
        const quoteStatus = quoteScopeStatus.get(article);
        return quoteStatus ? finish(quoteStatus) : null;
      }
      const root = postRoot(article);
      const ownHref = (root && root.getAttribute && root.getAttribute("data-href")) ||
        (article.getAttribute && article.getAttribute("data-href"));
      const direct = parseStatusHref(ownHref);
      if (direct) return finish(direct);
      const handle = ownAuthorHandle(article).toLowerCase();
      const timed = [];
      const other = [];
      const cachedScopes = quoteScopesByContainer.get(article) || [];
      let order = 0;
      for (const a of article.querySelectorAll('a[href*="/status/"]')) {
        if (isInQuotedTweet(a, article)) continue;
        if (cachedScopes.some((scope) => scope.root === a || scope.root.contains(a))) continue;
        const card = a.parentElement?.closest(QUOTE_CARD_MARK);
        if (card && card !== article && article.contains(card) && cardStatus(card)) continue;
        const s = parseStatusHref(a.getAttribute("href"));
        if (!s) continue;
        if (handle && s.handle && s.handle.toLowerCase() !== handle) continue;
        const aid = a.id || "";
        const entry = { s: s, depth: domDepthWithin(a, article), order: order++ };
        if (a.querySelector("time") || /-time$/.test(aid)) timed.push(entry);
        else other.push(entry);
      }
      const pick = (arr) => arr.sort((a, b) => a.depth - b.depth || a.order - b.order)[0];
      const hit = pick(timed) || pick(other);
      if (hit) return finish(hit.s);
    } catch (e) {}
    // Fall back to the page URL only for the top-level post on a detail page.
    try {
      const m = location.pathname.match(/^\/([^/]+)\/status\/(\d+)(?:[/?#]|$)/);
      const root = postRoot(article);
      if (m && root && !isNestedPostRoot(root)) {
        const arts = document.querySelectorAll("article");
        const firstRoot = arts[0] && postRoot(arts[0]);
        if (arts.length <= 1 || (firstRoot && firstRoot === root)) {
          return finish({ id: m[2], handle: RESERVED_HANDLES.has(m[1].toLowerCase()) ? "" : m[1] });
        }
      }
    } catch (e) {}
    return null;
  }

  function validPostDate(raw) {
    if (typeof raw !== "string" || !raw.trim()) return "";
    // X supplies ISO time[datetime] or its legacy created_at timestamp. Reject
    // relative time labels, dates without timezone, and fabricated defaults.
    if (!/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:?\d\d)$/i.test(raw) &&
        !/^[A-Za-z]{3} [A-Za-z]{3} \d{1,2} \d\d:\d\d:\d\d [+-]\d{4} \d{4}$/.test(raw)) return "";
    const parts=raw.match(/^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)/);
    if(parts){const [,y,m,d,h,min,sec]=parts.map(Number);if(m<1||m>12||d<1||d>new Date(Date.UTC(y,m,0)).getUTCDate()||h>23||min>59||sec>59)return "";}
    const ms = Date.parse(raw);
    if (!Number.isFinite(ms)) return "";
    const d = new Date(ms);
    return d.getUTCFullYear() >= 2006 && d.getUTCFullYear() <= 2100 ? d.toISOString() : "";
  }

  function publishedDateFor(article, status) {
    if (!status?.id) return {value:"",source:"unknown"};
    try {
      if (article && getStatusInfo(article)?.id === status.id) {
        const node = ownQuery(article,"time[datetime]");
        const iso = validPostDate(node?.getAttribute("datetime"));
        if (iso) return {value:iso,source:"X time[datetime]",display:node?.innerText?.trim()||""};
      }
    } catch (e) {}
    const cached = postPublishedById.get(String(status.id));
    return cached ? {value:cached,source:"X exact post created_at"} : {value:"",source:"unknown"};
  }
  function publicationQuarter(iso) {
    const value=validPostDate(iso);
    if (!value) return "未知发布日期";
    const d=new Date(value);
    return d.getUTCFullYear()+"-Q"+(Math.floor(d.getUTCMonth()/3)+1);
  }

  function tweetTextOf(article) {
    if (!article) return "";
    let node = ownQuery(article, '[data-testid="tweetText"]');
    if (!node) {
      // New X-web DOM (2026): the text lives in a span whose id ends in "-text"
      // and is listed in the owning [role="article"] wrapper's aria-labelledby.
      try {
        const holder = article.closest && article.closest('[role="article"][aria-labelledby]');
        if (holder) {
          for (const token of (holder.getAttribute("aria-labelledby") || "").split(/\s+/)) {
            if (!/-text$/.test(token)) continue;
            const cand = document.getElementById(token);
            if (cand && article.contains(cand)) { node = cand; break; }
          }
        }
      } catch (e) {}
    }
    if (!node) node = ownQuery(article, '[id$="-text"]');
    return node ? normalizePostText(node.innerText || node.textContent) : "";
  }

  // X/Grok marks a translated post with a "Show original" control. The DOM
  // tweetText then holds the translation, while GraphQL keeps the original.
  function isOfficiallyTranslated(article) {
    try {
      if (!article) return false;
      for (const s of article.querySelectorAll("span")) {
        const t = (s.textContent || "").trim();
        if (!t || t.length > 40) continue;
        if (/^(Show original|显示原文|顯示原文|元の言語で表示|原文を表示|원문 보기|Voir l'original|Original anzeigen|Mostrar original|Mostra l'originale|Показать оригинал)$/i.test(t)) return true;
      }
    } catch (e) {}
    return false;
  }

  function originalTweetText(article, statusId) {
    try {
      const id = String(statusId || (getStatusInfo(article) || {}).id || "");
      return id && tweetOriginalById.has(id) ? tweetOriginalById.get(id) : "";
    } catch (e) { return ""; }
  }

  // Eagle annotation: when the user opted in, append the Grok translation
  // (the text X is currently showing) to any note typed in the panel. When
  // disabled / not translated, keep the previous behaviour (user note wins,
  // otherwise the displayed tweet text).
  function annotationTextOf(article, userNote, sourceStatus = null) {
    const note = normalizePostText(userNote);
    if (!article) return note;
    const reference = getStatusInfo(article);
    const status = sourceStatus || reference;
    const author = authorProfileFor(article, status);
    const header = author.display && author.handle && author.display !== author.handle ? author.display + " (@" + author.handle + ")" : author.handle ? "@" + author.handle : author.display;
    const dom = tweetTextOf(article);
    if (sourceStatus && sourceStatus.id !== reference?.id) {
      const sourceText = originalTweetText(null, sourceStatus.id);
      const referenceText = dom ? actionText("引用此素材的帖子：", "Referencing post:") + "\n" + (reference?.url ? reference.url + "\n" : "") + dom : "";
      return [header, sourceText, referenceText, note].filter(Boolean).join("\n\n");
    }
    const translated = !!getCfg("originalAndTranslation") && isOfficiallyTranslated(article);
    const original = translated ? originalTweetText(article, status?.id) : "";
    const body = original && dom && original !== dom ? original + "\n\n" + actionText("翻译：", "Translation:") + "\n" + dom : original || dom;
    return [header, body, note].filter(Boolean).join("\n\n");
  }

  function authorProfileFor(article, status = getStatusInfo(article)) {
    const cached = status?.id && postAuthorById.get(status.id);
    let handle = cached?.handle || validHandle(status?.handle);
    let display = cached?.display || "";
    if (status?.id && getStatusInfo(article)?.id !== status.id) return { handle, display: display || handle, displayKnown:!!display };
    try {
      const box = ownQuery(article, '[data-testid="User-Name"], [id$="-author"]');
      if (box) {
        const profileLinks = Array.from(box.querySelectorAll('a[href^="/"]')).map((link) => ({ link, handle: validHandle((link.getAttribute("href") || "").match(/^\/([A-Za-z0-9_]+)$/)?.[1]) })).filter((x) => x.handle);
        if (!handle) handle = profileLinks[0]?.handle || "";
        const nameLink=profileLinks.find(x=>x.handle.toLowerCase()===handle.toLowerCase()&&normalizePostText(x.link.textContent)&&!normalizePostText(x.link.textContent).startsWith("@"));
        const domDisplay=normalizePostText(nameLink?.link.textContent||box.querySelector('div[dir="auto"]')?.textContent||"");
        if(domDisplay&&domDisplay!=="@"+handle)display=domDisplay;
      }
    } catch (e) {}
    return { handle, display: display || handle, displayKnown:!!display };
  }

  /* Derive a GIF's mp4 URL directly from its poster.
     X GIFs live at /tweet_video/<id>.mp4 and the poster shares the same id,
     so these posts can be saved without waiting for a network response. */
  function directGifUrlFromPoster(poster) {
    const m = String(poster || "").match(/tweet_video_thumb\/([0-9A-Za-z_-]+)/);
    return m ? "https://video.twimg.com/tweet_video/" + m[1] + ".mp4" : null;
  }

  /* Resolve a <video> to a downloadable mp4, or null while the button waits. */
  function videoUrlOf(v) {
    if (!v) return null;
    const cachedVideo = (id) => {
      if (!mediaIdToUrl.has(id)) return null;
      const u = mediaIdToUrl.get(id);
      mediaIdToUrl.delete(id);
      mediaIdToUrl.set(id, u);
      return u;
    };
    try {
      const cands = [v.getAttribute("src"), v.currentSrc];
      for (const s of v.querySelectorAll("source[src]")) cands.push(s.getAttribute("src"));
      for (const raw of cands) {
        if (!raw) continue;
        const u = String(raw).replace(/\\\//g, "/");
        if (!isPlainMp4(u)) continue;
        const id = mediaIdOf(u);
        if (id) offerVideo(id, u);
        if (id && mediaIdToUrl.has(id)) return cachedVideo(id);
        return u;
      }
      const poster = v.getAttribute("poster") || "";
      const pid = mediaIdOf(poster);
      if (pid && mediaIdToUrl.has(pid)) return cachedVideo(pid);
      const direct = directGifUrlFromPoster(poster);
      if (direct && pid) {
        offerVideo(pid, direct);
        return direct;
      }
      const sid = mediaIdOf(v.currentSrc || v.getAttribute("src") || "");
      if (sid && mediaIdToUrl.has(sid)) return mediaIdToUrl.get(sid);
    } catch (e) {}
    return null;
  }

  function imagesIn(article, ownId) {
    const out = [];
    try {
      for (const img of article.querySelectorAll('img[src*="pbs.twimg.com/media/"], img[src*="pbs.twimg.com/card_img/"]')) {
        if (isInQuotedTweet(img, article) || isInForeignStatusCard(img, article, ownId) || img.closest(VIDEO_UI_SEL)) continue;
        const orig = toOriginalImage(img.getAttribute("src") || img.currentSrc || "");
        if (orig) out.push(orig);
      }
    } catch (e) {}
    return uniq(out);
  }

  function attributedTarget(article, target, ownId) {
    const key = mediaKey(target.url);
    const known = (postMediaById.get(ownId) || []).find((entry) => entry.url && mediaKey(entry.url) === key);
    const source = target.sourceStatus || known?.sourceStatus;
    if (source) return { ...target, sourceStatus: { ...source, ...canonicalPost(source.id, source.handle) }, mediaKind: known?.mediaKind || source.mediaKind, mediaIndex: known?.mediaIndex || source.mediaIndex };
    if (known?.mediaKind && known?.mediaIndex) return { ...target, mediaKind: known.mediaKind, mediaIndex: known.mediaIndex };
    try {
      for (const node of article.querySelectorAll('img,video')) {
        if (isInQuotedTweet(node, article) || isInForeignStatusCard(node, article, ownId)) continue;
        const raw = node.currentSrc || node.getAttribute("src") || node.getAttribute("poster") || "";
        if (!key || mediaKey(raw) !== key) continue;
        const link = node.closest('a[href*="/status/"]');
        const original = mediaPermalink(link?.getAttribute("href"));
        if (original && original.id !== ownId) return { ...target, sourceStatus: { ...original, ...canonicalPost(original.id, original.handle) } };
        if (original?.id === ownId) return { ...target, mediaKind: original.mediaKind, mediaIndex: original.mediaIndex };
        // A structurally adjacent, explicitly labeled attribution can alert
        // us to incomplete source metadata; it cannot establish a post ID.
        const mediaBox = node.closest('[data-testid="tweetPhoto"], [data-testid="videoPlayer"]') || link;
        if (mediaBox) {
          const region = mediaBox.parentElement;
          if (region && region !== article && !region.querySelector('[data-testid="tweetText"], [id$="-text"], [data-testid="User-Name"], [id$="-author"]')) {
            for (const author of region.querySelectorAll('a[href^="/"]')) {
              const h = validHandle((author.getAttribute("href") || "").match(/^\/([A-Za-z0-9_]+)$/)?.[1]);
              const label = String(author.parentElement?.textContent || "").replace(/\s+/g, " ").trim();
              if (h && h.toLowerCase() !== getStatusInfo(article)?.handle?.toLowerCase() && /^(?:from|来自|來自)\s*@?[A-Za-z0-9_]{1,15}$/i.test(label)) return { ...target, attributionPending: true };
            }
          }
        }
      }
    } catch (e) {}
    return target;
  }

  /* Current media state for a post:
     targets = resolved items ready for Eagle;
     pending = unresolved videos that still show a waiting button;
     hasMedia = whether a button should appear under catchVideo/catchImage. */
  function collectMedia(article) {
    const targets = [];
    let pending = 0, pendingSource = 0;
    if (!article) return { targets: targets, pending: 0, hasMedia: false };
    const ownId = (getStatusInfo(article) || {}).id || "";
    const quote = quoteScopeStatus.has(article);
    const owned = (node) => !isInQuotedTweet(node, article) && !isInForeignStatusCard(node, article, ownId);
    const known = quote && postMediaById.get(ownId);
    const gated = Array.from(article.querySelectorAll('[data-testid="mediaWarning"],[data-testid="contentWarning"],[data-testid="sensitiveMediaWarning"],[aria-label*="sensitive content" i]'))
      .some(node => owned(node) && node.getClientRects().length && getComputedStyle(node).visibility !== "hidden");
    if (gated) return { targets:[],pending:1,pendingSource:1,hasMedia:true };
    if (known?.length && known.complete) {
      const seen = new Set();
      for (const entry of known) {
        if (entry.type === "video" && !getCfg("catchVideo") || entry.type === "image" && !getCfg("catchImage")) continue;
        if (!entry.url) { if (entry.type === "video") pending++; continue; }
        const key = entry.type + ":" + entry.url;
        if (!seen.has(key)) { seen.add(key); targets.push({ type: entry.type, url: entry.url, poster: entry.poster || "", sourceStatus: entry.sourceStatus || undefined, mediaKind: entry.mediaKind, mediaIndex: entry.mediaIndex }); }
      }
      return { targets, pending, hasMedia: targets.length > 0 || pending > 0 };
    }
    // Quote cards often render only a video poster and play icon. Without
    // exact post metadata, do not submit that cached thumbnail as a photo.
    const videoHints = Array.from(article.querySelectorAll('video, ' + VIDEO_POSTER_SEL + ', ' + VIDEO_UI_SEL)).filter(owned);
    const knownVideos = (postMediaById.get(ownId) || []).filter((entry) => entry.type === "video");
    const hasVideoHint = videoHints.length > 0 || knownVideos.length > 0;
    const quoteVideoHint = quote && hasVideoHint;
    if (getCfg("catchVideo")) {
      const unresolvedKeys = new Set();
      try {
        let idx = 0;
        for (const v of article.querySelectorAll("video")) {
          if (isInQuotedTweet(v, article) || isInForeignStatusCard(v, article, ownId)) continue;
          const url = videoUrlOf(v);
          if (url) {
            targets.push({ type: "video", url: url });
          } else {
            const pid = mediaIdOf(v.getAttribute("poster") || "") || mediaIdOf(v.currentSrc || "");
            const key = pid || ("anon:" + (v.getAttribute("src") || idx));
            idx++;
            if (!unresolvedKeys.has(key)) {
              unresolvedKeys.add(key);
              pending++;
            }
          }
        }
      } catch (e) {}
      if (quoteVideoHint && !targets.some((t) => t.type === "video") && !pending) {
        for (const img of article.querySelectorAll(VIDEO_POSTER_SEL)) {
          if (!owned(img)) continue;
          const poster = img.currentSrc || img.getAttribute("src") || "";
          const id = mediaIdOf(poster);
          const url = id && mediaIdToUrl.get(id);
          if (url) targets.push({ type: "video", url, poster });
          else pending++;
        }
        if (!targets.length && !pending) pending = 1;
      }
      // X lazy players may have an "Embedded video"/"Play Video. N seconds long"
      // node (or exact post metadata) but no HTMLVideoElement until activation.
      // Establish availability without clicking, opening a warning or saving a poster.
      if (!quote && hasVideoHint && !targets.some((t) => t.type === "video") && !pending) pending = Math.max(1, knownVideos.length);
    }
    if (getCfg("catchImage") && !quoteVideoHint) {
      for (const u of imagesIn(article, ownId)) targets.push({ type: "image", url: u });
    }
    const seen = new Set();
    const out = [];
    for (const t of targets) {
      const k = t.type + ":" + t.url;
      if (seen.has(k)) continue;
      seen.add(k);
      const ownedTarget = attributedTarget(article, t, ownId);
      if (ownedTarget.attributionPending) { pending++; pendingSource++; continue; }
      out.push(ownedTarget);
    }
    return { targets: out, pending: pending, pendingSource, hasMedia: out.length > 0 || pending > 0 };
  }

  function collectTargets(article) {
    return collectMedia(article).targets;
  }

  function findLikeButton(article) {
    const bar = findActionBar(article);
    if (!bar) return null;
    try {
      const marked = bar.querySelector('[data-engagement-action="like"]');
      if (marked && !isInQuotedTweet(marked, article)) {
        const el = marked.matches("button,a") ? marked : marked.querySelector("button,a");
        if (el && !isInQuotedTweet(el, article)) return el;
      }
      for (const el of bar.querySelectorAll("button,a")) {
        if (isInQuotedTweet(el, article)) continue;
        const testid = el.getAttribute("data-testid") || "";
        if (testid === "like" || testid === "unlike") return el;
        const l = ((el.getAttribute("aria-label") || "") + " " + (el.getAttribute("title") || "")).toLowerCase();
        if (/(^|\s)(like|unlike|liked)(\s|$)|喜欢|喜歡|点赞|點讚|讚好|いいね|좋아요|me gusta|j.aime|gefällt mir/.test(l)) return el;
      }
    } catch (e) {}
    return null;
  }

  function isLikeActive(btn) {
    if (!btn) return false;
    try {
      if (btn.matches && btn.matches('[data-testid="unlike"]')) return true;
      if (btn.getAttribute("aria-pressed") === "true") return true;
      const l = ((btn.getAttribute("aria-label") || "") + " " + (btn.getAttribute("title") || "")).toLowerCase();
      return /unlike|remove like|取消喜欢|收回喜欢|已喜欢|已讚|已赞|いいねを取り消す|좋아요 취소|no me gusta|je n.aime plus|gefällt mir nicht mehr/.test(l);
    } catch (e) { return false; }
  }

  function likeCurrentPost(article) {
    try {
      const btn = findLikeButton(article);
      if (!btn) return "missing";
      if (isLikeActive(btn)) return "already";
      btn.click();
      return "clicked";
    } catch (e) { return "failed"; }
  }

  /* =========================== 03. Eagle API, payloads & submission queue =========================== */

  let eaglePostBlockedUntil = 0;
  let eagleReadBlockedUntil = 0;
  let mediaBlockedUntil = 0;
  function retryAfterMs(headers) {
    const match = String(headers || "").match(/^retry-after\s*:\s*(.+)$/im);
    const value = match?.[1]?.trim();
    if (!value) return 30000;
    if (/^\d+(?:\.\d+)?$/.test(value)) return Math.max(1000, Number(value) * 1000);
    const until = Date.parse(value);
    return Number.isFinite(until) ? Math.max(1000, until - Date.now()) : 30000;
  }
  function rateLimitError(service, until) {
    const error = new Error(service + " 限流（429），请在约 " + Math.max(1, Math.ceil((until - Date.now()) / 1000)) + " 秒后重试");
    error.rateLimited = true;
    return error;
  }
  // One tab-wide queue. Separate simultaneous one-item clicks and collage
  // submissions must share the same normal pacing/cooldown as a batch.
  function paceSubmission(task) {
    if (queuedSubmissions >= MAX_SUBMIT_QUEUE) return Promise.reject(new Error("Eagle 提交队列已满，请稍后重试"));
    queuedSubmissions++;
    let cancelled = false, waitTimer;
    const timeout = new Promise((_, reject) => {
      waitTimer = setTimeout(() => { cancelled = true; reject(new Error("Eagle 排队超时，本项未提交")); }, SUBMIT_QUEUE_WAIT_MS);
    });
    const work = submitTail.catch(() => {}).then(async () => {
      if (cancelled) throw new Error("Eagle 排队超时，本项未提交");
      const wait = nextSubmitAt - Date.now();
      if (wait > 0) await sleep(wait);
      if (cancelled) throw new Error("Eagle 排队超时，本项未提交");
      if (Date.now() < eaglePostBlockedUntil) throw rateLimitError("Eagle", eaglePostBlockedUntil);
      clearTimeout(waitTimer); // admitted; the actual HTTP request has its own timeout
      try { return await task(); }
      finally { nextSubmitAt = Date.now() + submissionGapMs(); }
    }).finally(() => { clearTimeout(waitTimer); queuedSubmissions--; });
    submitTail = work.catch(() => {});
    return Promise.race([work, timeout]);
  }

  function gm(method, url, opts) {
    return new Promise((resolve, reject) => {
      if (typeof GM_xmlhttpRequest !== "function") return reject(new Error("no GM_xmlhttpRequest"));
      GM_xmlhttpRequest({
        method, url,
        headers: (opts && opts.headers) || {},
        data: opts && opts.data,
        timeout: (opts && opts.timeout) || 60000,
        onload: (r) => resolve(r),
        onerror: () => reject(new Error("网络错误")),
        ontimeout: () => reject(new Error("超时")),
      });
    });
  }

  async function apiGet(path, timeout) {
    if (Date.now() < eagleReadBlockedUntil) throw rateLimitError("Eagle", eagleReadBlockedUntil);
    const url = EAGLE_API + path;
    if (typeof GM_xmlhttpRequest === "function") {
      const r = await gm("GET", url, { headers: { Accept: "application/json" }, timeout });
      if (r.status >= 200 && r.status < 300) {
        try { return JSON.parse(r.responseText); } catch (e) { return null; }
      }
      if (r.status === 429) { eagleReadBlockedUntil = Date.now() + retryAfterMs(r.responseHeaders); throw rateLimitError("Eagle", eagleReadBlockedUntil); }
      throw new Error("HTTP " + r.status);
    }
    const res = await fetch(url, { headers: { Accept: "application/json" }, signal: timeout ? AbortSignal.timeout(timeout) : undefined });
    if (res.status === 429) { eagleReadBlockedUntil = Date.now() + retryAfterMs("Retry-After: " + (res.headers.get("Retry-After") || "")); throw rateLimitError("Eagle", eagleReadBlockedUntil); }
    if (!res.ok) throw new Error("Eagle 返回 HTTP " + res.status);
    return res.json();
  }

  async function apiPost(path, obj) {
    if (Date.now() < eaglePostBlockedUntil) throw rateLimitError("Eagle", eaglePostBlockedUntil);
    const url = EAGLE_API + path;
    const body = JSON.stringify(obj);
    if (typeof GM_xmlhttpRequest === "function") {
      const r = await gm("POST", url, { headers: { "Content-Type": "application/json" }, data: body });
      if (r.status >= 200 && r.status < 300) {
        try { return JSON.parse(r.responseText); } catch (e) { throw new Error("Eagle 响应格式无法识别"); }
      }
      if (r.status === 429) { eaglePostBlockedUntil = Date.now() + retryAfterMs(r.responseHeaders); throw rateLimitError("Eagle", eaglePostBlockedUntil); }
      throw new Error("Eagle 返回 HTTP " + r.status + " " + String(r.responseText || "").slice(0, 160));
    }
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body });
    if (res.status === 429) { eaglePostBlockedUntil = Date.now() + retryAfterMs("Retry-After: " + (res.headers.get("Retry-After") || "")); throw rateLimitError("Eagle", eaglePostBlockedUntil); }
    if (!res.ok) throw new Error("Eagle 返回 HTTP " + res.status);
    return res.json();
  }

  async function saveToEagle(url, name, extra, article) {
    const art = article || null;
    extra = await prepareSaveExtra(extra, art);
    const status = extra?.mediaSource || (art ? getStatusInfo(art) : null);
    const website = mediaWebsite(status, extra?.mediaTarget, extra?.collage);
    // Keep Eagle's native download notification; the in-page preview is only an
    // immediate cached cue and must not replace the user's native feedback.
    const payload = { url: url, name: name, notification: extra?.notification ?? officialNotice() };
    if (website) payload.website = website;
    else log("来源链接缺失：未识别到当前帖子的状态链接");
    if (extra && extra.folderId) payload.folderId = extra.folderId;
    const tags = [...(Array.isArray(extra?.tags) ? extra.tags : [])];
    const author = extra?.authorProfile || (art && authorProfileFor(art, status));
    if ((extra?.authorTagEnabled ?? getCfg("authorTag")) && author?.handle) tags.push("@" + author.handle.toLowerCase());
    if (tags.length) payload.tags = uniq(tags);
    // The category panel prefills the note with the auto text (the Grok
    // translation when active) and lets the user edit it, so its value is
    // final. Direct clicks have no panel and use the automatic note.
    let annotation = "";
    if (extra && typeof extra.annotation === "string") annotation = extra.annotation;
    else if (art) annotation = [annotationTextOf(art, "", extra?.mediaSource), derivedSourcesNote(extra?.derivedSources)].filter(Boolean).join("\n\n");
    if (annotation) payload.annotation = annotation;
    // Folder resolution can take time; detached collage jobs must never write
    // to a different library merely because the original X post was recycled.
    if ((extra?.collage || extra?.snapshot) && extra.libraryEpoch !== undefined) {
      await ensureCurrentLibrary();
      if (library.epoch !== extra.libraryEpoch) throw new Error("Eagle 库已切换，本项未提交");
    }
    return apiPost("/api/item/addFromURL", payload);
  }

  /* =========================== 04. Naming templates & filenames =========================== */

  function sanitizeNamePart(s) {
    return String(s == null ? "" : s).replace(/\s+/g, " ").replace(/[\\/:*?"<>|]/g, "_").trim();
  }
  const pad2 = (n) => (n < 10 ? "0" : "") + n;
  function fmtDateTime(d) {
    if (!d || isNaN(d.getTime())) return "";
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) +
      "_" + pad2(d.getHours()) + "-" + pad2(d.getMinutes());
  }

  function metaForArticle(article, mediaUrl) {
    const meta = {
      "user-name": "", "user-id": "", "status-id": "", "date-time": "",
      "full-text": "", "file-name": "", "file-type": "",
    };
    const status = getStatusInfo(article);
    if (status) {
      meta["status-id"] = status.id;
      meta["user-id"] = status.handle || "";
    }
    try {
      if (article) {
        const author = authorProfileFor(article, status);
        meta["user-id"] = author.handle;
        meta["user-name"] = author.display;

        const timeEl = ownQuery(article, "time[datetime]");
        if (timeEl) meta["date-time"] = fmtDateTime(new Date(timeEl.getAttribute("datetime")));
        // When X is showing Grok's translation, the DOM text is the translation.
        // Use the original GraphQL text for the title in that case.
        const domText = tweetTextOf(article);
        const origText = (getCfg("originalAndTranslation") && isOfficiallyTranslated(article))
          ? originalTweetText(article, meta["status-id"]) : "";
        meta["full-text"] = origText || domText;
      }
    } catch (e) {}

    if (!meta["status-id"]) {
      // Last resort for non-tweet pages/mirrors without status anchors: keep the
      // old media-id fallback so something deterministic still lands in the name.
      const mid = (function () {
        try {
          for (const v of article ? article.querySelectorAll("video") : []) {
            if (isInQuotedTweet(v, article) || isInForeignStatusCard(v, article, status && status.id)) continue;
            const id = mediaIdOf(v.getAttribute("poster") || "") || mediaIdOf(v.getAttribute("src") || "");
            if (id) return id;
          }
        } catch (e) {}
        return mediaIdOf(mediaUrl) || imgKeyOf(mediaUrl) || "";
      })();
      meta["status-id"] = mid || "";
    }

    if (mediaUrl) {
      try {
        const p = String(mediaUrl).split("?")[0];
        const base = p.split("/").pop() || "";
        const m = base.match(/^(.*)\.([A-Za-z0-9]+)$/);
        meta["file-name"] = m ? m[1] : base;
        meta["file-type"] = m ? m[2].toLowerCase() : (/pbs\.twimg\.com/.test(mediaUrl) ? "jpg" : "");
      } catch (e) {}
    }

    if (!meta["full-text"] && !quoteScopeStatus.has(article) && status?.id && parseStatusHref(location.href)?.id === status.id) {
      let s = (document.title || "").replace(/\s*[/|]\s*X\s*$/, "").replace(/^\(\d+\)\s*/, "");
      if (meta["user-id"]) s = s.replace(new RegExp("^@?" + meta["user-id"] + "\\s*"), "");
      meta["full-text"] = s.replace(/^\([^)]*\)\s*/, "").trim();
    }
    return meta;
  }

  function renderTemplate(tpl, meta) {
    let out = String(tpl || DEFAULT_TEMPLATE);
    out = out.replace(/\{([\w-]+)\}/g, (w, key) => {
      const v = meta[key];
      return v === undefined || v === null ? "" : String(v);
    });
    out = sanitizeNamePart(out)
      .replace(/\s*\[\s*\]/g, "")
      .replace(/\s*\(\s*\)/g, "")
      .replace(/\s{2,}/g, " ")
      .replace(/^[\s\-_·]+|[\s\-_·]+$/g, "")
      .trim();
    if (out.length > MAX_NAME_LEN) out = out.slice(0, MAX_NAME_LEN).trim();
    return out || "twitter media";
  }

  function buildName(article, mediaUrl, sourceStatus = null) {
    const meta = metaForArticle(article, mediaUrl);
    if (sourceStatus && sourceStatus.id !== getStatusInfo(article)?.id) {
      const sourceAuthor = authorProfileFor(article, sourceStatus);
      meta["user-name"] = sourceAuthor.display;
      meta["user-id"] = sourceAuthor.handle;
      meta["status-id"] = sourceStatus.id;
      meta["date-time"] = "";
      meta["full-text"] = originalTweetText(null, sourceStatus.id) || meta["file-name"] || sourceStatus.id;
    }
    return renderTemplate(getCfg("nameTemplate") || DEFAULT_TEMPLATE, meta);
  }

  // Add name-01, name-02 suffixes when a post has multiple media.
  // Keep single-item names clean without a suffix.
  function applySeq(name, index, total, digits) {
    if (!total || total <= 1) return name;
    const width = digits || String(total).length;
    const n = String(index + 1).padStart(Math.max(2, width), "0");
    return name + "-" + n;
  }

  function targetFileName(base, index, total) {
    const safeBase = sanitizeNamePart(base) || "twitter media";
    const suffixLength = applySeq("", index, total).length;
    return applySeq(safeBase.slice(0, MAX_NAME_LEN - suffixLength).trim(), index, total);
  }

  /* =========================== 05. Library identity, membership & asset receipts =========================== */

  const savedIds = new Set();
  let assetReceipts = null;
  const MAX_ASSET_RECEIPTS = 2000;
  function receiptMap() {
    if (!assetReceipts) {
      const saved = getCfg("assetReceipts");
      assetReceipts = new Map(Array.isArray(saved) ? saved.filter((r) => Array.isArray(r) && r.length === 2 && typeof r[0] === "string" && r[1]?.itemId).slice(-MAX_ASSET_RECEIPTS) : []);
    }
    return assetReceipts;
  }
  function rememberAssetReceipt(entry, it, fallbackStatus) {
    if (!it?.id || entry.collage) return;
    const key = entry.mediaKey || mediaKey(entry.url);
    const sid = entry.sourceStatusId || fallbackStatus;
    if (!key || !sid || statusIdOfUrl(it.url) !== sid || itemMediaType(it) !== entry.type) return;
    const map = receiptMap();
    map.delete(key); map.set(key, { itemId: String(it.id), sourceStatusId: sid, type: entry.type, bindingVersion: 2, libraryIdentity: library.identity || null, sessionEpoch: library.identity ? null : library.receiptEpoch });
    while (map.size > MAX_ASSET_RECEIPTS) map.delete(map.keys().next().value);
    setCfg("assetReceipts", Array.from(map.entries()));
  }
  function sourceHasUniqueAsset(target, sourceId) {
    const all = postMediaById.get(sourceId);
    if (!all?.complete) return false; // legacy entities may expose only the first image
    const entries = all.filter((entry) => entry.type === target.type);
    return entries.length === 1 && !!entries[0].url && mediaKey(entries[0].url) === mediaKey(target.url);
  }
  function targetOrdinal(target, sid) {
    const kind = target.sourceStatus?.mediaKind || target.sourceMediaKind || target.mediaKind;
    const index = target.sourceStatus?.mediaIndex || target.sourceMediaIndex || target.mediaIndex;
    if (["photo", "video"].includes(kind) && Number.isSafeInteger(index) && index > 0) return { kind, index };
    const own = (postMediaById.get(sid) || []).find((entry) => entry.url && mediaKey(entry.url) === mediaKey(target.url));
    return ["photo", "video"].includes(own?.mediaKind) && Number.isSafeInteger(own.mediaIndex) && own.mediaIndex > 0 ? { kind: own.mediaKind, index: own.mediaIndex } : null;
  }
  // The Eagle source link opens the exact original asset, not just its tweet.
  // Keep the canonical post URL separately for author/annotation and collage.
  function mediaWebsite(status, target, collage) {
    const base = status?.url || "";
    if (!base || !target || collage) return base;
    const ordinal = targetOrdinal(target, status.id);
    return ordinal ? base + "/" + ordinal.kind + "/" + ordinal.index : base;
  }
  function ordinalCompatible(target, item, sid) {
    const ref = mediaPermalink(item.url);
    if (!ref || ref.id !== sid) return true;
    const ordinal = targetOrdinal(target, sid);
    if (ordinal) return ordinal.kind === ref.mediaKind && ordinal.index === ref.mediaIndex;
    const kind = target.type === "image" ? "photo" : "video";
    return ref.mediaKind === kind && ref.mediaIndex === 1 && (target.sourceUnique || sourceHasUniqueAsset(target, sid));
  }
  function exactAssetReceipt(target, fallbackStatus) {
    const key = mediaKey(target.url);
    if (!key) return null;
    const direct = library.mediaItems.get(key);
    if (direct && itemMediaType(direct) === target.type && !isDerivedItem(direct)) return direct;
    const sid = target.sourceStatus?.id || target.sourceStatusId || fallbackStatus;
    if (!sid) return null;
    const record = receiptMap().get(key);
    const sameLibrary = library.identity ? record?.libraryIdentity === library.identity : record?.sessionEpoch === library.receiptEpoch;
    const verified = sameLibrary && record?.bindingVersion === 2 && record.sourceStatusId === sid && record.type === target.type && library.items.get(record.itemId);
    if (verified && statusIdOfUrl(verified.url) === sid && itemMediaType(verified) === target.type && !isDerivedItem(verified) && ordinalCompatible(target, verified, sid)) return verified;
    const { kind: mediaKind, index: mediaIndex } = targetOrdinal(target, sid) || {};
    if (mediaKind && mediaIndex) {
      const ordinal = Array.from(library.status.get(sid)?.values() || []).find((it) => {
        const ref = mediaPermalink(it.url);
        return ref?.id === sid && ref.mediaKind === mediaKind && ref.mediaIndex === mediaIndex && itemMediaType(it) === target.type && !isDerivedItem(it);
      });
      if (ordinal) return ordinal;
    }
    // Only when the original post's own loaded media list proves exactly one
    // asset of this type may an older renamed original-post save stand in for
    // the asset ID. A multi-image post's membership alone never proves which.
    if (sourceHasUniqueAsset(target, sid)) return Array.from(library.status.get(sid)?.values() || []).find((it) => itemMediaType(it) === target.type && !isDerivedItem(it) && ordinalCompatible(target, it, sid)) || null;
    return null;
  }
  const library = {
    loaded: false,
    loading: null,
    refreshing: null,
    lastRefresh: 0,
    items: new Map(),        // item key -> item
    mediaItems: new Map(),   // media key -> item (only if Eagle kept a media URL)
    nameItems: new Map(),    // normalized name (without leading @) -> item
    status: new Map(),       // tweet status id -> Map<item key, item>
    nextPage: 0,
    hasMore: false,
    loadingMore: null,
    hydrateTimer: null,
    identity: undefined,     // exact path from the currently open library (V2)
    epoch: 0,
    receiptEpoch: String(Date.now()) + ":" + Math.random(),
    recentKeys: new Set(),
    recentValid: false,
    identityProbe: null,
    identityMode: "auto",
  };

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function mediaKey(u) {
    const v = mediaIdOf(u);
    if (v) return "v:" + v;
    const i = imgKeyOf(u);
    if (i) return "i:" + i;
    return null;
  }

  function statusIdOfUrl(u) {
    return parseStatusHref(u)?.id || null;
  }

  function isCollageItem(it) {
    // Legacy tags/hashes are read-only compatibility. New PNGs keep the
    // canonical URL and a stable filename suffix even after a manual rename
    // in the save dialog. Ambiguous PNGs bearing the suffix are excluded from
    // original-asset receipts rather than accidentally skipping an original.
    return !!it?.collage || String(it?.url || "").endsWith(COLLAGE_LINK_HASH) ||
      (Array.isArray(it?.tags) && it.tags.includes(COLLAGE_TAG)) ||
      (String(it?.ext || "").toLowerCase() === "png" && !!statusIdOfUrl(it?.url) && / 拼图$/.test(String(it?.name || "")));
  }
  let snapshotReceiptIds=null;
  function snapshotReceiptMap(){
    if(!snapshotReceiptIds){
      const stored=getCfg("snapshotReceiptIds");
      snapshotReceiptIds=new Map(Array.isArray(stored)?stored.filter(row=>Array.isArray(row)&&row.length===2&&typeof row[0]==="string"&&typeof row[1]==="string").slice(-1000):[]);
    }
    return snapshotReceiptIds;
  }
  function snapshotReceiptKey(it){
    return library.identity&&it?.id?library.identity+"|"+String(it.id):"";
  }
  function rememberSnapshotReceipt(it,statusId){
    const key=snapshotReceiptKey(it);if(!key||!statusId)return;
    const map=snapshotReceiptMap();map.delete(key);map.set(key,String(statusId));
    while(map.size>1000)map.delete(map.keys().next().value);
    setCfg("snapshotReceiptIds",Array.from(map.entries()));
  }
  function isSnapshotItem(it) {
    if (it?.snapshot)return true;
    const statusId=statusIdOfUrl(it?.url),key=snapshotReceiptKey(it);
    return String(it?.ext||"").toLowerCase()==="png"&&!!statusId&&(
      (key&&snapshotReceiptMap().get(key)===statusId)||
      / \d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z 可见内容快照$/.test(String(it?.name||"")));
  }
  function isDerivedItem(it) { return isCollageItem(it)||isSnapshotItem(it); }
  function snapshotFileName(name,capturedAt) {
    const suffix=" "+new Date(capturedAt).toISOString().replace(/:/g,"-")+" 可见内容快照";
    const base=sanitizeNamePart(name).replace(/ \d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z 可见内容快照$/,"").trim()||"X";
    return base.slice(0,MAX_NAME_LEN-suffix.length).trim()+suffix;
  }
  function collageFileName(name) {
    const base = sanitizeNamePart(name).replace(/ 拼图$/, "").trim() || "twitter media";
    return base.slice(0,MAX_NAME_LEN-3).trim() + " 拼图";
  }

  // Eagle stores `website` in item.url (not the media URL), so:
  //   - plugin saves now carry the canonical tweet link -> indexed by status id
  //   - official drag saves carry the same kind of tweet link -> also by status id
  //   - legacy home-page links carry no asset identity; names are diagnostic only
  //   - any items whose url really is a media URL -> indexed by media id as before
  function normalizeNameKey(s) {
    return nameForMatch(s).replace(/^@+/, "");
  }

  function itemKeyOf(it, nameKey) {
    if (it && it.id) return String(it.id);
    return [nameKey || "", String((it && it.url) || ""), String((it && it.size) || ""), String((it && it.btime) || "")].join("|");
  }

  function forgetItem(key) {
    const old = library.items.get(key);
    if (!old) return;
    library.items.delete(key);
    const name = normalizeNameKey(old.name), asset = mediaKey(old.url), sid = statusIdOfUrl(old.url);
    if (library.nameItems.get(name) === old) library.nameItems.delete(name);
    if (library.mediaItems.get(asset) === old) library.mediaItems.delete(asset);
    const group = sid && library.status.get(sid);
    if (group) { group.delete(key); if (!group.size) library.status.delete(sid); }
  }

  function invalidateLibraryIndex() {
    library.epoch++;
    library.receiptEpoch = String(Date.now()) + ":" + Math.random();
    library.loaded = false; library.nextPage = 0; library.hasMore = false;
    library.recentKeys.clear(); library.recentValid = false; savedIds.clear();
    library.items.clear(); library.mediaItems.clear(); library.nameItems.clear(); library.status.clear();
    foldersCache = null; tagsCache = null;
    // Pending requests were accepted against a previous library. Never claim a
    // later item in the new library as their receipt, nor keep its buttons busy.
    for (const group of Array.from(pendingSaveGroups)) {
      pendingSaveGroups.delete(group); clearTimeout(group.timeout);
      try { group.onTimeout?.(); } catch (e) {}
    }
    pendingClaimedItemKeys.clear();
    scheduleButtonSync();
  }

  async function ensureCurrentLibrary() {
    if (library.identityProbe) return library.identityProbe;
    const probe = (async () => {
      let path = null;
      if (library.identityMode !== "legacy" && library.identityMode !== "none") {
        try {
          const r = await apiGet("/api/v2/library/info", 1500);
          if (r?.status === "success" && typeof r.data?.path === "string" && r.data.path.trim()) { path = r.data.path; library.identityMode = "v2"; }
          else library.identityMode = "legacy";
        } catch (error) { if (/HTTP\s+(?:404|405)/i.test(String(error?.message))) library.identityMode = "legacy"; }
      }
      if (!path && (library.identityMode === "auto" || library.identityMode === "legacy")) {
        try {
          const r = await apiGet("/api/library/info", 1500);
          if (r?.status === "success" && typeof r.data?.path === "string" && r.data.path.trim()) { path = r.data.path; library.identityMode = "legacy"; }
          else if (r?.status === "success") library.identityMode = "none";
        } catch (error) { if (/HTTP\s+(?:404|405)/i.test(String(error?.message))) library.identityMode = "none"; }
      }
      if (library.identity !== undefined && library.identity !== path) invalidateLibraryIndex();
      library.identity = path;
      return path;
    })();
    library.identityProbe = probe;
    try { return await probe; } finally { if (library.identityProbe === probe) library.identityProbe = null; }
  }

  function indexRecentPage(arr) {
    const keys = new Set(arr.filter((it) => it && !it.isDeleted).map((it) => itemKeyOf(it, normalizeNameKey(it.name))));
    // V1 has no reliable library path. Non-overlapping recent inventories (or
    // an empty current library) are sufficient reason to discard old state,
    // not proof of shared identity. Older candidates are verified on click.
    if (!library.identity && library.items.size && (!keys.size || (library.recentKeys.size && !Array.from(keys).some((key) => library.recentKeys.has(key))))) invalidateLibraryIndex();
    library.recentKeys = keys;
    library.recentValid = true;
    for (const it of arr) { try { indexItem(it); } catch (e) {} }
  }

  function indexItem(it) {
    if (!it) return null;
    const nm = normalizeNameKey(it.name);
    const key = itemKeyOf(it, nm);
    if (library.items.has(key)) forgetItem(key);
    if (it.isDeleted) return null;
    // Keep only the fields needed for exact membership checks and opening.
    // Full Eagle records (annotations, paths, sizes, etc.) stay out of RAM.
    const rec = { id: it.id, name: it.name || "", url: it.url || "", ext: it.ext || "", collage: isCollageItem(it), snapshot:isSnapshotItem(it) };
    library.items.set(key, rec);
    if (nm) library.nameItems.set(nm, rec);
    const mk = mediaKey(rec.url);
    if (mk) library.mediaItems.set(mk, rec);
    const sid = statusIdOfUrl(rec.url);
    if (sid) {
      let m = library.status.get(sid);
      if (!m) { m = new Map(); library.status.set(sid, m); }
      m.set(key, rec);
    }
    return rec;
  }

  // Eagle's `offset` is a PAGE index (it does `items.slice(limit * offset)`), not
  // an item offset. Passing an item count here silently returned page 0 only and
  // left every item beyond the first 1000 invisible to saved-state detection.
  async function fetchLibraryPage(page, limit, timeout) {
    const res = await apiGet("/api/item/list?limit=" + limit + "&offset=" + page + "&orderBy=CREATEDATE", timeout);
    if (!Array.isArray(res?.data)) throw new Error("Eagle library page is unavailable");
    return res.data;
  }

  async function loadLibraryIndex() {
    if (library.loaded) return;
    if (library.loading) return library.loading;
    library.loading = (async () => {
      try {
        await ensureCurrentLibrary();
        const epoch = library.epoch;
        const limit = 1000;
        // First page gives fast first paint. Remaining pages hydrate on idle
        // callbacks to a complete lightweight index; hidden tabs pause.
        const arr = await fetchLibraryPage(0, limit, 5000);
        if (epoch !== library.epoch) return;
        indexRecentPage(arr);
        resolvePendingSaveGroups(arr.slice(0, 100));
        library.nextPage = 1;
        library.hasMore = arr.length === limit;
        library.loaded = true;
        library.lastRefresh = Date.now();
        log("库索引完成，条目", library.items.size, "推文", library.status.size);
      } catch (e) {
        library.recentValid = false;
        log("库索引失败（判重降级）", e.message);
      } finally {
        library.loading = null;
        syncAllButtons();
        if (library.hasMore) scheduleLibraryHydration(50);
      }
    })();
    return library.loading;
  }

  async function loadNextLibraryPage() {
    if (library.loadingMore) return library.loadingMore;
    if (document.hidden || !library.loaded || !library.hasMore ||
        library.loading || library.refreshing) return;
    library.loadingMore = (async () => {
      try {
        await ensureCurrentLibrary();
        if (!library.loaded || !library.hasMore) return false;
        const epoch = library.epoch;
        const arr = await fetchLibraryPage(library.nextPage, 1000, 5000);
        if (epoch !== library.epoch) return false;
        for (const it of arr) { try { indexItem(it); } catch (e) {} }
        library.nextPage++;
        if (arr.length < 1000) library.hasMore = false;
        if (arr.length) scheduleButtonSync();
        return true;
      } catch (e) { return false; } finally { library.loadingMore = null; }
    })();
    if (await library.loadingMore) scheduleLibraryHydration(120);
  }

  let librarySyncTimer = null;

  function scheduleButtonSync() {
    if (librarySyncTimer != null) return;
    librarySyncTimer = setTimeout(() => { librarySyncTimer = null; syncAllButtons(); }, 250);
  }

  function scheduleLibraryHydration(delay) {
    if (document.hidden || library.hydrateTimer != null || !library.loaded || !library.hasMore) return;
    const wait = delay == null ? 120 : delay;
    const schedule = (typeof requestIdleCallback === "function")
      ? (cb) => requestIdleCallback(cb, { timeout: 1500 })
      : (cb) => setTimeout(cb, wait);
    library.hydrateTimer = schedule(() => {
      library.hydrateTimer = null;
      loadNextLibraryPage().catch(() => {});
    });
    // requestIdleCallback returns a number, not a timer handle; the guard above
    // treats any non-null value as pending and the callback clears it.
  }

  // Share the next history page with background indexing and bound click latency.
  async function waitForLibraryHistory() {
    let timer;
    try {
      await Promise.race([loadNextLibraryPage(), new Promise((resolve) => { timer = setTimeout(resolve, 1200); })]);
    } finally { clearTimeout(timer); }
  }

  // Cheap incremental refresh: only the newest items, used on a timer / focus
  // so saves made by the official drag-and-drop extension turn the button green.
  async function refreshLibrary(limit) {
    if (library.loading) return library.loading;
    if (!library.loaded) return loadLibraryIndex();
    if (library.refreshing) return library.refreshing;
    library.refreshing = (async () => {
      try {
        await ensureCurrentLibrary();
        const epoch = library.epoch, starting = library.loaded;
        const pageLimit = starting ? Math.min(limit || 100, 500) : 1000;
        let arr = await fetchLibraryPage(0, pageLimit, 5000);
        if (epoch !== library.epoch) return null;
        indexRecentPage(arr);
        if (!library.loaded) {
          // A legacy page may reveal a switch only after the first request.
          // Fetch the complete first history page so hydration cannot skip data.
          const newEpoch = library.epoch;
          if (pageLimit !== 1000 && arr.length === pageLimit) {
            arr = await fetchLibraryPage(0, 1000, 5000);
            if (newEpoch !== library.epoch) return null;
            indexRecentPage(arr);
          }
          library.loaded = true; library.nextPage = 1; library.hasMore = arr.length === 1000;
          if (library.hasMore) scheduleLibraryHydration(120);
        }
        resolvePendingSaveGroups(arr.slice(0, 100));
        library.lastRefresh = Date.now();
        return arr;
      } catch (e) { library.recentValid = false; }
      finally { library.refreshing = null; }
    })();
    return library.refreshing;
  }

  function itemMediaType(it) {
    const ext = String(it.ext || "").toLowerCase();
    if (VIDEO_EXTS.includes(ext)) return "video";
    if (IMAGE_EXTS.includes(ext)) return "image";
    return "";
  }

  function targetFileNameFor(article, target, index, total) {
    const sourceId = target.sourceStatus?.id || getStatusInfo(article)?.id;
    const all = postMediaById.get(sourceId);
    const ownIndex = all?.complete && all.findIndex((entry) => entry.url && mediaKey(entry.url) === mediaKey(target.url));
    if (typeof ownIndex === "number" && ownIndex >= 0) { index = ownIndex; total = all.length; }
    return targetFileName(buildName(article, target.url, target.sourceStatus), index, total);
  }

  function dedupCandidate(article, target) {
    const sid = getStatusInfo(article)?.id;
    const exact = exactAssetReceipt(target, sid);
    if (exact) return exact;
    if (target.sourceStatus && target.sourceStatus.id !== sid) return null;
    const key = mediaKey(target.url), direct = key && library.mediaItems.get(key);
    if (direct && !isDerivedItem(direct) && (!direct.ext || itemMediaType(direct) === target.type)) return direct;
    // A matching filename and type on a home-page link cannot identify the
    // originating post or its asset. Prefer a possible duplicate to a lost save.
    return null;
  }
  function unsavedTargets(article, media) {
    return media.targets.filter((target) => media.unverifiedTargets?.has(target.url) || !dedupCandidate(article, target));
  }

  async function revalidateCachedCandidates(article, media) {
    const checked = new Set(library.recentValid ? library.recentKeys : []);
    media.unverifiedTargets = new Set();
    const startEpoch = library.epoch;
    for (const target of media.targets) {
      for (let attempts = 0; attempts < 12; attempts++) {
        if (startEpoch !== library.epoch) return;
        const candidate = dedupCandidate(article, target);
        if (!candidate) break;
        const key = itemKeyOf(candidate, normalizeNameKey(candidate.name));
        if (checked.has(key)) break;
        if (!candidate.id) { forgetItem(key); continue; }
        // The current recent page already proves its membership. Historical
        // candidates must be checked against Eagle itself before skipping.
        let verified = null;
        try {
          const r = await apiGet("/api/item/info?id=" + encodeURIComponent(candidate.id), 1500);
          if (r?.status === "success" && String(r.data?.id) === String(candidate.id) && !r.data.isDeleted) verified = r.data;
        } catch (e) {}
        if (startEpoch !== library.epoch) return;
        forgetItem(key);
        if (verified) { indexItem(verified); checked.add(key); }
      }
      const residual = dedupCandidate(article, target);
      if (residual && !checked.has(itemKeyOf(residual, normalizeNameKey(residual.name)))) media.unverifiedTargets.add(target.url);
    }
  }

  function isArticleSaved(article, media) {
    return !media.pending && media.targets.length > 0 && !unsavedTargets(article, media).length;
  }

  function nameForMatch(s) {
    return String(s == null ? "" : s).replace(/\s+/g, " ").trim().toLowerCase();
  }

  /* =========================== 06. Scoped styles & native layout =========================== */

  const CSS = `
.eagle-bar-wrap{ display:inline-flex; align-items:center; justify-content:flex-start; flex:0 0 auto; align-self:center; height:var(--eagle-slot-h,31px); width:auto; line-height:0; margin:0; padding:0; gap:0; overflow:visible; }
/* Grok may sit ~6px high because its link/button uses inline baseline alignment.
   Only touch action rows that contain an Eagle wrapper; center that Grok control
   without changing sizes, spacing, or other icons. */
div[role="group"]:has(.eagle-bar-wrap){ align-items:center; }
div[role="group"]:has(.eagle-bar-wrap) :is([data-engagement-action="grok"]:not(.contents), button[aria-label*="Grok" i], a[aria-label*="Grok" i], a[href*="/i/grok"], a[href*="/grok"], [data-testid*="grok" i]:not(.contents)){
  display:inline-flex; align-items:center; justify-content:center; align-self:center;
  line-height:1; vertical-align:middle;
}
div[role="group"]:has(.eagle-bar-wrap) :is([data-engagement-action="grok"]:not(.contents), button[aria-label*="Grok" i], a[aria-label*="Grok" i], a[href*="/i/grok"], a[href*="/grok"], [data-testid*="grok" i]:not(.contents)) svg{
  display:block; margin-top:0; margin-bottom:0; vertical-align:middle;
}
.eagle-bar-btn{
  position:relative;
  display:inline-flex; align-items:center; justify-content:center;
  width:var(--eagle-slot-w,31px); height:var(--eagle-slot-h,31px);
  padding:0; margin:0; border:0; border-radius:9999px; box-sizing:border-box;
  background:transparent; color:var(--eagle-native-fg,var(--x-fg-secondary,#536471)); cursor:pointer; flex:0 0 auto;
  --eagle-tone:var(--x-fg-brand,#1D9BF0);
  transition:color .15s;
  -webkit-tap-highlight-color:transparent;
}
.eagle-bar-wrap[data-eagle-flow="flex"]{ display:contents; }
.eagle-bar-wrap[data-eagle-flow="flex"] > .eagle-bar-btn{ align-self:center; }
.eagle-bar-wrap[data-eagle-packed] > .eagle-bar-btn:first-child{ margin-inline-start:var(--eagle-leading,0px); }
.eagle-bar-btn::before{
  content:""; position:absolute; left:50%; top:50%;
  width:var(--eagle-ring-size,var(--eagle-slot-w,31px)); height:var(--eagle-ring-size,var(--eagle-slot-w,31px));
  transform:translate(-50%,-50%); border-radius:9999px; background-color:transparent;
  transition:background-color .15s; pointer-events:none; z-index:0;
}
.eagle-bar-btn:hover,.eagle-bar-btn:focus-visible,.eagle-bar-btn.eagle-tip-show{ color:var(--eagle-tone); z-index:20; }
.eagle-bar-btn:hover::before,.eagle-bar-btn:focus-visible::before{ background-color:rgba(29,155,240,.10); background-color:color-mix(in srgb,var(--eagle-tone) 10%,transparent); }
.eagle-bar-btn:focus-visible{ outline:2px solid var(--eagle-tone); outline-offset:2px; }
.eagle-bar-btn svg{ position:relative; z-index:1; width:var(--eagle-icon,18.75px); height:var(--eagle-icon,18.75px); display:block; fill:currentColor; }
.eagle-bar-btn.eagle-saved{ color:var(--x-fg-success,#00BA7C); --eagle-tone:var(--x-fg-success,#00BA7C); }
.eagle-bar-btn.eagle-busy{ color:var(--x-fg-warning,#F7B928); --eagle-tone:var(--x-fg-warning,#F7B928); }
.eagle-bar-btn.eagle-pending{ color:var(--x-fg-brand,#1D9BF0); }
.eagle-bar-btn.eagle-fail{ color:var(--x-fg-destructive,#F4212E); --eagle-tone:var(--x-fg-destructive,#F4212E); }
.eagle-bar-btn.eagle-waiting{ color:var(--eagle-native-fg,var(--x-fg-secondary,#536471)); --eagle-tone:var(--x-fg-brand,#1D9BF0); }
.eagle-bar-btn:hover.eagle-waiting{ color:var(--x-fg-brand,#1D9BF0); }
.eagle-bar-btn.eagle-checking{ color:var(--eagle-native-fg,var(--x-fg-secondary,#536471)); --eagle-tone:var(--x-fg-brand,#1D9BF0); }
.eagle-bar-btn:hover.eagle-checking{ color:var(--x-fg-brand,#1D9BF0); }
.eagle-tip-bubble{
  position:fixed; z-index:2147483600; pointer-events:none; opacity:0;
  transition:opacity .12s ease;
  display:block; box-sizing:border-box; width:max-content; max-width:min(320px,calc(100vw - 16px)); height:auto; min-height:22px;
  padding:4px 9px;
  border-radius:999px;
  background:var(--x-tooltip-bg,#303030); color:var(--x-tooltip-fg,#fff);
  font-family:var(--x-font-sans,TwitterChirp,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif);
  font-weight:400;
  font-size:12px;
  line-height:1.4;
  white-space:normal; overflow-wrap:anywhere; text-align:center;
  box-shadow:0 2px 6px rgba(0,0,0,.12);
}
.eagle-tip-bubble.show{ opacity:1; }

/* ===== Panels: category dialog keeps Eagle's light card; settings uses XDS tokens =====
   Use the maximum 32-bit z-index and !important on key overrides.
   X layers high z-index surfaces, so weak overrides make panels appear missing. */
.eagle-panel-mask{
  position:fixed !important; inset:0 !important; top:0 !important; left:0 !important;
  width:100vw !important; height:100vh !important;
  background:rgba(0,0,0,.45) !important;
  z-index:2147483647 !important;
  display:flex !important; align-items:center !important; justify-content:center !important;
  font:13px/1.6 system-ui,"Segoe UI","Microsoft YaHei",sans-serif !important;
  direction:ltr !important;
}
.eagle-panel{
  width:560px; max-width:94vw; max-height:88vh; overflow:auto;
  background:#fff !important; color:#1a1a1a !important; border-radius:14px;
  box-shadow:0 20px 60px rgba(0,0,0,.35);
  text-align:left !important;
}
.eagle-panel-head{ display:flex; align-items:center; gap:10px; padding:16px 20px 10px; font-size:16px; font-weight:600; }
.eagle-panel-head svg{ width:20px; height:20px; flex:0 0 auto; }
.eagle-panel-body{ padding:4px 16px 18px; }
.eagle-card{ border:1px solid #e6e6e6; border-radius:12px; padding:14px 16px; margin-bottom:14px; background:#fafafa; }
.eagle-panel-body > .eagle-card:last-child{ margin-bottom:0; }
.eagle-card-title{ font-size:13px; color:#666; margin-bottom:10px; }
.eagle-seg{ display:flex; gap:10px; }
.eagle-seg-item{
  flex:1; border:1px solid #e0e0e0; border-radius:10px; background:#fff;
  padding:10px 8px; text-align:center; cursor:pointer; transition:all .15s;
  display:flex; flex-direction:column; align-items:center; gap:6px;
}
.eagle-seg-item:hover{ border-color:#c9d9ee; }
.eagle-seg-item.on{ border-color:#3B9BFF; box-shadow:0 0 0 1px #3B9BFF inset; color:#3B9BFF; }
.eagle-seg-item .ico{ width:40px; height:30px; display:block; }
.eagle-seg-item .lbl{ font-size:12.5px; }
.eagle-row{ display:flex; align-items:flex-start; gap:14px; padding:11px 0; border-top:1px solid #ececec; }
.eagle-card .eagle-row:first-child{ border-top:0; padding-top:2px; }
.eagle-row .txt{ flex:1; min-width:0; }
.eagle-row .ttl{ font-size:13.5px; font-weight:600; color:#1a1a1a; }
.eagle-row .desc{ font-size:12.5px; color:#8a8a8a; margin-top:2px; }
.eagle-switch{ position:relative; width:44px; height:24px; flex:0 0 auto; margin-top:1px; }
.eagle-switch input{ opacity:0; width:0; height:0; position:absolute; }
.eagle-switch .slider{ position:absolute; inset:0; background:#d8d8d8; border-radius:999px; transition:background .2s; cursor:pointer; }
.eagle-switch .slider::before{
  content:""; position:absolute; width:18px; height:18px; left:3px; top:3px;
  background:#fff; border-radius:50%; transition:transform .2s; box-shadow:0 1px 3px rgba(0,0,0,.25);
}
.eagle-switch input:checked + .slider{ background:#3B9BFF; }
.eagle-switch input:checked + .slider::before{ transform:translateX(20px); }
.eagle-switch input:focus-visible + .slider{ outline:2px solid var(--x-fg-brand,#1D9BF0); outline-offset:2px; }
.eagle-tpl{
  width:100%; box-sizing:border-box; border:1px solid #dcdcdc; border-radius:9px;
  padding:calc(var(--spacing,4px) * 2.5) calc(var(--spacing,4px) * 3);
  font:13px/20px Consolas,monospace; color:#1a1a1a; background:#fff;
  resize:vertical; min-height:56px; outline:none;
}
.eagle-tpl:focus{ border-color:#3B9BFF; }
.eagle-ph{ display:flex; flex-wrap:wrap; gap:8px; margin-top:10px; }
.eagle-ph span,.eagle-ph button{
  border:1px solid #d5e3f5; background:#f2f7ff; color:#3B6FB5;
  border-radius:999px; padding:4px 12px; font-family:inherit; font-size:12px; line-height:16px; font-weight:400; cursor:pointer;
}
.eagle-ph span:hover,.eagle-ph button:hover{ background:#e3eeff; border-color:#3B9BFF; }
.eagle-preview{
  margin-top:10px; background:#f5f5f5; border:1px solid #e6e6e6; border-radius:9px;
  padding:9px 11px; font:12.5px/1.55 Consolas,monospace; color:#2b6cb0; word-break:break-all;
}
.eagle-panel-foot{ display:flex; justify-content:space-between; align-items:center; gap:10px; padding:12px 20px 16px; border-top:1px solid #eee; }
.eagle-panel-foot .hint{ font-size:12px; color:#8a8a8a; }
.eagle-btn{ border-radius:9px; padding:9px 20px; font:13px/1 inherit; cursor:pointer; border:1px solid transparent; }
.eagle-btn.primary{ background:#3B9BFF; color:#fff; }
.eagle-btn.primary:hover{ background:#2f8ce8; }
.eagle-btn.ghost{ background:#fff; color:#555; border-color:#dcdcdc; }
.eagle-btn.ghost:hover{ border-color:#bbb; color:#222; }

/* Settings dialog only: XDS-style surface, type scale, spacing and controls.
   Category dialog keeps its existing Eagle-light card layout. */
.eagle-settings-mask{ background:rgba(0,0,0,.5) !important; backdrop-filter:blur(2px); }
.eagle-panel.eagle-settings{
  width:560px; max-width:94vw; max-height:88vh; border-radius:16px;
  background:var(--x-modal-bg,var(--x-bg-primary,#fff)) !important;
  color:var(--x-fg-primary,#0f1419) !important;
  border:1px solid var(--x-border-divider,rgba(128,128,128,.22));
  font-family:var(--x-font-sans,TwitterChirp,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif) !important;
  font-size:14px; line-height:20px;
  box-shadow:0 16px 48px rgba(0,0,0,.28);
}
.eagle-settings .eagle-panel-head{ gap:8px; padding:calc(var(--spacing,4px) * 5) calc(var(--spacing,4px) * 6) calc(var(--spacing,4px) * 2); font-size:18px; line-height:24px; font-weight:800; color:var(--x-fg-primary,#0f1419); }
.eagle-settings .eagle-panel-head svg{ width:22px; height:22px; flex:0 0 auto; color:var(--x-fg-primary,#0f1419); }
.eagle-settings .eagle-panel-body{ display:flex; flex-direction:column; gap:calc(var(--spacing,4px) * 3); padding:calc(var(--spacing,4px) * 2) calc(var(--spacing,4px) * 6) calc(var(--spacing,4px) * 5); }
.eagle-settings .eagle-card{ margin:0; padding:calc(var(--spacing,4px) * 4); border:1px solid var(--x-border-divider,rgba(128,128,128,.22)); border-radius:12px; background:transparent; }
.eagle-settings .eagle-settings-group{ padding:0; }
.eagle-snapshot-action{width:100%;min-height:38px;margin-bottom:2px;}
.eagle-section-title{ cursor:pointer; padding:12px 14px; font:600 14px/20px var(--x-font-sans,system-ui,sans-serif); }
.eagle-section-title:focus-visible{ outline:2px solid #1d9bf0; outline-offset:-3px; border-radius:11px; }
.eagle-section-content{ padding:0 14px 12px; }
.eagle-settings .eagle-card-title{ margin:0 0 calc(var(--spacing,4px) * 2); font-size:13px; line-height:18px; font-weight:700; color:var(--x-fg-secondary,#536471); }
.eagle-settings .eagle-seg{ gap:calc(var(--spacing,4px) * 2); }
.eagle-settings .eagle-seg-item{ gap:calc(var(--spacing,4px) * 2); padding:calc(var(--spacing,4px) * 3) calc(var(--spacing,4px) * 2); border:1px solid var(--x-border-hover,rgba(128,128,128,.28)); border-radius:10px; background:transparent; color:var(--x-fg-secondary,#536471); transition:border-color .15s,background-color .15s,color .15s; }
.eagle-settings .eagle-seg-item:hover{ border-color:var(--x-fg-brand,#1D9BF0); background:rgba(29,155,240,.05); background:color-mix(in srgb,var(--x-fg-brand,#1D9BF0) 5%,transparent); }
.eagle-settings .eagle-seg-item.on{ border-color:var(--x-fg-brand,#1D9BF0); box-shadow:0 0 0 1px var(--x-fg-brand,#1D9BF0) inset; background:rgba(29,155,240,.08); background:color-mix(in srgb,var(--x-fg-brand,#1D9BF0) 8%,transparent); color:var(--x-fg-brand,#1D9BF0); }
.eagle-settings .eagle-seg-item .lbl{ font-size:12px; line-height:16px; font-weight:600; }
.eagle-settings .eagle-row{ gap:calc(var(--spacing,4px) * 3); padding:calc(var(--spacing,4px) * 3) 0; border-top:1px solid var(--x-border-divider,rgba(128,128,128,.18)); }
.eagle-settings .eagle-card .eagle-row:first-child{ padding-top:0; border-top:0; }
.eagle-settings .eagle-card .eagle-row:last-child{ padding-bottom:0; }
.eagle-settings .eagle-row .ttl{ font-size:14px; line-height:20px; font-weight:600; color:var(--x-fg-primary,#0f1419); }
.eagle-settings .eagle-row .desc{ margin-top:var(--spacing,4px); font-size:12px; line-height:18px; color:var(--x-fg-secondary,#536471); }
.eagle-settings .eagle-switch{ width:44px; height:24px; margin-top:0; }
.eagle-settings .eagle-switch .slider{ background:var(--x-border-active,rgba(128,128,128,.35)); }
.eagle-settings .eagle-switch input:checked + .slider{ background:var(--x-fg-brand,#1D9BF0); }
.eagle-settings .eagle-tpl{ width:100%; box-sizing:border-box; min-height:72px; padding:calc(var(--spacing,4px) * 2.5) calc(var(--spacing,4px) * 3); border:1px solid var(--x-border-hover,rgba(128,128,128,.35)); border-radius:10px; background:transparent; color:var(--x-fg-primary,#0f1419); font:13px/20px Consolas,monospace; outline:none; resize:vertical; }
.eagle-settings .eagle-tpl:focus{ border-color:var(--x-fg-brand,#1D9BF0); box-shadow:0 0 0 1px var(--x-fg-brand,#1D9BF0); }
.eagle-settings .eagle-ph{ display:flex; flex-wrap:wrap; gap:calc(var(--spacing,4px) * 2); margin-top:calc(var(--spacing,4px) * 2.5); }
.eagle-settings .eagle-ph span,.eagle-settings .eagle-ph button{ padding:var(--spacing,4px) calc(var(--spacing,4px) * 3); border:1px solid var(--x-border-hover,rgba(128,128,128,.3)); border-radius:9999px; background:transparent; color:var(--x-fg-secondary,#536471); font-family:inherit; font-size:12px; line-height:16px; font-weight:400; cursor:pointer; }
.eagle-settings .eagle-ph span:hover,.eagle-settings .eagle-ph button:hover{ border-color:var(--x-fg-brand,#1D9BF0); background:rgba(29,155,240,.08); background:color-mix(in srgb,var(--x-fg-brand,#1D9BF0) 8%,transparent); color:var(--x-fg-brand,#1D9BF0); }
.eagle-settings .eagle-preview{ margin-top:calc(var(--spacing,4px) * 2.5); padding:calc(var(--spacing,4px) * 2.5) calc(var(--spacing,4px) * 3); border:0; border-radius:10px; background:var(--x-bg-tertiary,rgba(128,128,128,.08)); color:var(--x-fg-secondary,#536471); font:12px/18px Consolas,monospace; }
.eagle-settings .eagle-panel-foot{ gap:calc(var(--spacing,4px) * 3); padding:calc(var(--spacing,4px) * 3) calc(var(--spacing,4px) * 6) calc(var(--spacing,4px) * 4); border-top:1px solid var(--x-border-divider,rgba(128,128,128,.18)); }
.eagle-settings .eagle-panel-foot .hint{ font-size:13px; line-height:18px; color:var(--x-fg-secondary,#536471); }
.eagle-settings .eagle-btn{ display:inline-flex; align-items:center; justify-content:center; height:36px; padding:0 18px; border-radius:9999px; font-family:inherit; font-size:14px; line-height:1; font-weight:700; }
.eagle-settings .eagle-btn.primary{ background:var(--x-btn-brand,#1D9BF0); color:var(--x-fg-on-brand,#fff); border-color:transparent; }
.eagle-settings .eagle-btn.primary:hover{ background:var(--x-btn-brand-hover,var(--x-btn-brand,#1D9BF0)); }
.eagle-settings .eagle-btn.ghost{ background:transparent; color:var(--x-fg-primary,#0f1419); border-color:var(--x-border-hover,rgba(128,128,128,.35)); }
.eagle-settings .eagle-btn.ghost:hover{ background:var(--x-btn-ghost-hover,rgba(128,128,128,.08)); border-color:var(--x-border-active,rgba(128,128,128,.55)); color:var(--x-fg-primary,#0f1419); }
.eagle-settings .eagle-choice{ max-width:50%; background:var(--x-bg-primary,#fff); color:var(--x-fg-primary,#0f1419); border:1px solid var(--x-border-hover,#cfd9de); border-radius:999px; padding:7px 10px; font:inherit; }
.eagle-settings .eagle-choice:focus-visible{ outline:2px solid var(--x-fg-brand,#1d9bf0); outline-offset:2px; }

/* ===== Panel theme switch (independent from X/browser theme) ===== */
.eagle-panel.eagle-theme-light{
  --x-bg-primary:#fff; --x-modal-bg:#fff;
  --x-fg-primary:#0f1419; --x-fg-secondary:#536471;
  --x-border-divider:#eff3f4; --x-border-hover:#cfd9de; --x-border-active:#8b98a5;
  --x-bg-tertiary:#f7f9f9;
  --ep-bg:#fff; --ep-fg:#1a1a1a; --ep-card:#fafafa; --ep-card-border:#e6e6e6;
  --ep-muted:#666; --ep-line:#ececec; --ep-input-border:#dcdcdc;
}
.eagle-panel.eagle-theme-dark{
  --x-bg-primary:#000; --x-modal-bg:#000;
  --x-fg-primary:#e7e9ea; --x-fg-secondary:#8b98a5;
  --x-border-divider:#2f3336; --x-border-hover:#536471; --x-border-active:#8b98a5;
  --x-bg-tertiary:#16181c;
  --ep-bg:#000; --ep-fg:#e7e9ea; --ep-card:#16181c; --ep-card-border:#2f3336;
  --ep-muted:#8b98a5; --ep-line:#2f3336; --ep-input-border:#3e4449;
}
.eagle-panel:not(.eagle-settings).eagle-theme-dark{ background:#000 !important; color:#e7e9ea !important; }
.eagle-panel:not(.eagle-settings).eagle-theme-dark .eagle-card{ background:#16181c; border-color:#2f3336; }
.eagle-panel:not(.eagle-settings).eagle-theme-dark .eagle-card-title{ color:#8b98a5; }
.eagle-panel:not(.eagle-settings).eagle-theme-dark .eagle-row{ border-top-color:#2f3336; }
.eagle-panel:not(.eagle-settings).eagle-theme-dark .eagle-row .ttl{ color:#e7e9ea; }
.eagle-panel:not(.eagle-settings).eagle-theme-dark .eagle-row .desc{ color:#8b98a5; }
.eagle-panel:not(.eagle-settings).eagle-theme-dark .eagle-tpl{
  background:#000; color:#e7e9ea; border-color:#3e4449;
}
.eagle-panel:not(.eagle-settings).eagle-theme-dark .eagle-preview{
  background:#16181c; color:#8b98a5; border-color:#2f3336;
}
.eagle-panel:not(.eagle-settings).eagle-theme-dark .eagle-panel-foot{ border-top-color:#2f3336; }
.eagle-panel:not(.eagle-settings).eagle-theme-dark .eagle-panel-foot .hint{ color:#8b98a5; }
.eagle-panel:not(.eagle-settings).eagle-theme-dark .eagle-switch .slider{ background:#3e4449; }
.eagle-panel:not(.eagle-settings).eagle-theme-dark .eagle-switch .slider::before{ background:#e7e9ea; }
.eagle-panel:not(.eagle-settings).eagle-theme-dark .eagle-btn.ghost{
  background:transparent; color:#e7e9ea; border-color:#536471;
}
.eagle-panel:not(.eagle-settings).eagle-theme-dark .eagle-btn.ghost:hover{
  background:rgba(239,243,244,.08); border-color:#8b98a5; color:#fff;
}

/* Custom folder dropdown: full width, bounded height, scrolls inside the panel. */
.eagle-select{ position:relative; width:100%; box-sizing:border-box; }
.eagle-select-btn{
  width:100%; box-sizing:border-box; display:flex; align-items:center; justify-content:space-between; gap:8px;
  padding:10px 12px; border:1px solid #dcdcdc; border-radius:9px; background:#fff; color:#1a1a1a;
  font:13px/20px inherit; text-align:left; cursor:pointer;
}
.eagle-select-btn:focus-visible{ outline:2px solid #3B9BFF; outline-offset:1px; }
.eagle-select-label{ overflow:hidden; text-overflow:ellipsis; white-space:nowrap; min-width:0; }
.eagle-caret{ flex:0 0 auto; color:#8a8a8a; font-size:11px; }
.eagle-select-menu{
  position:absolute; z-index:30; left:0; right:0; top:calc(100% + 6px);
  max-height:240px; overflow:auto; box-sizing:border-box; display:none; padding:4px;
  background:#fff; border:1px solid #dcdcdc; border-radius:9px;
  box-shadow:0 8px 24px rgba(0,0,0,.18);
}
.eagle-select.open .eagle-select-menu{ display:block; }
.eagle-select-option{
  padding:8px 10px; border-radius:6px; font-size:13px; line-height:18px;
  color:#1a1a1a; cursor:pointer; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;
}
.eagle-select-option:hover, .eagle-select-option.on{ background:#f2f7ff; color:#1d9bf0; }
.eagle-panel.eagle-theme-dark .eagle-select-btn{
  background:#000; color:#e7e9ea; border-color:#3e4449;
}
.eagle-panel.eagle-theme-dark .eagle-caret{ color:#8b98a5; }
.eagle-panel.eagle-theme-dark .eagle-select-menu{ background:#000; border-color:#3e4449; }
.eagle-panel.eagle-theme-dark .eagle-select-option{ color:#e7e9ea; }
.eagle-panel.eagle-theme-dark .eagle-select-option:hover,
.eagle-panel.eagle-theme-dark .eagle-select-option.on{ background:#16181c; color:#1d9bf0; }

/* Tag editor: selected tags live inside the input box; the pool below is secondary. */
.eagle-tag-input{
  display:flex; flex-wrap:wrap; align-items:center; gap:3px; box-sizing:border-box;
  min-height:28px; padding:3px 5px; border:1px solid #dcdcdc; border-radius:9px;
  background:#fff; color:#1a1a1a; cursor:text;
}
.eagle-tag-input-field{
  flex:1 1 70px; min-width:70px; border:0; outline:0; background:transparent;
  color:inherit; font:11px/16px inherit; padding:1px;
}
.eagle-tag-input-field::placeholder{ color:#8a8a8a; }
.eagle-tag-chip{
  display:inline-flex; align-items:center; gap:3px; border-radius:999px; padding:1px 4px 1px 6px;
  font:10px/14px inherit; cursor:pointer; border:1px solid #3B9BFF;
  background:#e8f3ff; color:#1b6fc7;
}
.eagle-tag-chip.suggested{
  padding:1px 6px; background:transparent; border-color:#e2e2e2; color:#8a8a8a; font-weight:400;
}
.eagle-tag-chip.suggested.in-set{ background:transparent; border-color:#b8b8b8; color:#1a1a1a; font-weight:700; }
.eagle-tag-chip.suggested.manage{ border-style:dashed; }
.eagle-tag-chip.suggested.delete-selected{ background:#ffe8e8; border-color:#f4212e; color:#c41d29; }
.eagle-tag-empty{ font-size:10px; line-height:14px; color:#8a8a8a; }
.eagle-tag-chip .eagle-tag-x{
  display:inline-flex; align-items:center; justify-content:center;
  width:12px; height:12px; border-radius:50%; background:#cfe3fb; color:#1b6fc7;
  font-size:9px; line-height:1;
}
.eagle-tag-pool{ margin:-6px 0 12px; }
.eagle-tag-pool-head{
  display:flex; align-items:center; justify-content:space-between; gap:8px;
  margin-bottom:3px; font-size:10px; line-height:14px; color:#8a8a8a;
}
.eagle-tag-pool-title{ color:#8a8a8a; }
.eagle-tag-pool-actions{ display:flex; align-items:center; gap:4px; }
.eagle-tag-pool-box{
  display:flex; flex-wrap:wrap; gap:3px; box-sizing:border-box;
  min-height:26px; max-height:140px; overflow:auto; padding:4px;
  border:1px dashed #dcdcdc; border-radius:9px;
}
.eagle-tag-icon-btn{
  display:inline-flex; align-items:center; gap:2px; border:1px solid #dcdcdc; border-radius:999px;
  background:transparent; color:#8a8a8a; padding:1px 6px; font:10px/14px inherit; cursor:pointer;
}
.eagle-tag-icon-btn svg{ width:10px; height:10px; display:block; }
.eagle-tag-icon-btn:hover{ color:#1d9bf0; border-color:#1d9bf0; }
.eagle-tag-delete-btn{
  border:1px solid #f4212e; border-radius:999px; background:transparent; color:#d21f2b;
  padding:1px 6px; font:10px/14px inherit; cursor:pointer;
}
.eagle-tag-delete-btn.armed{ background:#f4212e; color:#fff; }
.eagle-tag-delete-btn:disabled{ opacity:.45; cursor:default; }
.eagle-panel.eagle-theme-dark .eagle-tag-input{ background:#000; border-color:#3e4449; color:#e7e9ea; }
.eagle-panel.eagle-theme-dark .eagle-tag-input-field::placeholder{ color:#8b98a5; }
.eagle-panel.eagle-theme-dark .eagle-tag-chip{ background:#0f2c44; border-color:#1d9bf0; color:#8ecdf8; }
.eagle-panel.eagle-theme-dark .eagle-tag-chip.suggested{ background:transparent; border-color:#3e4449; color:#8b98a5; font-weight:400; }
.eagle-panel.eagle-theme-dark .eagle-tag-chip.suggested.in-set{ background:transparent; border-color:#8b98a5; color:#e7e9ea; font-weight:700; }
.eagle-panel.eagle-theme-dark .eagle-tag-chip.suggested.delete-selected{ background:#3a1418; border-color:#f4212e; color:#ff9aa2; }
.eagle-panel.eagle-theme-dark .eagle-tag-chip .eagle-tag-x{ background:#123a5a; color:#8ecdf8; }
.eagle-panel.eagle-theme-dark .eagle-tag-pool-head,
.eagle-panel.eagle-theme-dark .eagle-tag-pool-title{ color:#8b98a5; }
.eagle-panel.eagle-theme-dark .eagle-tag-pool-box{ border-color:#3e4449; }
.eagle-panel.eagle-theme-dark .eagle-tag-icon-btn{ color:#8b98a5; border-color:#3e4449; }
.eagle-panel.eagle-theme-dark .eagle-tag-icon-btn:hover{ color:#1d9bf0; border-color:#1d9bf0; }
.eagle-panel.eagle-theme-dark .eagle-tag-delete-btn{ color:#ff8a93; border-color:#f4212e; }

/* Immediate save preview: only cached page thumbnails, never original downloads. */
.eagle-save-preview{
  position:fixed; z-index:2147483500; pointer-events:none;
  opacity:0; visibility:hidden; transition:opacity .14s ease;
  max-width:min(300px,calc(100vw - 16px)); padding:8px; border-radius:12px;
  background:rgba(15,20,25,.94); color:#fff;
  box-shadow:0 10px 30px rgba(0,0,0,.3);
  font:12px/1.3 system-ui,"Segoe UI","Microsoft YaHei",sans-serif;
}
.eagle-save-preview.show{ opacity:1; visibility:visible; }
.eagle-collage-result{ position:fixed; left:0; bottom:0; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); pointer-events:none; }
.eagle-collage-result.show-error{ z-index:2147483500; left:auto; right:14px; bottom:14px; width:max-content; max-width:calc(100vw - 28px); height:auto; clip-path:none; border-radius:14px; padding:8px 12px; background:#303030; color:#fff; font:12px/16px system-ui,sans-serif; box-sizing:border-box; overflow-wrap:anywhere; }
.eagle-promoted-hidden{ display:none !important; }
.eagle-sp-thumbs{ display:flex; align-items:center; justify-content:center; min-height:58px; padding:0 2px; }
.eagle-sp-thumb{
  position:relative; width:58px; height:58px; flex:0 0 auto; overflow:hidden; border-radius:8px;
  background:#1e2730; color:#9fb0bf; display:flex; align-items:center; justify-content:center; font-size:11px;
}
.eagle-sp-thumb.single{ width:92px; height:76px; }
.eagle-sp-thumb + .eagle-sp-thumb{ margin-left:-18px; box-shadow:-4px 0 10px rgba(0,0,0,.28); }
.eagle-sp-thumb :is(img,canvas){ display:block; width:100%; height:100%; object-fit:cover; }
.eagle-sp-more{
  position:relative; z-index:2; margin-left:-10px; padding:2px 6px; border-radius:999px;
  background:#0f1419; border:1px solid rgba(255,255,255,.12); color:#e7e9ea; font-size:11px; line-height:16px; white-space:nowrap;
}
.eagle-sp-label{ margin-top:6px; text-align:center; color:#e7e9ea; font-size:12px; line-height:16px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.eagle-sp-origin{ color:#b8c8d2; }
.eagle-sp-status:empty{ margin:5px auto 0; width:14px; height:2px; border-radius:2px; background:#a1afba; }
.eagle-sp-status:empty::after{ content:""; display:block; width:7px; height:2px; border-radius:2px; background:#fff; }
@media (prefers-reduced-motion:no-preference){ .eagle-sp-status:empty::after{ animation:eagle-quiet-progress 1.1s ease-in-out infinite alternate; } }
@keyframes eagle-quiet-progress{ to { transform:translateX(7px); } }

/* Save-category panel: show exactly which media will be submitted. */
.eagle-media-strip{ display:flex; flex-wrap:wrap; gap:8px; margin:0 0 12px; padding:8px; border-radius:12px; background:#101418; }
.eagle-media-strip figure{
  margin:0; width:112px; height:84px; border-radius:8px; overflow:hidden;
  background:#0b0f14; color:#9fb0bf; display:flex; align-items:center; justify-content:center; font-size:12px;
}
.eagle-media-strip.single figure{ width:220px; height:160px; }
.eagle-media-strip :is(img,canvas){ display:block; width:100%; height:100%; object-fit:contain; }

/* Inline media actions share the same icon, label spacing, and hover treatment. */
.eagle-media-action{
  display:inline-flex; align-items:center; justify-content:center; gap:0; box-sizing:border-box;
  width:var(--eagle-action-w,36px); min-width:var(--eagle-action-w,36px); height:var(--eagle-action-h,32px);
  padding:var(--eagle-action-py,0px) var(--eagle-action-px,10px); border:var(--eagle-action-border,0); border-radius:var(--eagle-action-r,999px); cursor:pointer;
  background:var(--eagle-action-bg,rgba(15,20,25,.76)); color:var(--eagle-action-fg,#fff);
  font:var(--eagle-action-weight,700) var(--eagle-action-size,14px)/var(--eagle-action-line,18px) var(--x-font-sans,TwitterChirp,system-ui,sans-serif);
  white-space:nowrap; -webkit-tap-highlight-color:transparent;
}
.eagle-media-action svg{ width:var(--eagle-action-icon,16px); height:var(--eagle-action-icon,16px); flex:none; }
.eagle-media-action span{ display:none; }
.eagle-media-action:hover,.eagle-media-action:focus-visible{ width:auto; background:var(--eagle-action-bg,rgba(15,20,25,.76)); }
.eagle-media-action:hover svg,.eagle-media-action:focus-visible svg{ display:none; }
.eagle-media-action:hover span,.eagle-media-action:focus-visible span{ display:inline; }
.eagle-media-action:focus-visible{ outline:2px solid #1D9BF0; outline-offset:2px; }
.eagle-media-action.eagle-saved{ color:#21d49a; }
.eagle-collage-fab,.eagle-quote-fab{
  position:fixed; z-index:2147483500;
  opacity:0; visibility:hidden; pointer-events:none; transform:translateY(2px);
  transition:opacity .14s ease,transform .14s ease,background .14s ease;
}
.eagle-collage-fab.show,.eagle-quote-fab.show{ opacity:1; visibility:visible; pointer-events:auto; transform:none; }

/* Collage preview dialog. */
.eagle-panel.eagle-collage-panel{ width:760px; max-width:94vw; max-height:92vh; overflow:auto; }
.eagle-collage-panel .eagle-panel-head{ justify-content:space-between; }
.eagle-collage-close{
  width:30px; height:30px; padding:0; display:inline-grid; place-items:center; border:0; border-radius:999px; background:transparent; cursor:pointer;
  color:var(--x-fg-secondary,#536471); font:20px/1 system-ui,sans-serif;
}
.eagle-collage-close:hover{ background:rgba(128,128,128,.12); color:var(--x-fg-primary,#0f1419); }
.eagle-collage-close:focus-visible{ outline:2px solid var(--x-fg-brand,#1D9BF0); outline-offset:1px; }
.eagle-collage-body{ padding:0 16px 14px; }
.eagle-collage-stage{
  min-height:220px; max-height:62vh; padding:10px; overflow:hidden; border-radius:12px;
  background:#0f1419; display:flex; align-items:center; justify-content:center;
}
.eagle-collage-stage canvas{ display:block; max-width:100%; max-height:58vh; width:auto; height:auto; border-radius:4px; box-shadow:0 8px 26px rgba(0,0,0,.28); }
.eagle-collage-placeholder{ color:#cbd5e1; font-size:13px; text-align:center; line-height:1.5; }
.eagle-collage-tools{ display:flex; flex-wrap:wrap; align-items:center; gap:8px; padding:12px 2px 0; }
.eagle-collage-modes{ display:inline-flex; gap:2px; padding:3px; border-radius:10px; background:var(--x-bg-tertiary,#f7f9f9); }
.eagle-collage-mode,.eagle-collage-reverse{
  border:1px solid transparent; border-radius:8px; background:transparent; cursor:pointer;
  color:var(--x-fg-secondary,#536471); font-family:inherit; font-size:12.5px; font-weight:600; line-height:1.2;
}
.eagle-collage-mode{ padding:7px 12px; }
.eagle-collage-mode[aria-pressed="true"]{ background:#3B9BFF; color:#fff; box-shadow:0 1px 4px rgba(29,155,240,.28); }
.eagle-collage-reverse{ padding:7px 11px; border-color:var(--x-border-hover,#cfd9de); border-radius:999px; }
.eagle-collage-reverse[aria-pressed="true"]{ border-color:#3B9BFF; color:#1D9BF0; background:rgba(29,155,240,.08); }
.eagle-collage-mode:hover,.eagle-collage-reverse:hover{ color:var(--x-fg-brand,#1D9BF0); }
.eagle-collage-mode[aria-pressed="true"]:hover{ color:#fff; }
.eagle-collage-mode:focus-visible,.eagle-collage-reverse:focus-visible{ outline:2px solid #1D9BF0; outline-offset:1px; }
.eagle-collage-perrow{ display:inline-flex; align-items:center; gap:6px; color:var(--x-fg-secondary,#536471); font-size:12.5px; font-weight:600; }
.eagle-collage-perrow input{
  width:54px; height:30px; box-sizing:border-box; padding:0 6px; border-radius:8px;
  border:1px solid var(--x-border-hover,#cfd9de); background:transparent; color:var(--x-fg-primary,#0f1419);
  font:600 12.5px/1 inherit; text-align:center;
}
.eagle-collage-perrow input:focus-visible{ outline:2px solid #1D9BF0; outline-offset:1px; }
.eagle-collage-hint{ margin:9px 2px 0; color:var(--x-fg-secondary,#536471); font-size:12px; line-height:18px; }
`;

  function injectCSS() {
    if (document.getElementById("eagle-save-style")) return;
    const s = document.createElement("style");
    s.id = "eagle-save-style";
    s.textContent = CSS;
    (document.head || document.documentElement).appendChild(s);
  }

  function el(tag, cls, html) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html !== undefined) e.innerHTML = html;
    return e;
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  /* =========================== 07a. Native-like buttons & tooltips =========================== */

  const ICON_SVG = `
<svg viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <path d="M13 4h-.8c-.58 0-.95 0-1.23.02-.27.03-.37.06-.42.09a1 1 0 0 0-.44.44c-.03.05-.06.15-.09.42-.02.28-.02.65-.02 1.23V7h1.8q.81 0 1.4.03c.4.03.78.1 1.16.3a3 3 0 0 1 1.31 1.3c.2.39.27.78.3 1.17q.04.59.03 1.4v1.6l3 1.56V11h2v6.64l-5-2.58v7.58l-6.5-3.36L3 22.64V11.2q0-.81.03-1.4c.03-.4.1-.78.3-1.16a3 3 0 0 1 1.3-1.31c.39-.2.78-.27 1.17-.3q.6-.04 1.4-.03H8v-.8q0-.81.03-1.4c.03-.4.1-.78.3-1.16a3 3 0 0 1 1.3-1.31c.39-.2.78-.27 1.17-.3q.59-.04 1.4-.03h.8zM7.2 9c-.58 0-.95 0-1.23.02-.27.03-.37.06-.42.09a1 1 0 0 0-.44.44c-.03.05-.06.15-.09.42-.02.28-.02.65-.02 1.23v8.16l4.5-2.33 4.5 2.33V11.2c0-.58 0-.95-.02-1.23a1 1 0 0 0-.09-.42 1 1 0 0 0-.44-.44 1 1 0 0 0-.42-.09C12.75 9 12.38 9 11.8 9z"/>
  <path d="M20 4h3v2h-3v3h-2V6h-3V4h3V1h2z"/>
</svg>`;
  const GEAR_SVG = `
<svg viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <path d="m13.46 1.75.3.45c.82 1.24 1.19 1.65 1.55 1.81.32.15.82.17 2.24-.15l.54-.13 2.17 2.17-.12.54c-.33 1.43-.3 1.92-.16 2.25.17.36.57.72 1.82 1.55l.45.3v2.92l-.45.3c-1.25.83-1.65 1.2-1.82 1.55-.14.33-.17.82.16 2.25l.12.54-2.17 2.17-.54-.13c-1.42-.32-1.92-.3-2.24-.15-.36.16-.73.57-1.56 1.81l-.3.45h-2.91l-.3-.45c-.83-1.24-1.2-1.65-1.56-1.81-.32-.15-.82-.17-2.24.15l-.54.13-2.17-2.17.12-.54c.33-1.43.3-1.92.16-2.25-.17-.36-.57-.72-1.82-1.55l-.44-.3v-2.92l.44-.3c1.25-.83 1.65-1.2 1.82-1.55.14-.33.17-.82-.16-2.25l-.12-.54L5.9 3.73l.54.13c1.42.32 1.92.3 2.24.15.36-.16.73-.57 1.56-1.81l.3-.45zm-1.86 2c-.63.93-1.25 1.7-2.09 2.08-.87.4-1.84.33-2.98.1l-.61.6c.23 1.14.3 2.11-.1 2.99-.38.84-1.14 1.45-2.07 2.09v.78c.93.64 1.7 1.25 2.08 2.1.4.87.32 1.84.09 2.97l.61.61c1.14-.23 2.1-.3 2.98.1.84.38 1.46 1.15 2.1 2.08h.78c.63-.93 1.25-1.7 2.09-2.08.88-.4 1.84-.33 2.98-.1l.61-.6c-.23-1.14-.3-2.11.1-2.99.38-.84 1.15-1.45 2.08-2.09v-.78c-.93-.64-1.7-1.25-2.09-2.1-.4-.87-.32-1.84-.09-2.97l-.61-.62c-1.14.24-2.1.31-2.98-.09-.84-.38-1.46-1.15-2.1-2.08zM14 12a2 2 0 1 0-4 0 2 2 0 0 0 4 0m2 0a4 4 0 1 1-8 0 4 4 0 0 1 8 0"/>
</svg>`;

  const TRASH_SVG = `
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/>
</svg>`;

  const BTN_TITLE = "保存到 Eagle";
  const WAITING_TITLE = "请先加载视频";
  function waitingTitle(media) { return media?.pendingSource ? actionText("等待原始素材来源", "Waiting for original media source") : WAITING_TITLE; }

  let eagleTipEl = null;
  let eagleTipOwner = null;
  let eagleTipShowTimer = null;
  let eagleTipHideTimer = null;

  let nativeTipStyle = null, nativeTipTimer = 0;
  function sampleNativeTooltip(control) {
    if (!control?.isConnected || !control.matches(":hover,:focus")) return;
    const r = control.getBoundingClientRect();
    for (const box of document.querySelectorAll('[role="tooltip"]:not(.eagle-tip-bubble)')) {
      const br = box.getBoundingClientRect();
      if (br.width <= 0 || br.height <= 0 || Math.abs((r.left+r.width/2)-(br.left+br.width/2)) > 24 ||
          Math.min(Math.abs(br.top-r.bottom),Math.abs(r.top-br.bottom)) > 25) continue;
      const candidates = [box, ...box.querySelectorAll("div,span")].filter(x => x.textContent.trim() && x.getBoundingClientRect().height > 0);
      const text = candidates.at(-1), tc = text && getComputedStyle(text);
      if (!tc || parseFloat(tc.fontSize) < 9 || parseFloat(tc.fontSize) > 14) continue;
      const frame = candidates.find(x => {
        const c=getComputedStyle(x);
        return c.backgroundColor !== "transparent" && !/^rgba\([^)]*,\s*0\)$/.test(c.backgroundColor);
      });
      nativeTipStyle = {fontFamily:tc.fontFamily,fontSize:Math.max(10,parseFloat(tc.fontSize))+"px",fontWeight:tc.fontWeight,color:tc.color};
      if (frame) {
        const c=getComputedStyle(frame);
        // Native wrappers may report zero padding or fixed height. Keep the pill
        // content-sized and inherit only paint tokens, not its sizing constraints.
        Object.assign(nativeTipStyle,{backgroundColor:c.backgroundColor,boxShadow:c.boxShadow});
      }
      break;
    }
  }
  function scheduleNativeTipSample(ev) {
    const control = ev.target?.closest?.("button,a");
    if (!control || control.closest(".eagle-bar-wrap") || !control.closest('div[role="group"]') ||
      !/bookmark|share|reply|repost|like|书签|分享|回复|点赞/i.test([control.getAttribute("aria-label"), control.getAttribute("data-testid"),control.getAttribute("data-engagement-action")].join(" "))) return;
    clearTimeout(nativeTipTimer);
    nativeTipTimer = setTimeout(() => sampleNativeTooltip(control), 550);
  }

  function ensureTipBubble() {
    if (!eagleTipEl || !eagleTipEl.isConnected) {
      eagleTipEl = el("div", "eagle-tip-bubble");
      eagleTipEl.setAttribute("role", "tooltip");
      document.body.appendChild(eagleTipEl);
    }
    return eagleTipEl;
  }

  function placeTipBubble(btn, bubble) {
    if (!btn || !btn.isConnected || !bubble) return false;
    const r = btn.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) return false;
    // The visual hover disk can be taller than the layout box. Measure its
    // bottom, not the glyph bottom, with the 1–2 CSS px gap of the X reference.
    const ring = parseFloat(getComputedStyle(btn).getPropertyValue("--eagle-ring-size")) || r.height;
    const edge = r.top + (r.height + Math.max(r.height, ring)) / 2;
    const br = bubble.getBoundingClientRect();
    const left = Math.min(Math.max(8, r.left + r.width / 2 - br.width / 2), Math.max(8, innerWidth - br.width - 8));
    bubble.style.left = Math.round(left) + "px";
    bubble.style.top = Math.round(edge + 2 + br.height <= innerHeight - 2 ? edge + 2 : Math.max(2, r.top - (Math.max(r.height, ring) - r.height) / 2 - br.height - 2)) + "px";
    return true;
  }

  function showTipNow(btn, text) {
    if (!btn || !btn.isConnected || !text) return;
    const bubble = ensureTipBubble();
    clearTimeout(eagleTipHideTimer);
    bubble.textContent = text;
    if (nativeTipStyle) Object.assign(bubble.style,nativeTipStyle);
    bubble.classList.remove("show");
    if (!placeTipBubble(btn, bubble)) return;
    void bubble.offsetWidth;
    bubble.classList.add("show");
    eagleTipOwner = btn;
  }

  function scheduleButtonTip(btn, delay) {
    if (!btn) return;
    clearTimeout(eagleTipShowTimer);
    const text = btn.dataset.eagleTip || "";
    if (!text) return;
    if (delay > 0) {
      eagleTipShowTimer = setTimeout(() => {
        if (btn.matches(":hover") || document.activeElement === btn) showTipNow(btn, btn.dataset.eagleTip || "");
      }, delay);
    } else {
      showTipNow(btn, text);
    }
  }

  function hideButtonTip(btn) {
    if (btn && eagleTipOwner && eagleTipOwner !== btn) return;
    clearTimeout(eagleTipShowTimer);
    clearTimeout(eagleTipHideTimer);
    if (eagleTipEl) eagleTipEl.classList.remove("show");
    eagleTipOwner = null;
  }

  function setButtonTip(btn, text) {
    if (!btn) return;
    const changed = btn.dataset.eagleTip !== text;
    btn.dataset.eagleTip = text;
    btn.setAttribute("aria-label", text);
    btn.removeAttribute("title");
    if (changed && eagleTipOwner === btn) showTipNow(btn, text);
  }

  function flashButtonTip(btn, text, ms) {
    if (!btn) return;
    clearTimeout(btn._eagleTipTimer);
    setButtonTip(btn, text);
    if (!customNotice()) return;
    showTipNow(btn, text);
    btn._eagleTipTimer = setTimeout(() => {
      btn._eagleTipTimer = null;
      hideButtonTip(btn);
    }, ms || 2500);
  }

  function bindButtonTip(btn) {
    if (!btn) return;
    btn.addEventListener("pointerenter", () => scheduleButtonTip(btn, 250));
    btn.addEventListener("pointerleave", () => hideButtonTip(btn));
    btn.addEventListener("focus", () => scheduleButtonTip(btn, 0));
    btn.addEventListener("blur", () => hideButtonTip(btn));
  }

  /* =========================== 07b. Cached previews & current UI ownership =========================== */

  function previewModelForTarget(article, target) {
    const model = { type: target.type || "image", target: target, thumb: "", width: 0, height: 0, el: null };
    if (!target) return model;
    if (/^data:image\//i.test(target.url || "")) { model.thumb = target.url; return model; }
    if (!article) return model;
    const ownId = (getStatusInfo(article) || {}).id || "";
    const owned = (node) => !isInQuotedTweet(node, article) && !isInForeignStatusCard(node, article, ownId);
    try {
      if (model.type === "image") {
        const want = imgKeyOf(target.url);
        for (const img of article.querySelectorAll("img")) {
          if (!owned(img)) continue;
          const src = img.currentSrc || img.getAttribute("src") || img.src || "";
          if (!want || imgKeyOf(src) !== want) continue;
          model.thumb = src;
          model.width = img.naturalWidth || 0;
          model.height = img.naturalHeight || 0;
          model.el = img;
          break;
        }
      } else if (model.type === "video") {
        const want = mediaIdOf(target.url);
        for (const video of article.querySelectorAll("video")) {
          if (!owned(video)) continue;
          const poster = video.getAttribute("poster") || video.poster || "";
          const id = mediaIdOf(poster) || mediaIdOf(video.currentSrc || video.getAttribute("src") || "");
          if (want && id && id !== want) continue;
          model.thumb = poster;
          model.el = video;
          if (video.readyState < 2 && poster) {
            const posterImg = Array.from(article.querySelectorAll("img")).find(img => owned(img) && img.complete &&
              (img.currentSrc || img.getAttribute("src")) === poster);
            if (posterImg) model.el = posterImg;
          }
          break;
        }
        if (!model.thumb && target.poster) {
          for (const img of article.querySelectorAll("img")) {
            if (!owned(img)) continue;
            const src = img.currentSrc || img.getAttribute("src") || "";
            if (imgKeyOf(src) && imgKeyOf(src) === imgKeyOf(target.poster)) { model.thumb = src; model.el = img; break; }
          }
        }
      }
    } catch (e) {}
    return model;
  }

  function previewModels(article, targets) {
    return (targets || []).map((target) => previewModelForTarget(article, target));
  }

  function appendCachedPreview(parent, model) {
    // Drawing the already decoded DOM image/frame does not start an original
    // download, read back cross-origin pixels or send a thumbnail as an asset.
    const node = model.el;
    const width = node?.naturalWidth || node?.videoWidth || 0;
    const height = node?.naturalHeight || node?.videoHeight || 0;
    if (width && height && (node.tagName === "IMG" ? node.complete : node.readyState >= 2)) {
      try {
        const canvas = document.createElement("canvas"), ratio = Math.min(1, 220 / Math.max(width,height));
        canvas.width = Math.max(1,Math.round(width * ratio)); canvas.height = Math.max(1,Math.round(height * ratio));
        const ctx = canvas.getContext("2d"); if (!ctx) return false;
        ctx.drawImage(node, 0, 0, canvas.width, canvas.height);
        canvas.setAttribute("aria-hidden", "true"); parent.appendChild(canvas);
        return true;
      } catch (error) { return false; }
    }
    // Only generated in-memory collage data is safe to display by URL here.
    // Never initiate a remote thumbnail request solely for the notice.
    if (/^data:image\//i.test(model.thumb || "")) {
      const img = document.createElement("img"); img.src = model.thumb; img.alt = ""; img.decoding = "async";
      parent.appendChild(img); return true;
    }
    return false;
  }

  function createMediaStrip(article, targets) {
    const models = previewModels(article, targets);
    const strip = el("div", "eagle-media-strip" + (models.length === 1 ? " single" : ""));
    strip.setAttribute("role", "group");
    strip.setAttribute("aria-label", "待保存媒体预览");
    for (const model of models) {
      const figure = document.createElement("figure");
      if (!appendCachedPreview(figure, model)) figure.textContent = model.type === "video" ? "视频" : "图片";
      strip.appendChild(figure);
    }
    return strip;
  }

  let savePreviewEl = null;
  let savePreviewTimer = null;
  let savePreviewOwner = null, savePreviewOwnerValid = null;
  let savePreviewSeq = 0;
  let savePreviewFrame = 0;

  function ensureSavePreview() {
    if (!savePreviewEl || !savePreviewEl.isConnected) {
      savePreviewEl = el("div", "eagle-save-preview");
      savePreviewEl.setAttribute("role", "status");
      savePreviewEl.setAttribute("aria-live", "polite");
      document.body.appendChild(savePreviewEl);
    }
    return savePreviewEl;
  }

  function placeSavePreview(anchor) {
    if (!savePreviewEl || !savePreviewEl.classList.contains("show")) return;
    const rect = anchor && anchor.isConnected && (!savePreviewOwnerValid || savePreviewOwnerValid()) ? anchor.getBoundingClientRect() : null;
    if (!rect || !(rect.width > 0 && rect.height > 0) || rect.bottom <= 0 || rect.top >= innerHeight || rect.right <= 0 || rect.left >= innerWidth) {
      // No sticky top/viewport edge when the associated post leaves view.
      // Keep confirmation tracking independent of the visual notice.
      hideSavePreview(0); return;
    }
    const box = savePreviewEl.getBoundingClientRect();
    const left = Math.min(Math.max(8, rect.left + rect.width / 2 - box.width / 2), Math.max(8, innerWidth - box.width - 8));
    // Choose a side relative to the anchor, never clamp it vertically against
    // the browser edge. If the available space is inadequate the box may clip.
    const top = rect.top > box.height + 10 ? rect.top - box.height - 10 : rect.bottom + 10;
    savePreviewEl.style.left = Math.round(left) + "px";
    savePreviewEl.style.top = Math.round(top) + "px";
  }

  function scheduleSavePreviewPosition() {
    if (savePreviewFrame) return;
    savePreviewFrame = requestAnimationFrame(() => {
      savePreviewFrame = 0;
      placeSavePreview(savePreviewOwner);
    });
  }

  function showSavePreview(anchor, article, targets, label, ownerValid) {
    clearTimeout(savePreviewTimer);
    savePreviewSeq++;
    if (!customNotice()) return;
    const box = ensureSavePreview();
    box.innerHTML = "";
    savePreviewOwner = anchor && anchor.nodeType === 1 ? anchor : null;
    savePreviewOwnerValid = ownerValid || null;
    const models = previewModels(article, targets);
    const thumbs = el("div", "eagle-sp-thumbs");
    for (const model of models.slice(0, 3)) {
      const thumb = el("div", "eagle-sp-thumb" + (models.length === 1 ? " single" : ""));
      if (!appendCachedPreview(thumb, model)) thumb.textContent = model.type === "video" ? "视频" : "图片";
      thumbs.appendChild(thumb);
    }
    if (models.length > 3) thumbs.appendChild(el("span", "eagle-sp-more", "+" + (models.length - 3)));
    box.appendChild(thumbs);
    const authors = uniq(targets.map((t) => t.sourceStatus?.handle).filter(Boolean));
    if (authors.length) box.appendChild(el("div", "eagle-sp-label eagle-sp-origin", escapeHtml(actionText("原始素材：", "Original media: ") + authors.map((h) => "@" + h).join(" · "))));
    const caption = el("div", "eagle-sp-label eagle-sp-status", escapeHtml(label || ""));
    caption.setAttribute("aria-label", label || actionText("正在保存", "Saving"));
    box.appendChild(caption);
    box.classList.add("show");
    placeSavePreview(savePreviewOwner);
  }

  function updateSavePreview(label) {
    if (!savePreviewEl) return;
    const caption = savePreviewEl.querySelector(".eagle-sp-status");
    if (caption) { caption.textContent = label; caption.setAttribute("aria-label", label || actionText("正在保存", "Saving")); }
    placeSavePreview(savePreviewOwner);
  }

  function hideSavePreview(delay) {
    clearTimeout(savePreviewTimer);
    const hide = () => {
      if (savePreviewEl) savePreviewEl.classList.remove("show");
      savePreviewOwner = null;
      savePreviewOwnerValid = null;
      savePreviewSeq++;
    };
    if (delay > 0) savePreviewTimer = setTimeout(hide, delay);
    else hide();
  }

  // Only the request that painted this preview may replace its contents or
  // schedule its dismissal. A later click owns the shared panel immediately.
  function beginSavePreview(anchor, article, targets, label, ownerValid) {
    if (!customNotice()) return { current: () => false, replace() {}, status() {} };
    showSavePreview(anchor, article, targets, label, ownerValid);
    let token = savePreviewSeq;
    return {
      current: () => token === savePreviewSeq && !!savePreviewOwner,
      replace(next, text) {
        if (token !== savePreviewSeq || !customNotice()) return;
        showSavePreview(anchor, article, next, text, ownerValid);
        token = savePreviewSeq;
      },
      status(text, delay) {
        if (token !== savePreviewSeq || !customNotice()) return;
        updateSavePreview(text);
        if (delay != null) hideSavePreview(delay);
      },
    };
  }

  function makeBarButton(article, hasMedia) {
    const wrap = el("div", "eagle-bar-wrap");

    if (hasMedia) {
      const btn = el("button", "eagle-bar-btn", ICON_SVG);
      btn.type = "button";
      setButtonTip(btn, BTN_TITLE);
      btn.addEventListener("click", (ev) => {
        ev.preventDefault(); ev.stopPropagation();
        handleClick(btn, article);
      });
      btn.addEventListener("contextmenu", (ev) => {
        ev.preventDefault(); ev.stopPropagation();
        const now = !getCfg("askCategory");
        setCfg("askCategory", now);
        flashButtonTip(btn, now ? "保存前选择文件夹" : "直接保存", 2500);
        setTimeout(() => syncButton(btn, article), 2500);
      });
      wrap.appendChild(btn);
      bindButtonTip(btn);
    }

    const gear = el("button", "eagle-bar-btn eagle-gear", GEAR_SVG);
    gear.type = "button";
    setButtonTip(gear, "收藏设置");
    gear.addEventListener("click", (ev) => {
      ev.preventDefault(); ev.stopPropagation();
      openSettingsPanel(article);
    });
    bindButtonTip(gear);
    wrap.appendChild(gear);

    return wrap;
  }

  function findActionBar(article) {
    if (!article) return null;
    try {
      const ownId = getStatusInfo(article)?.id;
      const owns = (node) => !isInQuotedTweet(node, article) && !isInForeignStatusCard(node, article, ownId);
      // Prefer the stable data-engagement-action marker on new X-web.
      const marked = Array.from(article.querySelectorAll('[data-engagement-action="reply"]')).find(owns);
      if (marked) {
        const g = marked.closest('div[role="group"]') || marked.parentElement;
        if (g && owns(g)) return g;
      }
      const groups = Array.from(article.querySelectorAll('div[role="group"]')).filter(owns);
      for (const g of groups) {
        const btns = g.querySelectorAll("button");
        if (btns.length < 3) continue;
        let hit = 0;
        for (const b of btns) {
          const l = (b.getAttribute("aria-label") || "").toLowerCase();
          if (/reply|repost|retweet|like|bookmark|share|grok|转发|回复|喜欢|书签|分享|書籤|回覆|轉發|喜歡|답글|리포스트|마음에 들어요|북마크|공유|répondre|republier|aimer|partager|antworten|teilen|gefällt|liken|responder|me gusta|compartir|rispondi|mi piace|condividi|repondre/.test(l)) hit++;
        }
        if (hit >= 2) return g;
      }
      return groups.length ? groups[groups.length - 1] : null;
    } catch (e) { return null; }
  }

  function findShareControl(bar) {
    if (!bar) return null;
    try {
      const marked = bar.querySelector('[data-engagement-action="share"]');
      if (marked) {
        const el = marked.matches("button,a") ? marked : marked.querySelector("button,a");
        if (el) return el;
      }
      const legacy = bar.querySelector('[data-testid="share"]');
      if (legacy) {
        const el = legacy.matches("button,a") ? legacy : legacy.querySelector("button,a");
        if (el) return el;
      }
      for (const el of bar.querySelectorAll("button,a")) {
        if (el.closest(".eagle-bar-wrap")) continue;
        const l = (el.getAttribute("aria-label") || "") + " " + (el.getAttribute("title") || "");
        if (/(^|[^a-z])share([^a-z]|$)|分享|共有|공유|partager|teilen|compartir|compartilhar|condividi/i.test(l)) return el;
      }
    } catch (e) {}
    return null;
  }

  // Walk up from the native Share control until its parent also owns another
  // action control. That parent is the real layout container (flex row / cluster).
  function findButtonInsertPoint(bar, shareRef) {
    try {
      let anchor = shareRef;
      let p = anchor.parentElement;
      while (p && p !== bar) {
        if (p.querySelector('[data-engagement-action="reply"], [data-engagement-action="retweet"], [data-engagement-action="like"]')) break;
        const controls = Array.from(p.querySelectorAll("button,a")).filter((el) => !el.closest(".eagle-bar-wrap"));
        if (controls.length !== 1) break;
        anchor = p;
        p = p.parentElement;
      }
      return { anchor, parent: anchor && anchor.parentElement };
    } catch (e) { return null; }
  }

  // Put each added action in the same flex formatting context as Share. Equal
  // distribution now comes from the host, not repeated reads/writes of margins.
  // A compact tail (bookmark/share) uses the native icon centers as its pitch.
  function readNativeButtonMetrics(shareRef, point) {
    const r = shareRef.getBoundingClientRect(), svg = shareRef.querySelector("svg");
    const ir = svg?.getBoundingClientRect();
    const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
    const icon = clamp(ir?.width || 19, 14, 30);
    const cs = getComputedStyle(point.parent), gap = parseFloat(cs.columnGap) || 0;
    const flex = /flex/.test(cs.display) && !cs.flexDirection.startsWith("column");
    const anchorRect = point.anchor.getBoundingClientRect();
    const before = point.anchor.previousElementSibling;
    const prior = before?.matches("button,a") ? before : before?.querySelector("button,a");
    const pr = prior?.querySelector("svg")?.getBoundingClientRect();
    const nativePitch = pr?.width && ir?.width ? Math.abs((ir.left + ir.width / 2) - (pr.left + pr.width / 2)) : 0;
    const distributed = flex && /^space-(between|around|evenly)$/.test(cs.justifyContent);
    const packed = !distributed && nativePitch >= 24 && nativePitch <= 58;
    const ring = clamp(Math.max(icon + 12, Math.min(r.width, r.height)), 24, 44);
    const nativeAnchor = anchorRect.width > 0 && anchorRect.width <= 64 ? anchorRect.width : r.width;
    const slotW = clamp(packed ? nativePitch - gap : nativeAnchor || ring, 24, 54);
    return { slotW, slotH:clamp(Math.max(icon + 6, r.height), 24, 44), icon, ring,
      leading:packed ? clamp(nativePitch - gap - slotW/2 - (anchorRect.right-(ir?.width ? ir.left+ir.width/2 : r.left+r.width/2)) - (parseFloat(getComputedStyle(point.anchor).marginRight)||0), -6, 12) : 0,
      flex, packed, fg:getComputedStyle(svg || shareRef).color };
  }

  function applyButtonMetrics(wrap, m) {
    wrap.dataset.eagleFlow = m.flex ? "flex" : "inline";
    wrap.toggleAttribute("data-eagle-packed", m.packed);
    for (const [prop, value] of Object.entries({
      "--eagle-slot-w": m.slotW, "--eagle-slot-h": m.slotH, "--eagle-ring-size": m.ring,
      "--eagle-icon": m.icon, "--eagle-leading": m.leading,
    })) wrap.style.setProperty(prop, value + "px");
    if (m.fg) wrap.style.setProperty("--eagle-native-fg", m.fg);
  }

  function refreshOneWrap(wrap) {
    if (!wrap || !wrap.isConnected) return;
    const owner = wrap._eagleArticle;
    let shareRef = wrap._eagleShare;
    let anchor = wrap._eagleAnchor;
    if (!shareRef || !shareRef.isConnected || !anchor || !anchor.isConnected) {
      const bar = findActionBar(owner);
      shareRef = bar ? findShareControl(bar) : null;
      const point = shareRef ? findButtonInsertPoint(bar, shareRef) : null;
      anchor = point && point.anchor;
      if (!shareRef || !anchor) return;
      wrap._eagleShare = shareRef;
      wrap._eagleAnchor = anchor;
    }
    const parent = anchor.parentElement;
    if (!parent) return;
    const point = { anchor: anchor, parent: parent };
    const m = readNativeButtonMetrics(shareRef, point);
    if (!(m.slotW > 0 && m.slotH > 0 && m.ring > 0 && m.icon > 0)) return;
    applyButtonMetrics(wrap, m);
  }

  function refreshOwnedMetrics() {
    let articles = [];
    try { articles = Array.from(document.querySelectorAll("article")); } catch (e) { return; }
    for (const art of articles) {
      const wrap = ownedWrap(art);
      if (wrap) refreshOneWrap(wrap);
    }
  }

  function ownedWrap(article) {
    try {
      for (const w of article.querySelectorAll(".eagle-bar-wrap")) {
        if (!isInQuotedTweet(w, article)) return w;
      }
    } catch (e) {}
    return null;
  }

  function libraryIndexing() {
    return !!(library.loading || library.loadingMore || (library.loaded && library.hasMore));
  }

  function syncButton(btn, article) {
    if (!btn || !article) return;
    if (btn.classList.contains("eagle-busy") || btn.classList.contains("eagle-pending")) return;
    try {
      const wrap = btn.closest && btn.closest(".eagle-bar-wrap");
      const share = wrap && wrap._eagleShare;
      if (share) {
        const svg = share.querySelector("svg");
        const c = getComputedStyle(svg || share).color;
        if (c) wrap.style.setProperty("--eagle-native-fg", c);
      }
    } catch (e) {}
    btn.classList.remove("eagle-saved", "eagle-fail", "eagle-waiting", "eagle-checking");
    setButtonTip(btn, btn.classList.contains("eagle-quote-save") ? "单独保存引用帖" : BTN_TITLE);
    const media = collectMedia(article);
    if (!media.hasMedia) return;
    if (media.pending > 0 && !media.targets.length) {
      btn.classList.add("eagle-waiting");
      setButtonTip(btn, waitingTitle(media));
      return;
    }
    if (isArticleSaved(article, media)) {
      btn.classList.add("eagle-saved");
      setButtonTip(btn, "已保存到 Eagle");
    } else if (libraryIndexing()) {
      btn.classList.add("eagle-checking");
      setButtonTip(btn, "正在核对 Eagle 收藏…");
    } else if (media.pending > 0) {
      // Some videos are still resolving, but at least one media item is ready.
      // Keep the button usable instead of trapping it in the waiting state.
      setButtonTip(btn, "保存到 Eagle（部分视频等待中）");
    }
  }

  function syncAllButtons() {
    let articles = [];
    try { articles = Array.from(document.querySelectorAll("article")); } catch (e) { return; }
    for (const art of articles) {
      if (isNestedPostRoot(postRoot(art))) {
        const stale = ownedWrap(art);
        if (stale) stale.remove();
        continue;
      }
      const wrap = ownedWrap(art);
      if (!wrap) continue;
      syncButton(wrap.querySelector(".eagle-bar-btn:not(.eagle-gear)"), art);
    }
    if (quoteFab && quoteFab.classList.contains("show") && quoteFabScope && quoteFabScope.root.isConnected) syncQuoteFabState(quoteFabScope.root);
  }

  function injectOneArticle(art) {
    if (!art || !art.isConnected || isNestedPostRoot(postRoot(art))) return;
    if (applyPromotedVisibility(art)) return;
    bindCollageTrigger(art);
    const hasQuote = syncQuoteButtons(art);
    const existing = ownedWrap(art);
    const saveButton = existing?.querySelector(".eagle-bar-btn:not(.eagle-gear)");
    if (saveButton) { syncButton(saveButton, art); return; }
    // Show the button as soon as the tweet HAS media (even if the video's mp4
    // address has not arrived yet); it renders as a waiting state and turns
    // usable automatically once harvest() finds the address.
    let media = null;
    try { media = collectMedia(art); } catch (e) {}
    if (!media || (!media.hasMedia && !hasQuote)) return;
    if (existing && !media.hasMedia) return;
    const bar = findActionBar(art);
    if (!bar) return;
    const wrap = makeBarButton(art, media.hasMedia);
    wrap._eagleArticle = art;
    const shareRef = findShareControl(bar);
    const point = shareRef ? findButtonInsertPoint(bar, shareRef) : null;
    if (shareRef && point && point.parent) {
      const m = readNativeButtonMetrics(shareRef, point);
      if (!(m.slotW > 0 && m.slotH > 0 && m.ring > 0 && m.icon > 0)) return;
      applyButtonMetrics(wrap, m);
      try { point.parent.insertBefore(wrap, point.anchor.nextSibling); } catch (e) { return; }
      existing?.remove();
      wrap._eagleShare = shareRef;
      wrap._eagleAnchor = point.anchor;
      observeBarParent(point.parent);
    } else {
      try { bar.appendChild(wrap); } catch (e) { return; }
      existing?.remove();
    }
    syncButton(wrap.querySelector(".eagle-bar-btn:not(.eagle-gear)"), art);
  }

  function syncQuoteButtons(article) {
    const scopes = refreshQuoteScopes(article);
    if (quoteFabScope && article.contains(quoteFabScope.root) && !quoteAllowed()) hideQuoteFab();
    if (!quoteAllowed()) return scopes.length > 0;
    for (const scope of scopes) {
      if (hasMediaNode(scope.root)) bindQuoteScope(scope.root);
    }
    return scopes.length > 0;
  }

  let quoteFab = null;
  let quoteFabScope = null;
  let quoteShowTimer = null;
  let quoteHideTimer = null;
  let quotePositionFrame = 0;
  const quoteBoundScopes = new WeakSet();
  const quoteSaveStates = new WeakMap();
  function quoteState(root) {
    let state = quoteSaveStates.get(root);
    if (!state) { state = el("button", "eagle-quote-save"); quoteSaveStates.set(root, state); }
    return state;
  }
  function syncQuoteFabState(root) {
    const state = quoteState(root);
    syncButton(state, root);
    if (!quoteFab || quoteFabScope?.root !== root) return;
    for (const c of ["eagle-busy", "eagle-pending", "eagle-waiting", "eagle-checking", "eagle-saved", "eagle-fail"]) quoteFab.classList.toggle(c, state.classList.contains(c));
    setButtonTip(quoteFab, state.classList.length > 1 && state.dataset.eagleTip ? state.dataset.eagleTip : actionText("单独保存引用帖", "Save quoted post"));
  }

  function bindQuoteScope(root) {
    if (!root || quoteBoundScopes.has(root)) return;
    quoteBoundScopes.add(root);
    root.addEventListener("pointerenter", () => scheduleShowQuote(root));
    root.addEventListener("pointerleave", () => scheduleHideQuote(180));
    root.addEventListener("focusin", () => scheduleShowQuote(root));
    root.addEventListener("focusout", (ev) => {
      if (!root.contains(ev.relatedTarget)) scheduleHideQuote(180);
    });
  }

  function ensureQuoteFab() {
    if (quoteFab && quoteFab.isConnected) return quoteFab;
    quoteFab = el("button", "eagle-media-action eagle-quote-save eagle-quote-fab", QUOTE_SAVE_SVG + "<span>" + actionText("单独保存", "Save quote") + "</span>");
    quoteFab.id = "eagle-quote-save-fab";
    quoteFab.type = "button";
    quoteFab.addEventListener("pointerenter", () => clearTimeout(quoteHideTimer));
    quoteFab.addEventListener("pointerleave", () => scheduleHideQuote(160));
    quoteFab.addEventListener("focusout", (ev) => {
      if (quoteFab.classList.contains("show") && !quoteFab.contains(ev.relatedTarget) && !quoteFabScope?.root?.contains(ev.relatedTarget)) scheduleHideQuote(160);
    });
    quoteFab.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const scope = quoteFabScope;
      if (scope) {
        const task = handleClick(quoteState(scope.root), scope.root);
        syncQuoteFabState(scope.root);
        Promise.resolve(task).catch((error) => log("引用帖保存失败", error?.message)).finally(() => syncQuoteFabState(scope.root));
      }
    });
    document.body.appendChild(quoteFab);
    return quoteFab;
  }

  function positionQuoteFab() {
    if (!quoteFab || !quoteFabScope) return;
    const root = quoteFabScope.root;
    if (!root || !root.isConnected) { hideQuoteFab(); return; }
    const raw = root.getBoundingClientRect();
    const viewportW = document.documentElement.clientWidth || innerWidth, viewportH = document.documentElement.clientHeight || innerHeight;
    const left = Math.max(0, raw.left), right = Math.min(viewportW, raw.right);
    const top = Math.max(0, raw.top), bottom = Math.min(viewportH, raw.bottom);
    const edit = Array.from(root.querySelectorAll('button[aria-label],[role="button"][aria-label],button[title]')).find((b) => isEditPictureControl(b) && b.getClientRects().length);
    matchEditChrome(quoteFab, edit);
    const w = quoteFab.offsetWidth || 32, h = quoteFab.offsetHeight || 32;
    // Anchor to the whole card's bottom-right edge, not the image/edit overlay.
    // If its bottom is outside the viewport, do not stick a button on mid-image.
    if (raw.bottom > viewportH || right - left < w + 12 || bottom - top < h + 12) { quoteFab.classList.remove("show"); return; }
    const er = edit?.getBoundingClientRect();
    const overlaps = er && er.right > right-w-8 && er.bottom > bottom-h-8 && er.top < bottom;
    if (overlaps && er.left-w-8 >= left) {
      quoteFab.style.right = Math.round(viewportW - er.left + 8) + "px";
      quoteFab.style.top = Math.round(Math.min(bottom-h-4,er.top)) + "px";
    } else {
      const y = (overlaps ? er.top : bottom) - h - 8;
      if (y < top) { quoteFab.classList.remove("show"); return; }
      quoteFab.style.right = Math.round(viewportW - right + 8) + "px";
      quoteFab.style.top = Math.round(y) + "px";
    }
    if (!quoteFab.classList.contains("show")) syncQuoteFabState(root);
    quoteFab.classList.add("show");
  }

  function scheduleQuotePosition() {
    if (quotePositionFrame) return;
    quotePositionFrame = requestAnimationFrame(() => {
      quotePositionFrame = 0;
      positionQuoteFab();
    });
  }

  function showQuoteFabFor(root) {
    if (!root || !root.isConnected || !quoteAllowed()) return false;
    if (!quoteScopeStatus.has(root) || !hasMediaNode(root)) return false;
    const status = quoteScopeStatus.get(root);
    quoteFabScope = { root: root, status: status };
    clearTimeout(quoteShowTimer);
    clearTimeout(quoteHideTimer);
    const fab = ensureQuoteFab();
    fab.querySelector("span").textContent = actionText("单独保存", "Save quote");
    syncQuoteFabState(root);
    positionQuoteFab();
    return true;
  }

  function scheduleShowQuote(root) {
    if (!quoteAllowed() || !quoteScopeStatus.has(root)) return;
    // Do not leave the previous post's action clickable during the next hover delay.
    if (quoteFabScope && quoteFabScope.root !== root) hideQuoteFab();
    clearTimeout(quoteShowTimer);
    clearTimeout(quoteHideTimer);
    quoteShowTimer = setTimeout(() => showQuoteFabFor(root), 90);
  }

  function scheduleHideQuote(delay) {
    clearTimeout(quoteShowTimer);
    clearTimeout(quoteHideTimer);
    quoteHideTimer = setTimeout(() => {
      if (quoteFab && (quoteFab.matches(":hover") || document.activeElement === quoteFab)) return;
      hideQuoteFab();
    }, delay == null ? 160 : delay);
  }

  function hideQuoteFab() {
    clearTimeout(quoteShowTimer);
    clearTimeout(quoteHideTimer);
    if (quoteFab) quoteFab.classList.remove("show");
    quoteFabScope = null;
  }

  function injectAll() {
    injectCSS();
    for (const art of collectPostArticles()) injectOneArticle(art);
  }

  /* =========================== 08. Original-media transactions & delayed receipts =========================== */

  async function handleClick(btn, article) {
    if (btn.classList.contains("eagle-busy")) return;
    const wasPending = btn.classList.contains("eagle-pending");
    let media = collectMedia(article);
    if (media.pending > 0 && !media.targets.length) {
      btn.classList.add("eagle-waiting");
      flashButtonTip(btn, waitingTitle(media), 2000);
      if (quoteScopeStatus.has(article)) beginSavePreview(article, article, [], waitingTitle(media)).status(waitingTitle(media), 2500);
      return;
    }
    if (!media.targets.length) {
      btn.classList.add("eagle-fail");
      flashButtonTip(btn, "没有可保存的媒体", 2500);
      setTimeout(() => { btn.classList.remove("eagle-fail"); syncButton(btn, article); }, 2500);
      return;
    }
    const preventResave = getCfg("preventResave");
    let preview = wasPending ? null : beginSavePreview(quoteScopeStatus.has(article) ? article : btn, article, media.targets, "");
    btn.classList.add("eagle-busy");
    try {
      await refreshLibrary(100);
      await revalidateCachedCandidates(article, media);
    } finally { btn.classList.remove("eagle-busy"); }
    if (btn.classList.contains("eagle-pending")) return;
    if (!preview) preview = beginSavePreview(quoteScopeStatus.has(article) ? article : btn, article, media.targets, "");
    let targets = preventResave ? unsavedTargets(article, media) : media.targets;
    if (preventResave && targets.length && library.hasMore) {
      preview.replace(targets, "");
      btn.classList.add("eagle-busy");
      try { await waitForLibraryHistory(); media = collectMedia(article); await revalidateCachedCandidates(article, media); } finally { btn.classList.remove("eagle-busy"); }
      targets = unsavedTargets(article, media);
    }
    if (!targets.length && preventResave) {
      const epoch = library.epoch;
      btn.classList.add("eagle-busy");
      try {
        await ensureCurrentLibrary();
        if (library.epoch !== epoch) { await refreshLibrary(100); await revalidateCachedCandidates(article, media); targets = unsavedTargets(article, media); }
      } finally { btn.classList.remove("eagle-busy"); }
    }
    if (!targets.length) {
      if (preview) preview.status(media.pending ? waitingTitle(media) : "已存在于 Eagle（未重复下载）", 1200);
      syncButton(btn, article);
      flashButtonTip(btn, media.pending ? waitingTitle(media) : "已存在于 Eagle（未重复下载）", 1800);
      return;
    }
    const expectedEpoch = library.epoch;
    const save = (extra) => doSaveAll(btn, media, article, extra, preventResave, preview, expectedEpoch);
    if (getCfg("askCategory")) {
      const first = targets[0];
      const previewName = targets.length === 1
        ? targetFileNameFor(article, first, media.targets.indexOf(first), media.targets.length) : "";
      if (!preview || preview.current()) hideSavePreview(0);
      preview = null; // A later submit from the category panel is a new user action.
      openCategoryPanel(targets, article, save, previewName);
    } else {
      await save(null);
    }
  }

  async function doSaveAll(btn, media, article, extra, preventResave, preview, expectedEpoch = library.epoch) {
    if (btn.classList.contains("eagle-busy")) return;
    btn.classList.add("eagle-busy");
    btn.classList.remove("eagle-checking", "eagle-waiting", "eagle-saved");
    if (preview) preview.replace(media.targets, "");
    else preview = beginSavePreview(quoteScopeStatus.has(article) ? article : btn, article, media.targets, "");
    try {
      await ensureCurrentLibrary();
      if (!library.loaded) await loadLibraryIndex();
      if (extra && Object.prototype.hasOwnProperty.call(extra, "folderId")) { await refreshLibrary(100); await revalidateCachedCandidates(article, media); }
    } catch (e) {}
    if (library.epoch !== expectedEpoch) { btn.classList.remove("eagle-busy"); preview.status("Eagle 库已切换，请重新选择后保存", 3000); return; }
    const targets = preventResave ? unsavedTargets(article, media) : media.targets;
    if (!targets.length) {
      btn.classList.remove("eagle-busy");
      preview.status("已存在于 Eagle（未重复下载）", 1200);
      syncButton(btn, article);
      return;
    }
    if (targets.length !== media.targets.length) preview.replace(targets, "");
    const total = targets.length;
    const results = [];
    const saveStatus = getStatusInfo(article);
    const excludedKeys = await snapshotReceiptKeys();
    if (library.epoch !== expectedEpoch) { btn.classList.remove("eagle-busy"); preview.status("Eagle 库已切换，请重新选择后保存", 3000); return; }
    const plans = targets.map((t) => ({
      url: t.url,
      type: t.type,
      sourceStatus: t.sourceStatus || null,
      sourceStatusId: t.sourceStatus?.id || null,
      publishedAt: publishedDateFor(article,t.sourceStatus || saveStatus).value,
      sourceMediaKind: t.sourceStatus?.mediaKind || t.mediaKind || "",
      sourceMediaIndex: t.sourceStatus?.mediaIndex || t.mediaIndex || 0,
      sourceUnique: sourceHasUniqueAsset(t, t.sourceStatus?.id || saveStatus?.id),
      name: extra?.name && total === 1 ? targetFileName(extra.name, 0, 1)
        : targetFileNameFor(article, t, media.targets.indexOf(t), media.targets.length),
    }));
    const routedBySource = new Map();
    /* Phase 1: submit each item separately.
       Submission and confirmation stay separate:
         awaiting confirmation inside the loop would block later items up to 45s per item.
           This made saves look partial and let one slow item delay the rest.
         Submit everything first, then confirm together so one click submits all. */
    for (let i = 0; i < total; i++) {
      const plan = plans[i];
      const exactExisting = media.unverifiedTargets?.has(plan.url) ? null : exactAssetReceipt(plan, saveStatus?.id);
      if (preventResave && exactExisting) {
        results.push({ ...plan, item: exactExisting, existing: true, error: null });
        continue;
      }
      try {
        const sourceKey = plan.sourceStatusId || saveStatus?.id || "current";
        if (!routedBySource.has(sourceKey)) routedBySource.set(sourceKey, prepareSaveExtra({ ...extra, mediaSource: plan.sourceStatus, publishedAt:plan.publishedAt,libraryEpoch:expectedEpoch }, article));
        const routed = await routedBySource.get(sourceKey);
        const result = await submitOne(plan.url, plan.name, { ...routed, mediaSource: plan.sourceStatus, mediaTarget: plan, libraryEpoch: expectedEpoch }, article);
        const duplicateReply = !result.started && exactExisting && /duplicate|already\s+exists|已存在|重复/i.test(String(result.error || ""));
        results.push(duplicateReply ? { ...plan, item: exactExisting, existing: true, error: null } :
          { ...plan, item: null, existingCandidate: exactExisting, error: result.started ? null : result.error || "提交失败" });
        if (result.rateLimited) {
          for (const unsubmitted of plans.slice(i + 1)) results.push({ ...unsubmitted, item: null, paused: true, error: "Eagle 限流，暂停后续提交" });
          break;
        }
      } catch (error) {
        results.push({ ...plan, item: null, error: actionText("自动归档失败：", "Auto-folder unavailable: ") + String(error?.message || error) });
        if (error?.rateLimited) {
          for (const unsubmitted of plans.slice(i + 1)) results.push({ ...unsubmitted, item: null, paused: true, error: "Eagle 限流，暂停后续提交" });
          break;
        }
      }
      // submitOne uses the shared tab-wide queue; no per-batch second delay.
    }

    const failedSubmit = results.filter((r) => r.error);
    const accepted = results.filter((r) => !r.error && !r.existing).length;
    const skipped = results.filter((r) => r.existing).length;
    log("提交阶段完成：已接受 " + accepted + " / " + total + "，已有 " + skipped + "，失败或暂停 " + failedSubmit.length);
    let likeOutcome = "";
    if (getCfg("likeOnSave") && accepted) likeOutcome = likeCurrentPost(article);

    /* Phase 2: confirm concurrently with one shared deadline (Eagle returns 200 async).
       The in-page preview reports only observed states. Native notice is a client request, not a receipt. */
    await confirmAll(results, saveStatus, excludedKeys);

    btn.classList.remove("eagle-busy");
    setButtonTip(btn, BTN_TITLE);
    const okItems = results.filter((r) => r.item).map((r) => r.item);
    const allExisting = results.length && results.every((r) => r.existing);
    const pendingList = results.filter((r) => r.pending);
    const badList = results.filter((r) => !r.item && !r.pending);
    const likeNote = (getCfg("likeOnSave") && likeOutcome)
      ? ((likeOutcome === "clicked" || likeOutcome === "already") ? "已喜欢" : "点赞未确认")
      : "";

    const failed = badList.filter((r) => !r.paused), paused = badList.filter((r) => r.paused);
    const reason = String(failed[0]?.error || "未知原因").replace(/\s+/g, " ").trim().slice(0, 60);
    const failure = [failed.length ? failed.length + " 项提交失败：" + reason : "", paused.length ? paused.length + " 项暂停提交" : ""].filter(Boolean).join("；");
    if (failure) {
      btn.classList.add("eagle-fail");
      log(failure);
      setTimeout(() => { btn.classList.remove("eagle-fail"); syncButton(btn, article); }, 5000);
    }
    if (pendingList.length) {
      // Track accepted entries even when a sibling submit failed.
      btn.classList.add("eagle-pending");
      preview.status(failure || "");
      setButtonTip(btn, actionText("保存中", "Saving")); // Active state, not a second progress window.
      const done = () => {
        btn.classList.remove("eagle-pending");
        syncButton(btn, article);
      };
      trackPendingSaveEntries(pendingList, saveStatus, excludedKeys, (resolved) => {
        done();
        preview.status(failure ? "部分已保存；" + failure : resolved.every((entry) => entry.existing) && !okItems.length ? "已存在于 Eagle（未新增）" : "已保存到 Eagle", failure ? 4500 : 1800);
        const first = resolved.find((entry) => entry.item?.id);
        if (getCfg("autoOpen") && first) setTimeout(() => openEagleItem(first.item.id), 300);
      }, () => {
        done();
        preview.status("Eagle 尚未确认，请到 Eagle 查看" + (failure ? "；" + failure : ""), 6000);
      }, results);
    } else if (failure) {
      preview.status(failure, 3200);
      setButtonTip(btn, failure);
    } else {
      syncButton(btn, article);
      preview.status(allExisting ? "已存在于 Eagle（未重复下载）" : skipped ? skipped + " 项已存在 · 其余已保存到 Eagle" : "已保存到 Eagle", 1800);
      if (likeNote && btn.classList.contains("eagle-saved")) flashButtonTip(btn, "已保存 · " + likeNote, 3000);
      if (getCfg("autoOpen") && okItems[0]?.id) setTimeout(() => openEagleItem(okItems[0].id), 700);
    }
  }

  // Submit one task to Eagle without waiting for download completion.
  async function submitOne(url, name, extra, article) {
    try {
      const r = await paceSubmission(async () => {
        await ensureCurrentLibrary();
        if (extra?.libraryEpoch !== undefined && library.epoch !== extra.libraryEpoch) throw new Error("Eagle 库已切换，本项未提交");
        return saveToEagle(url, name, extra, article);
      });
      if (!r || r.status !== "success") {
        return { started: false, error: "Eagle 返回：" + JSON.stringify(r).slice(0, 120) };
      }
      return { started: true };
    } catch (e) {
      return { started: false, error: e.message, rateLimited: !!e.rateLimited };
    }
  }

  // Submission succeeded (HTTP 200) but polling did not confirm it in time.
  // This is pending, not failed; large files or a busy Eagle commonly need more time.
  const PENDING_MARK = Symbol("eagle-pending");

  // Compare the same newest-items window before and after submission. A
  // failed baseline cannot prove freshness; the save may still be accepted.
  async function snapshotReceiptKeys() {
    try {
      await ensureCurrentLibrary();
      const epoch = library.epoch;
      const page = await fetchLibraryPage(0, 100, 2000);
      if (epoch !== library.epoch) return null;
      indexRecentPage(page);
      if (epoch !== library.epoch) return null;
      const keys = new Set(page.map((it) => itemKeyOf(it, normalizeNameKey(it.name))));
      keys.libraryEpoch = epoch;
      return keys;
    } catch (e) { return null; }
  }

  // Poll until submitted media are confirmed in the Eagle library.
  async function confirmAll(results, statusInfo, excludedKeys) {
    const entries = results.filter((r) => !r.error && !r.existing);
    if (!entries.length) return;
    const statusId = statusInfo?.id || null;
    const expectedEpoch = excludedKeys?.libraryEpoch ?? library.epoch;
    const deadline = Date.now() + CONFIRM_TIMEOUT_MS;
    function claim(entry, it) {
      entry.item = it;
      excludedKeys.add(itemKeyOf(it, normalizeNameKey(it.name)));
      const key = mediaKey(entry.url);
      if (key) savedIds.add(key);
      rememberAssetReceipt(entry, it, statusId);
    }
    while (excludedKeys) {
      const recent = (await refreshLibrary(100)) || [];
      if (library.epoch !== expectedEpoch) break;
      const available = (it) => !excludedKeys.has(itemKeyOf(it, normalizeNameKey(it.name)));
      for (const entry of entries.filter((r) => !r.item)) {
        const found = recent.find((it) => available(it) && itemMatchesSaveEntry(entry, it, statusId, false));
        if (found) claim(entry, found);
      }
      // Eagle can sanitize a filename. Use the post and type when the submission has just one target of that type.
      const pending = entries.filter((r) => !r.item);
      for (const entry of pending) {
        const found = recent.find((it) => available(it) && itemMatchesSaveEntry(entry, it, statusId, true, results));
        if (found) claim(entry, found);
      }
      if (entries.every((e) => e.item) || Date.now() >= deadline) break;
      await sleep(CONFIRM_INTERVAL_MS);
    }
    for (const entry of entries) {
      if (!entry.item && library.epoch !== expectedEpoch) { entry.error = "Eagle 库已切换；原请求未确认"; continue; }
      if (!entry.item && entry.existingCandidate) {
        let known = entry.existingCandidate;
        const key = itemKeyOf(known, normalizeNameKey(known.name));
        if (!library.recentValid || !library.recentKeys.has(key)) {
          try {
            const r = await apiGet("/api/item/info?id=" + encodeURIComponent(known.id), 1500);
            known = r?.status === "success" && String(r.data?.id) === String(known.id) && !r.data.isDeleted ? r.data : null;
          } catch (e) { known = null; }
        } else { known = library.items.get(key); }
        if (library.epoch !== expectedEpoch) { entry.error = "Eagle 库已切换；原请求未确认"; continue; }
        if (known && known.url === entry.existingCandidate.url && itemMediaType(known) === entry.type && !isDerivedItem(known) && ordinalCompatible(entry, known, entry.sourceStatusId || statusId)) { entry.item = known; entry.existing = true; }
      }
      if (!entry.item) entry.pending = PENDING_MARK;
    }
  }

  const pendingSaveGroups = new Set();
  const pendingClaimedItemKeys = new Set();
  const PENDING_SAVE_TIMEOUT_MS = 120000;

  function itemMatchesSaveEntry(entry, it, statusId, allowTypeFallback, pendingEntries) {
    if (it?.isDeleted) return false;
    const fallbackStatus = statusId;
    statusId = entry.sourceStatusId || statusId;
    if (!!entry.collage !== isCollageItem(it) || !!entry.snapshot !== isSnapshotItem(it)) return false;
    const type = itemMediaType(it);
    if (it.ext && type !== entry.type) return false;
    const key = entry.mediaKey !== undefined ? entry.mediaKey : mediaKey(entry.url);
    const storedKey = mediaKey(it.url);
    if (storedKey) return !!key && key === storedKey;
    // Without a permalink, a recent file of the same type alone is not a
    // receipt. Allow only an exact typed name, without another source URL.
    const itemStatus = statusIdOfUrl(it.url);
    if (statusId ? itemStatus !== statusId : !!it.url) return false;
    if (statusId && !ordinalCompatible(entry, it, statusId)) return false;
    const ref = mediaPermalink(it.url), ordinal = targetOrdinal(entry, statusId);
    if (ref && ordinal && ref.id === statusId && ref.mediaKind === ordinal.kind && ref.mediaIndex === ordinal.index && type === entry.type) return true;
    // Bare status URLs do not prove the identity of an individual album asset.
    // Even a same-name fresh row can be an earlier delayed import of a sibling.
    if (statusId && !entry.collage && !entry.snapshot && !entry.sourceUnique && !sourceHasUniqueAsset(entry, statusId)) return false;
    const itemName = normalizeNameKey(it.name);
    const name = normalizeNameKey(entry.name);
    const sanitized = normalizeNameKey(String(entry.name || "").replace(/%/g, ""));
    if (name && type === entry.type && (itemName === name || itemName === sanitized)) return true;
    if (!statusId || !allowTypeFallback || entry.collage || entry.snapshot || !pendingEntries || type !== entry.type || !entry.sourceUnique) return false;
    return pendingEntries.filter((r) => r.type === entry.type && (r.sourceStatusId || fallbackStatus) === statusId).length === 1;
  }

  function resolvePendingSaveGroups(items) {
    if (!pendingSaveGroups.size) return;
    let changed = false;
    // Hydrated history is not evidence of a new download.
    for (const group of Array.from(pendingSaveGroups)) {
      const available = (it) => {
        const key = itemKeyOf(it, normalizeNameKey(it.name));
        return group.excludedKeys !== null && !group.excludedKeys.has(key) && !pendingClaimedItemKeys.has(key);
      };
      const claim = (entry, it) => {
        const key = itemKeyOf(it, normalizeNameKey(it.name));
        entry.item = it;
        delete entry.pending;
        group.excludedKeys.add(key);
        pendingClaimedItemKeys.add(key);
        if (entry.mediaKey) savedIds.add(entry.mediaKey);
        rememberAssetReceipt(entry, it, group.statusId);
        changed = true;
      };
      for (const entry of group.entries) {
        if (entry.item) continue;
        const found = items.find((it) => available(it) && itemMatchesSaveEntry(entry, it, group.statusId, false));
        if (!found) continue;
        claim(entry, found);
      }
      const pending = group.entries.filter((entry) => !entry.item);
      for (const entry of pending) {
        const found = items.find((it) => available(it) && itemMatchesSaveEntry(entry, it, group.statusId, true, group.allTypes));
        if (found) claim(entry, found);
      }
      for (const entry of group.entries) {
        if (entry.item) continue;
        const existing = exactAssetReceipt(entry, group.statusId);
        if (existing && library.recentValid && library.recentKeys.has(itemKeyOf(existing, normalizeNameKey(existing.name)))) { entry.item = existing; entry.existing = true; changed = true; }
      }
      if (group.entries.every((entry) => entry.item)) {
        pendingSaveGroups.delete(group);
        clearTimeout(group.timeout);
        try { group.onResolved(group.entries); } catch (e) {}
      } else if (Date.now() - group.created > PENDING_SAVE_TIMEOUT_MS) {
        pendingSaveGroups.delete(group);
        clearTimeout(group.timeout);
        try { if (group.onTimeout) group.onTimeout(); } catch (e) {}
      }
    }
    if (!pendingSaveGroups.size) pendingClaimedItemKeys.clear();
    if (changed) scheduleButtonSync();
  }

  function trackPendingSaveEntries(entries, statusInfo, excludedKeys, onResolved, onTimeout, allEntries = entries) {
    if (!entries || !entries.length) return;
    const group = {
      entries: entries.map((entry) => ({
        type: entry.type, name: entry.name, collage: !!entry.collage, snapshot:!!entry.snapshot,
        url: entry.url, sourceStatusId: entry.sourceStatusId || null, sourceUnique: !!entry.sourceUnique,
        sourceMediaKind: entry.sourceMediaKind, sourceMediaIndex: entry.sourceMediaIndex,
        item: entry.item || null, error: entry.error || null,
        mediaKey: entry.mediaKey !== undefined ? entry.mediaKey : mediaKey(entry.url),
      })),
      statusId: statusInfo?.id || null,
      allTypes: allEntries.map(({ type, sourceStatusId }) => ({ type, sourceStatusId })),
      excludedKeys: excludedKeys === null ? null : new Set(excludedKeys),
      onResolved: onResolved,
      onTimeout: onTimeout,
      created: Date.now(),
    };
    pendingSaveGroups.add(group);
    group.timeout = setTimeout(() => {
      if (!pendingSaveGroups.delete(group)) return;
      if (!pendingSaveGroups.size) pendingClaimedItemKeys.clear();
      if (group.onTimeout) group.onTimeout();
    }, PENDING_SAVE_TIMEOUT_MS);
    // The next fresh poll can resolve these entries; never scan cached history here.
  }

  /* =========================== 09. Original-image collage: geometry, rendering & transaction =========================== */

  const COLLAGE_MAX_SIDE = 4096;
  const COLLAGE_MAX_PIXELS = 16000000;
  const COLLAGE_MAX_BLOB_BYTES = 128 * 1024 * 1024;
  const COLLAGE_SVG = `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <g fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="3.5" y="3.5" width="17" height="17" rx="3"/><path d="M11 4v16m0-9h9"/></g>
  </svg>`;
  const QUOTE_SAVE_SVG = `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <path d="M12 4v11m-4-4 4 4 4-4M5 17v3h14v-3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;

  let collageFab = null;
  let collageHoverArticle = null;
  let collageFabArticle = null;
  let collageFabContainer = null;
  let collageShowTimer = null;
  let collagePositionFrame = 0;
  let collageEditObserver = null;
  let collageObservedEdit = null;
  const collageBoundArticles = new WeakSet();

  function collageModelsForArticle(article) {
    if (!article) return [];
    const media = collectMedia(article);
    const targets = media.targets.filter((t) => t.type === "image" && !/^data:image\//i.test(t.url || ""));
    if (targets.length < 2) return [];
    return previewModels(article, targets);
  }

  function collageModes(count) {
    const modes = [{ mode: "row", label: "横排" }, { mode: "col", label: "竖排" }];
    if (count === 4) modes.push({ mode: "grid", label: "2×2" });
    else if (count >= 4) modes.push({ mode: "grid", label: "网格" });
    return modes;
  }

  function collageGrid(count, mode, customCols) {
    if (mode === "col") return { cols: 1, rows: count };
    if (mode === "custom") {
      const cols = Math.max(1, Math.min(count, Math.round(Number(customCols) || count)));
      return { cols: cols, rows: Math.ceil(count / cols) };
    }
    if (mode === "grid") {
      const cols = Math.ceil(Math.sqrt(count));
      return { cols: cols, rows: Math.ceil(count / cols) };
    }
    return { cols: count, rows: 1 };
  }

  // One geometry model for preview, size hint and export. A single row uses a
  // common height, a column a common width. Equal-axis slices retain their
  // original pixel scale; mixed sizes fit without cropping or upscaling.
  // A multi-row grid is intentionally a montage, with any needed transparent
  // padding outside the full image, never a guessed reconstruction of artwork.
  function planCollageLayout(sizes, mode, customCols, maxSide, maxPixels) {
    if (!sizes.length || sizes.some(({ width, height }) =>
      !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0)) return null;
    const grid = collageGrid(sizes.length, mode, customCols);
    let totalW = 0, totalH = 0, rects;
    if (grid.rows === 1) {
      totalH = Math.min(...sizes.map((s) => s.height));
      const widths = sizes.map(({ width, height }) => width * (totalH / height));
      totalW = widths.slice().sort((a, b) => a - b).reduce((sum, w) => sum + w, 0);
      let x = 0;
      rects = widths.map((w) => {
        const rect = { x, y: 0, width: w, height: totalH };
        x += w;
        return rect;
      });
    } else if (grid.cols === 1) {
      totalW = Math.min(...sizes.map((s) => s.width));
      const heights = sizes.map(({ width, height }) => height * (totalW / width));
      totalH = heights.slice().sort((a, b) => a - b).reduce((sum, h) => sum + h, 0);
      let y = 0;
      rects = heights.map((h) => {
        const rect = { x: 0, y, width: totalW, height: h };
        y += h;
        return rect;
      });
    } else {
      const cellW = Math.max(...sizes.map((s) => s.width));
      const cellH = Math.max(...sizes.map((s) => s.height));
      totalW = cellW * grid.cols;
      totalH = cellH * grid.rows;
      rects = sizes.map(({ width, height }, i) => ({
        x: (i % grid.cols) * cellW + (cellW - width) / 2,
        y: Math.floor(i / grid.cols) * cellH + (cellH - height) / 2,
        width, height,
      }));
    }
    const scale = Math.min(1, maxSide / totalW, maxSide / totalH, Math.sqrt(maxPixels / (totalW * totalH)));
    const width = Math.max(1, Math.floor(totalW * scale));
    const height = Math.max(1, Math.floor(totalH * scale));
    // Round shared boundaries rather than accumulating individually rounded
    // widths. Adjacent tiles then touch at precisely the same integer pixel.
    const px = (x) => Math.round(x * width / totalW);
    const py = (y) => Math.round(y * height / totalH);
    const tiles = rects.map((r) => {
      const x = px(r.x), y = py(r.y);
      return { x, y, width: px(r.x + r.width) - x, height: py(r.y + r.height) - y };
    });
    if (tiles.some((r) => r.width < 1 || r.height < 1)) return null;
    return { width, height, tiles };
  }

  function collagePreviewSizes(models) {
    return models.map(({ el: img }) => ({
      width: img && img.complete ? img.naturalWidth : 0,
      height: img && img.complete ? img.naturalHeight : 0,
    }));
  }

  function drawCollageTile(ctx, image, tile) {
    ctx.drawImage(image, tile.x, tile.y, tile.width, tile.height);
  }

  function drawCollagePreview(canvas, models, mode, customCols, sizes) {
    const plan = planCollageLayout(sizes, mode, customCols, 900, 810000);
    if (!plan) return null;
    canvas.width = plan.width;
    canvas.height = plan.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    for (let i = 0; i < models.length; i++) drawCollageTile(ctx, models[i].el, plan.tiles[i]);
    return plan;
  }

  function isEditPictureControl(el) {
    if (!el) return false;
    const text = [el.getAttribute("aria-label"), el.getAttribute("title"), el.getAttribute("data-testid"),
      (el.textContent || "").trim().slice(0, 40)].filter(Boolean).join(" ").toLowerCase();
    if (/description|alt text|描述|替代文本|画像の説明|이미지 설명/.test(text)) return false;
    return /\bedit\s+(picture|image)\b|edit(picture|image)|编辑图片|編輯圖片|编辑图像|編輯圖像|编辑相片|編輯相片|画像を編集|이미지 편집|editar imagen|editar imagem|modifier l'image|bild bearbeiten|afbeelding bewerken|modifica immagine|редактировать изображение|изменить изображение|resmi düzenle|görseli düzenle|edytuj obraz|edit gambar|تحرير الصورة|تعديل الصورة|छवि संपादित करें|แก้ไขรูปภาพ|chỉnh sửa hình ảnh|редагувати зображення|redigera bild/.test(text);
  }

  function findEditPictureButton(root, article, clipRect, allowPortal) {
    if (!root || !article) return null;
    try {
      const groups = [root.querySelectorAll('button,a,[role="button"]')];
      if (clipRect && allowPortal) {
        groups.push(document.querySelectorAll('button[aria-label],button[title],button[data-testid],[role="button"][aria-label],[role="button"][title],[data-testid*="edit" i]'));
      }
      for (const group of groups) {
        for (const el of group) {
          if (el.closest(".eagle-media-action") || !isEditPictureControl(el)) continue;
          if (isInQuotedTweet(el, article) || isInsideQuoteScope(el, article)) continue;
          const r = el.getBoundingClientRect();
          if (!(r.width > 0 && r.height > 0)) continue;
          if (clipRect && (r.right < clipRect.left || r.left > clipRect.right ||
              r.bottom < clipRect.top || r.top > clipRect.bottom)) continue;
          return el;
        }
      }
    } catch (e) {}
    return null;
  }

  // Read only appearance values from the visible Edit image control (never
  // clone listeners or SVGs). Clear the previous post's tokens on recycling.
  let lastEditChrome = null;
  function matchEditChrome(fab, edit) {
    const vars = ["bg","fg","h","w","r","size","weight","line","icon","px","py","border"];
    if (!edit) {
      for (const key of vars) {
        const prop="--eagle-action-"+key, value=lastEditChrome?.[key];
        if (value) fab.style.setProperty(prop,value); else fab.style.removeProperty(prop);
      }
      return;
    }
    const r = edit.getBoundingClientRect();
    const frame = [edit,...edit.querySelectorAll("div,span")].find(node=>{
      const b=node.getBoundingClientRect(), c=getComputedStyle(node);
      return b.width>=r.width*.75&&b.height>=r.height*.75&&c.backgroundColor!=="transparent"&&!/^rgba\([^)]*,\s*0\)$/.test(c.backgroundColor);
    }) || edit;
    const c = getComputedStyle(frame);
    const svg = edit.querySelector("svg"), ir = svg?.getBoundingClientRect();
    const label = Array.from(edit.querySelectorAll("span")).find(x => x.textContent.trim() && x.getClientRects().length);
    const tc = label ? getComputedStyle(label) : c;
    const inRange = (v, min,max) => parseFloat(v) >= min && parseFloat(v) <= max ? v : "";
    const painted = c.backgroundColor !== "transparent" && !/^rgba\([^)]*,\s*0\)$/.test(c.backgroundColor);
    // Icon width must not inherit the expanded "Edit image" text button width.
    const width = ir?.width > 0 && r.width <= 48 ? r.width + "px" :
      ir?.width > 0 ? Math.max(28,ir.width + 2*(parseFloat(c.paddingLeft)||10))+"px" : "";
    const values = { h:r.height >= 24 && r.height <= 44 ? r.height+"px" : "", w:width,
      icon:ir?.width >= 12 && ir.width <= 24 ? ir.width+"px" : "",
      bg:painted ? c.backgroundColor : "", fg:painted ? c.color : "", r:painted ? c.borderRadius : "",
      size:inRange(tc.fontSize,11,16), weight:parseInt(tc.fontWeight,10)>=500 ? tc.fontWeight : "",
      line:inRange(tc.lineHeight,12,24), px:inRange(c.paddingLeft,0,16), py:inRange(c.paddingTop,0,10),
      border:parseFloat(c.borderTopWidth)>0 ? c.borderTopWidth+" "+c.borderTopStyle+" "+c.borderTopColor : "0" };

    if (values.w && values.h) lastEditChrome = {...values};
    for (const key of vars) {
      const prop = "--eagle-action-"+key;
      if (values[key] && fab.style.getPropertyValue(prop) !== values[key]) fab.style.setProperty(prop, values[key]);
      else if (!values[key] && fab.style.getPropertyValue(prop)) fab.style.removeProperty(prop);
    }
  }

  function placeFloatingActionBesideEdit(fab, rect, edit, inset) {
    const viewportW = document.documentElement.clientWidth || innerWidth;
    const w = fab.offsetWidth || 32;
    const h = fab.offsetHeight || 32;
    let rightPos = viewportW - rect.right + inset;
    let topPos = rect.bottom - h - inset;
    if (edit) {
      const er = edit.getBoundingClientRect();
      rightPos = viewportW - er.left + inset;
      topPos = er.top;
      if (viewportW - rightPos - w < rect.left + 4) {
        rightPos = viewportW - rect.right + inset;
        topPos = er.top - h - inset;
        if (topPos < rect.top + 4) return false;
      }
    }
    rightPos = Math.max(0, Math.min(rightPos, viewportW - rect.left - w - 4));
    const edge = edit ? 0 : 4; // Keep the reference control’s vertical center when it touches an edge.
    topPos = Math.min(Math.max(topPos, rect.top + edge), Math.max(rect.top + edge, rect.bottom - h - edge));
    fab.style.right = Math.round(rightPos) + "px";
    fab.style.top = Math.round(topPos) + "px";
    return true;
  }

  function mediaUnionRect(root) {
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    const add = (r) => {
      if (!r || !(r.width > 0 && r.height > 0)) return;
      left = Math.min(left, r.left); top = Math.min(top, r.top);
      right = Math.max(right, r.right); bottom = Math.max(bottom, r.bottom);
    };
    try {
      for (const el of root.querySelectorAll("img, video")) {
        if (isInQuotedTweet(el, root) || isInsideQuoteScope(el, root)) continue;
        add(el.getBoundingClientRect());
      }
    } catch (e) {}
    if (!isFinite(left)) return root.getBoundingClientRect();
    return { left: left, top: top, right: right, bottom: bottom, width: right - left, height: bottom - top };
  }

  function collageMediaContainer(article, models) {
    const imgs = models.map((model) => model.el).filter((img) => img && img.isConnected);
    if (imgs.length < 2) return null;
    let lca = imgs[0].parentElement;
    while (lca && lca !== article && !imgs.every((img) => lca.contains(img))) lca = lca.parentElement;
    if (!lca || lca === article) return null;
    let chosen = lca;
    let n = lca;
    while (n && n !== article) {
      const cs = getComputedStyle(n);
      if (/(hidden|clip|auto|scroll)/.test(cs.overflowX + " " + cs.overflowY)) { chosen = n; break; }
      n = n.parentElement;
    }
    return chosen;
  }

  function loadImageBlob(url, { signal, onProgress = () => {} } = {}) {
    return new Promise((resolve, reject) => {
      let handle = null, settled = false;
      const finish = (error, blob) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener("abort", abort);
        if (error) reject(error); else resolve(blob);
      };
      const abort = () => {
        finish(new Error("图片下载已取消"));
        try { handle?.abort?.(); } catch (e) {}
      };
      function report(bytes) {
        if (settled) return;
        try { onProgress(bytes); } catch (error) { finish(error); try { handle?.abort?.(); } catch (e) {} }
      }
      function checkedStatus(status, headers) {
        if (status === 429) {
          mediaBlockedUntil = Date.now() + retryAfterMs(headers);
          throw rateLimitError("X 图片服务", mediaBlockedUntil);
        }
        if (status < 200 || status >= 300) throw new Error("图片请求失败（HTTP " + status + "）");
      }
      try {
        if (Date.now() < mediaBlockedUntil) { finish(rateLimitError("X 图片服务", mediaBlockedUntil)); return; }
        if (signal?.aborted) { abort(); return; }
        signal?.addEventListener("abort", abort, { once: true });
        if (typeof GM_xmlhttpRequest === "function") {
          handle = GM_xmlhttpRequest({
            method: "GET",
            url: url,
            responseType: "arraybuffer",
            timeout: 30000,
            headers: { Accept: "image/*,*/*;q=0.8" },
            onprogress: (event) => report(Number(event?.loaded) || 0),
            onload: (r) => {
              if (settled) return;
              try {
                checkedStatus(r?.status || 0, r?.responseHeaders);
                const data = r.response;
                if (!data || !data.byteLength) throw new Error("图片响应为空");
                report(data.byteLength);
                if (!settled) finish(null, new Blob([data]));
              } catch (error) { finish(error); }
            },
            onerror: () => finish(new Error("图片下载失败")),
            ontimeout: () => finish(new Error("图片下载超时")),
            onabort: () => finish(new Error("图片下载已取消")),
          });
          if (signal?.aborted) abort();
          return;
        }
        const timeoutSignal = typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(30000) : null;
        const fetchSignal = signal && timeoutSignal && typeof AbortSignal.any === "function" ? AbortSignal.any([signal, timeoutSignal]) : signal || timeoutSignal || undefined;
        fetch(url, { credentials: "omit", signal: fetchSignal }).then(async (res) => {
          checkedStatus(res.status, "Retry-After: " + (res.headers.get("Retry-After") || ""));
          if (!res.body?.getReader) {
            const blob = await res.blob();
            if (!blob.size) throw new Error("图片响应为空");
            report(blob.size); if (!settled) finish(null, blob); return;
          }
          const reader = res.body.getReader(); const chunks = []; let loaded = 0;
          try {
            for (;;) {
              const part = await reader.read(); if (part.done) break;
              loaded += part.value.byteLength; report(loaded);
              if (settled) { await reader.cancel(); return; }
              chunks.push(part.value);
            }
            if (!loaded) throw new Error("图片响应为空");
            if (!settled) finish(null, new Blob(chunks));
          } finally { try { reader.releaseLock(); } catch (e) {} }
        }).catch((error) => finish(error));
      } catch (e) { finish(e); }
    });
  }

  async function decodeImageBlob(blob) {
    let bitmap = null;
    let objectUrl = "";
    try {
      if (typeof createImageBitmap === "function") {
        try { bitmap = await createImageBitmap(blob); } catch (e) {}
      }
      if (!bitmap) {
        objectUrl = URL.createObjectURL(blob);
        const img = new Image();
        await new Promise((resolve, reject) => {
          img.onload = resolve;
          img.onerror = () => reject(new Error("无法解码原图"));
          img.src = objectUrl;
        });
        bitmap = img;
      }
      return {
        source: bitmap,
        width: bitmap.naturalWidth || bitmap.width || 0,
        height: bitmap.naturalHeight || bitmap.height || 0,
        release: () => {
          try { if (typeof bitmap.close === "function") bitmap.close(); } catch (e) {}
          if (objectUrl) { try { URL.revokeObjectURL(objectUrl); } catch (e) {} }
        },
      };
    } catch (e) {
      if (objectUrl) { try { URL.revokeObjectURL(objectUrl); } catch (e2) {} }
      throw e;
    }
  }

  async function composeCollage(models, mode, customCols, onProgress = () => {}) {
    if (!models || models.length < 2) throw new Error("至少需要两张图片");
    const blobs = [], sizes = [];
    let compressedBytes = 0;
    let canvas = null;
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const inFlightBytes = new Map();
    try {
      // Two bounded read-only downloads overlap network latency. Preserve
      // original order by index; a failure or 429 stops the queue and aborts
      // the other request. Still retain only compressed bytes, within the cap.
      onProgress("read", 0, models.length);
      let next = 0, done = 0, failure = null;
      const download = async () => {
        while (!failure && next < models.length) {
          const i = next++;
          try {
            const blob = await loadImageBlob(models[i].target.url, {
              signal: controller?.signal,
              onProgress: (bytes) => {
                inFlightBytes.set(i, bytes);
                if (compressedBytes + Array.from(inFlightBytes.values()).reduce((a,b) => a + b, 0) > COLLAGE_MAX_BLOB_BYTES) throw new Error("原图总大小超过 128 MiB，请减少拼图数量");
              },
            });
            if (failure) return;
            inFlightBytes.delete(i);
            compressedBytes += blob.size;
            if (compressedBytes + Array.from(inFlightBytes.values()).reduce((a,b) => a + b, 0) > COLLAGE_MAX_BLOB_BYTES) throw new Error("原图总大小超过 128 MiB，请减少拼图数量");
            blobs[i] = blob;
            onProgress("read", ++done, models.length);
          } catch (e) {
            if (!failure) { failure = new Error("第 " + (i + 1) + " 张原图：" + (e?.message || "无法读取")); controller?.abort(); }
          } finally { inFlightBytes.delete(i); }
        }
      };
      await Promise.all(Array.from({ length: controller ? Math.min(2, models.length) : 1 }, download));
      if (failure) throw failure;
      // All original dimensions are needed before allocating the final canvas.
      // Decode and release exactly one bitmap at a time, with no repeat GET.
      onProgress("inspect", 0, models.length);
      for (let i = 0; i < models.length; i++) {
        let item = null;
        try {
          item = await decodeImageBlob(blobs[i]);
          if (!item.width || !item.height) throw new Error("原图尺寸无效");
          sizes.push({ width: item.width, height: item.height });
          onProgress("inspect", i + 1, models.length);
        } catch (e) {
          throw new Error("第 " + (i + 1) + " 张原图：" + (e && e.message ? e.message : "无法读取"));
        } finally {
          if (item) { try { item.release(); } catch (e) {} }
        }
      }
      const plan = planCollageLayout(sizes, mode, customCols, COLLAGE_MAX_SIDE, COLLAGE_MAX_PIXELS);
      if (!plan) throw new Error("原图比例差异过大，无法在画布限制内完整拼接");
      canvas = document.createElement("canvas");
      canvas.width = plan.width;
      canvas.height = plan.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("浏览器无法创建画布");
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      // The second pass decodes cached bytes, never makes another network
      // request, and keeps only one decoded original alive at a time.
      onProgress("draw", 0, blobs.length);
      for (let i = 0; i < blobs.length; i++) {
        let item = null;
        try {
          item = await decodeImageBlob(blobs[i]);
          if (item.width !== sizes[i].width || item.height !== sizes[i].height) throw new Error("原图尺寸发生变化");
          drawCollageTile(ctx, item.source, plan.tiles[i]);
          onProgress("draw", i + 1, blobs.length);
        } catch (e) {
          throw new Error("第 " + (i + 1) + " 张原图：" + (e && e.message ? e.message : "无法合成"));
        } finally {
          if (item) { try { item.release(); } catch (e) {} }
          blobs[i] = null;
        }
      }
      onProgress("encode", blobs.length, blobs.length);
      // Yield before synchronous PNG encoding so the phase can be painted.
      await new Promise((resolve) => setTimeout(resolve, 0));
      const dataUrl = canvas.toDataURL("image/png");
      if (!/^data:image\/png;base64,/.test(dataUrl)) throw new Error("PNG 导出失败");
      return { dataUrl: dataUrl, width: canvas.width, height: canvas.height };
    } finally {
      controller?.abort();
      inFlightBytes.clear();
      if (canvas) { canvas.width = 0; canvas.height = 0; }
      blobs.length = 0;
    }
  }

  function firstOwnImageElement(article) {
    try {
      const ownId = (getStatusInfo(article) || {}).id || "";
      for (const img of article.querySelectorAll('img[src*="pbs.twimg.com/media/"]')) {
        if (!isInQuotedTweet(img, article) && !isInForeignStatusCard(img, article, ownId)) return img;
      }
    } catch (e) {}
    return null;
  }

  const busyCollageIds = new Set(), pendingCollageIds = new Set();
  let collageResultTimer = null;
  function collageTerminal(preview,text,failed = false) {
    preview?.status(text,failed ? 4500 : 1800);
    if (!document.body) return;
    let status = document.getElementById("eagle-collage-result");
    if (!status) {
      status = el("div", "eagle-collage-result");
      status.id = "eagle-collage-result";
      status.setAttribute("role","status"); status.setAttribute("aria-live","polite");
      document.body.appendChild(status);
    }
    // The receipt/error is communicated even if the originating post disappeared.
    // Only actual failures can surface a short independent, bottom-edge notice.
    clearTimeout(collageResultTimer);
    status.textContent = text;
    status.classList.toggle("show-error",failed && customNotice() && !preview?.current());
    if (status.classList.contains("show-error")) collageResultTimer = setTimeout(()=>status.classList.remove("show-error"),4500);
  }
  function sameCollagePost(article, referenceId) {
    return !!(article?.isConnected && referenceId && getStatusInfo(article)?.id === referenceId);
  }
  async function submitCollage(article, target, name, extra, activePreview) {
    const statusInfo = extra?.mediaSource || getStatusInfo(article);
    const key = extra?.referenceId || statusInfo?.id || article;
    if (pendingCollageIds.has(key)) return {ok:false,error:"拼图正在保存"};
    pendingCollageIds.add(key);
    const uiAllowed = () => sameCollagePost(article, key);
    const anchor = (uiAllowed() || !extra?.referenceId) ? firstOwnImageElement(article) || article?.querySelector?.(".eagle-bar-wrap") || article : null;
    const preview = activePreview || beginSavePreview(anchor, article, [target], "", extra?.referenceId ? uiAllowed : undefined);
    const done = (text, failed) => {
      pendingCollageIds.delete(key); collageTerminal(preview,text,failed);
      if (failed && uiAllowed()) {
        const btn=ownedWrap(article)?.querySelector(".eagle-bar-btn:not(.eagle-gear)");
        if (btn) { btn.classList.add("eagle-fail"); setButtonTip(btn,text); setTimeout(()=>{if(uiAllowed())syncButton(btn,article);},5000); }
      }
    };
    try {
      await ensureCurrentLibrary();
      const expectedEpoch = extra?.libraryEpoch ?? library.epoch;
      if (expectedEpoch !== library.epoch) { const error="Eagle 库已切换，未提交拼图"; done(error,true); return { ok:false,error }; }
      const excludedKeys = await snapshotReceiptKeys();
      name = collageFileName(name);
      const entry = { url: target.url, type: "image", name: name, item: null, error: null, collage: true };
      // A snapshot job never reads the mutable article for source/author/note.
      const sent = await submitOne(target.url,name,{...extra,collage:true,libraryEpoch:expectedEpoch},extra?.referenceId ? null : article);
      if (!sent.started) {
        const error=sent.error||"提交失败"; done("保存拼图失败："+String(error).slice(0,40),true);
        return {ok:false,error};
      }
      if ((extra?.likeOnSave ?? getCfg("likeOnSave")) && uiAllowed()) {
        try { likeCurrentPost(article); } catch (e) {}
      }
      const finish = items => {
        done("拼图已保存到 Eagle",false);
        if ((extra?.autoOpen ?? getCfg("autoOpen")) && items[0]?.item?.id) setTimeout(()=>openEagleItem(items[0].item.id),300);
      };
      const timedOut = () => done("拼图状态未确认，请到 Eagle 查看",true);
      const track = () => trackPendingSaveEntries([entry],statusInfo,excludedKeys,finish,timedOut);
      confirmAll([entry],statusInfo,excludedKeys).then(()=>{
        if (entry.item) finish([entry]);
        else if (entry.error) timedOut();
        else track();
      }).catch(track);
      return {ok:true};
    } catch(error) {
      const reason=String(error?.message||"未知原因").slice(0,42);
      done("保存拼图失败："+reason,true);
      return {ok:false,error:reason};
    }
  }

  function ensureCollageFab() {
    if (collageFab && collageFab.isConnected) return collageFab;
    collageFab = el("button", "eagle-media-action eagle-collage-fab", COLLAGE_SVG + "<span>" + actionText("拼图", "Collage") + "</span>");
    collageFab.id = "eagle-collage-fab";
    collageFab.type = "button";
    collageFab.setAttribute("aria-label", actionText("拼接本帖图片（Alt+Shift+G）", "Stitch post images (Alt+Shift+G)"));
    collageFab.addEventListener("pointerenter", (ev) => {
      collagePointer = {x:ev.clientX,y:ev.clientY};
    });
    collageFab.addEventListener("pointerleave", (ev) => {
      if (!collageFabContainer?.contains(ev.relatedTarget)) hideCollageFab();
    });
    collageFab.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const article = collageFabArticle;
      hideCollageFab();
      if (article) openCollagePreview(article);
    });
    document.body.appendChild(collageFab);
    return collageFab;
  }

  function positionCollageFab() {
    if (!collageFab || !collageFab.classList.contains("show") || !collageFabArticle) return;
    const article = collageFabArticle;
    const container = collageFabContainer;
    if (collagePointer) {
      const hit = document.elementFromPoint(collagePointer.x,collagePointer.y);
      if (hit && !collageFab.contains(hit) && !collageRegionContains(article,hit,collagePointer,container)) { hideCollageFab(); return; }
    }
    if (!article.isConnected || !container || !container.isConnected) { hideCollageFab(); return; }
    const raw = container.getBoundingClientRect(), mr = mediaUnionRect(container);
    const bar = findActionBar(article), br = bar?.getBoundingClientRect();
    const left = Math.max(0, raw.left, mr.left), right = Math.min(innerWidth, raw.right,mr.right);
    const top = Math.max(0, raw.top,mr.top), bottom = Math.min(innerHeight,raw.bottom,mr.bottom,br && br.top > top ? br.top : Infinity);
    const h = collageFab.offsetHeight || 32;
    const w = collageFab.offsetWidth || 32;
    if (right - left < w + 12 || bottom - top < h + 8) { hideCollageFab(); return; }
    const clip = { left: left, top: top, right: right, bottom: bottom };
    const edit = findEditPictureButton(article, article, clip, true);
    matchEditChrome(collageFab, edit);
    if (!placeFloatingActionBesideEdit(collageFab, clip, edit, 8)) { hideCollageFab(); return; }
    if (typeof ResizeObserver === "function") {
      if (!collageEditObserver) collageEditObserver = new ResizeObserver(scheduleCollagePosition);
      if (collageObservedEdit !== edit) {
        if (collageObservedEdit) { try { collageEditObserver.unobserve(collageObservedEdit); } catch (e) {} }
        collageObservedEdit = edit;
        if (edit) { try { collageEditObserver.observe(edit); } catch (e) {} }
      }
    }
  }

  function scheduleCollagePosition() {
    if (collagePositionFrame) return;
    collagePositionFrame = requestAnimationFrame(() => {
      collagePositionFrame = 0;
      positionCollageFab();
    });
  }

  function showCollageFabFor(article) {
    if (!article || !article.isConnected) return false;
    collageHoverArticle = article;
    const models = collageModelsForArticle(article);
    if (models.length < 2) { hideCollageFab(); return false; }
    const container = collageMediaContainer(article, models);
    if (!container) { hideCollageFab(); return false; }
    clearTimeout(collageShowTimer);
    collageFabArticle = article;
    collageFabContainer = container;
    const fab = ensureCollageFab();
    fab.querySelector("span").textContent = actionText("拼图", "Collage");
    fab.setAttribute("aria-label", actionText("拼接本帖图片（Alt+Shift+G）", "Stitch post images (Alt+Shift+G)"));
    fab.classList.add("show");
    positionCollageFab();
    return true;
  }

  function scheduleShowCollage(article) {
    clearTimeout(collageShowTimer);
    collageHoverArticle = article;
    collageShowTimer = setTimeout(() => showCollageFabFor(article), 90);
  }

  function hideCollageFab() {
    clearTimeout(collageShowTimer);
    if (collageFab) collageFab.classList.remove("show");
    collageFabArticle = null;
    collageFabContainer = null;
    collageHoverArticle = null;
    collagePointer = null;
    if (collageEditObserver && collageObservedEdit) {
      try { collageEditObserver.unobserve(collageObservedEdit); } catch (e) {}
    }
    collageObservedEdit = null;
  }

  let collagePointer = null;
  function collageRegionContains(article, target, point, container) {
    if (!target || !article.contains(target) || !container?.contains(target) ||
        target.closest('.eagle-bar-wrap,[role="tooltip"],[data-engagement-action]')) return false;
    const bar = findActionBar(article);
    if (bar && bar.contains(target)) return false;
    if (isInQuotedTweet(target, article) || isInsideQuoteScope(target, article)) return false;
    if (!point) return true;
    const r = container.getBoundingClientRect(), media = mediaUnionRect(container);
    return point.x >= Math.max(r.left,media.left) && point.x <= Math.min(r.right,media.right) &&
           point.y >= Math.max(r.top,media.top) && point.y <= Math.min(r.bottom,media.bottom);
  }

  function bindCollageTrigger(article) {
    if (!article || collageBoundArticles.has(article)) return;
    collageBoundArticles.add(article);
    const enter = (ev, focused) => {
      const target = ev.target?.nodeType === 1 ? ev.target : ev.target?.parentElement;
      const point = focused ? null : {x:ev.clientX,y:ev.clientY};
      const container = collageFabArticle === article ? collageFabContainer :
        collageMediaContainer(article,collageModelsForArticle(article));
      if (!collageRegionContains(article,target,point,container)) {
        if (collageHoverArticle === article || collageFabArticle === article) hideCollageFab();
        return;
      }
      collagePointer = point;
      if (collageFabArticle !== article && collageHoverArticle !== article) scheduleShowCollage(article);
    };
    article.addEventListener("pointerover", ev => enter(ev,false));
    article.addEventListener("pointermove",ev=>{if(collageHoverArticle===article && collagePointer) collagePointer={x:ev.clientX,y:ev.clientY};});
    article.addEventListener("pointerleave", (ev) => {
      if (!collageFab?.contains(ev.relatedTarget)) hideCollageFab();
    });
    article.addEventListener("focusin", ev => enter(ev,true));
    article.addEventListener("focusout", (ev) => {
      if (!collageFab?.contains(ev.relatedTarget) && !collageFabContainer?.contains(ev.relatedTarget)) hideCollageFab();
    });
  }

  function mainArticleFromNode(node) {
    const start = node && (node.nodeType === 1 ? node : node.parentElement);
    if (!start || !start.closest) return null;
    const root = postRoot(start);
    if (!root) return null;
    return root.tagName === "ARTICLE" ? root : (root.querySelector("article") || root);
  }

  function currentCollageTarget() {
    if (collageHoverArticle && collageHoverArticle.isConnected) {
      const models = collageModelsForArticle(collageHoverArticle);
      const container = models.length >= 2 ? collageMediaContainer(collageHoverArticle, models) : null;
      const r = container && container.getBoundingClientRect();
      if (r && r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight) return collageHoverArticle;
    }
    const active = document.activeElement;
    const focused = active && active.closest ? active.closest('article,[role="article"]') : null;
    return focused ? mainArticleFromNode(focused) : null;
  }

  function handleCollageShortcut(ev) {
    if (ev.defaultPrevented || !ev.altKey || !ev.shiftKey || ev.ctrlKey || ev.metaKey) return;
    if (String(ev.key).toLowerCase() !== "g" && ev.code !== "KeyG") return;
    if (document.querySelector(".eagle-panel-mask")) return;
    const target = ev.target;
    if (target && target.closest && target.closest('input,textarea,select,[contenteditable="true"],[contenteditable=""]')) return;
    const article = currentCollageTarget();
    if (!article || collageModelsForArticle(article).length < 2) return;
    ev.preventDefault();
    ev.stopPropagation();
    hideCollageFab();
    openCollagePreview(article);
  }

  function openCollagePreview(article) {
    const models = collageModelsForArticle(article);
    const originalStatus = getStatusInfo(article);
    if (models.length < 2 || !originalStatus?.id || busyCollageIds.has(originalStatus.id) || pendingCollageIds.has(originalStatus.id)) return false;
    const reference = {...originalStatus};
    const origins = models.map(model => ({...(model.target.sourceStatus || reference)}));
    const singleSource = origins.every(origin => origin.id && origin.id === origins[0].id) ? origins[0] : reference;
    const sourceUrls = uniq(origins.map(origin=>origin.url).filter(Boolean));
    const derived = sourceUrls.length > 1 ? sourceUrls : [];
    const collageName = collageFileName(buildName(article,models[0].target.url,singleSource));
    const annotation = [annotationTextOf(article,"",singleSource),derivedSourcesNote(derived)].filter(Boolean).join("\n\n");
    const authorProfile = {...authorProfileFor(article,singleSource)};
    const publishedAt=publishedDateFor(article,singleSource).value;
    hideCollageFab();
    closeEaglePanels();
    let mode = "row";
    let reversed = false;
    let busy = false;
    let customCols = Math.max(1, Math.min(models.length, Math.ceil(Math.sqrt(models.length))));
    const mask = el("div", "eagle-panel-mask eagle-collage-mask");
    mask.id = "eagle-collage-mask";
    const panel = el("div", "eagle-panel eagle-collage-panel");
    applyPanelTheme(panel);
    const head = el("div", "eagle-panel-head");
    head.innerHTML = HEAD_ICON + '<span id="eagle-collage-title" style="flex:1">拼接图片预览（' + models.length + " 张）</span>";
    const closeBtn = el("button", "eagle-collage-close", "×");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "关闭拼接预览");
    head.appendChild(closeBtn);
    panel.appendChild(head);

    const body = el("div", "eagle-collage-body");
    const stage = el("div", "eagle-collage-stage");
    const canvas = document.createElement("canvas");
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", "拼接后的图片预览");
    stage.appendChild(canvas);
    const previewNotice = el("div", "eagle-collage-placeholder", "正在等待帖子小图加载…");
    previewNotice.setAttribute("role", "status");
    stage.appendChild(previewNotice);
    body.appendChild(stage);

    const tools = el("div", "eagle-collage-tools");
    const modeGroup = el("div", "eagle-collage-modes");
    modeGroup.setAttribute("role", "group");
    modeGroup.setAttribute("aria-label", "拼接布局");
    const modeButtons = [];
    for (const option of collageModes(models.length)) {
      const btn = el("button", "eagle-collage-mode", option.label);
      btn.type = "button";
      btn.dataset.layout = option.mode;
      btn.addEventListener("click", () => {
        if (busy) return;
        mode = option.mode;
        updateControls();
      });
      modeGroup.appendChild(btn);
      modeButtons.push(btn);
    }
    tools.appendChild(modeGroup);
    const reverseBtn = el("button", "eagle-collage-reverse", "反转顺序");
    reverseBtn.type = "button";
    reverseBtn.addEventListener("click", () => {
      if (busy) return;
      reversed = !reversed;
      updateControls();
    });
    tools.appendChild(reverseBtn);
    const perRow = el("label", "eagle-collage-perrow");
    perRow.appendChild(document.createTextNode("每行"));
    const perRowInput = document.createElement("input");
    perRowInput.type = "number";
    perRowInput.min = "1";
    perRowInput.max = String(models.length);
    perRowInput.step = "1";
    perRowInput.value = String(customCols);
    perRowInput.setAttribute("aria-label", "每行图片数");
    perRowInput.addEventListener("input", () => {
      if (busy || perRowInput.value === "") return;
      const value = Math.max(1, Math.min(models.length, Math.round(Number(perRowInput.value) || models.length)));
      customCols = value;
      perRowInput.value = String(value);
      mode = "custom";
      updateControls();
    });
    perRow.appendChild(perRowInput);
    tools.appendChild(perRow);
    body.appendChild(tools);
    const hint = el("div", "eagle-collage-hint", "预览只使用帖子已加载的小图；点保存时才获取原图并合成一张 PNG。");
    body.appendChild(hint);
    panel.appendChild(body);

    const foot = el("div", "eagle-panel-foot");
    const status = el("div", "hint", "选择布局后保存；Esc 取消");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    status.setAttribute("aria-atomic", "true");
    foot.appendChild(status);
    const right = el("div", null, "");
    right.style.display = "flex";
    right.style.gap = "10px";
    const cancel = el("button", "eagle-btn ghost", "取消");
    cancel.type = "button";
    const saveBtn = el("button", "eagle-btn primary", "保存拼图到 Eagle");
    saveBtn.type = "button";
    right.appendChild(cancel);
    right.appendChild(saveBtn);
    foot.appendChild(right);
    panel.appendChild(foot);

    mask.appendChild(panel);
    document.body.appendChild(mask);
    mask.setAttribute("aria-labelledby", "eagle-collage-title");
    initDialog(mask, panel, saveBtn);

    function orderedModels() {
      return reversed ? models.slice().reverse() : models.slice();
    }

    function redraw() {
      const ordered = orderedModels();
      const sizes = collagePreviewSizes(ordered);
      const plan = drawCollagePreview(canvas, ordered, mode, customCols, sizes);
      canvas.style.display = plan ? "" : "none";
      previewNotice.hidden = !!plan;
      if (!plan) {
        const missing = sizes.some(({ width, height }) => !width || !height);
        previewNotice.textContent = missing ? "帖子小图尚未全部可用" : "当前画布限制下无法完整显示预览";
        hint.textContent = "可以直接保存；届时将读取全部原图后计算实际拼接尺寸。";
        return;
      }
      const dims = planCollageLayout(sizes, mode, customCols, COLLAGE_MAX_SIDE, COLLAGE_MAX_PIXELS);
      hint.textContent = "小图几何参考 " + dims.width + " × " + dims.height + " px；保存时读取全部原图，实际尺寸可能不同。";
    }

    function updateControls() {
      for (const btn of modeButtons) btn.setAttribute("aria-pressed", btn.dataset.layout === mode ? "true" : "false");
      reverseBtn.setAttribute("aria-pressed", reversed ? "true" : "false");
      const grid = collageGrid(models.length, mode, customCols);
      if (mode !== "custom") perRowInput.value = String(grid.cols);
      redraw();
    }

    const previewImages = models.map((model) => model.el).filter(Boolean);
    for (const img of previewImages) {
      img.addEventListener("load", redraw);
      img.addEventListener("error", redraw);
    }

    function close() {
      for (const img of previewImages) {
        img.removeEventListener("load", redraw);
        img.removeEventListener("error", redraw);
      }
      mask.remove();
      document.removeEventListener("keydown", onKey, true);
      try { if (mask._prevFocus && mask._prevFocus.isConnected) mask._prevFocus.focus({ preventScroll: true }); } catch (e) {}
    }
    mask._eagleClose = close;
    const onKey = dialogKeyHandler(mask, close);
    document.addEventListener("keydown", onKey, true);
    mask.addEventListener("click", (ev) => { if (ev.target === mask) close(); });
    cancel.addEventListener("click", close);
    closeBtn.addEventListener("click", close);

    saveBtn.addEventListener("click", async () => {
      const key = reference.id;
      if (busy || busyCollageIds.has(key) || pendingCollageIds.has(key)) return;
      busy = true; saveBtn.disabled = true; busyCollageIds.add(key);
      const ordered = orderedModels().map(model=>({target:{...model.target,sourceStatus:model.target.sourceStatus ? {...model.target.sourceStatus} : null}}));
      const layout=mode, cols=customCols, clickEpoch=library.epoch;
      const categorise=getCfg("askCategory");
      const extraSnapshot={referenceId:key,mediaSource:singleSource,derivedSources:derived,authorProfile,annotation,publishedAt,authorGroupEnabled:!!getCfg("authorGroupEnabled"),authorQuarterEnabled:!!getCfg("authorQuarterEnabled"),
        authorTagEnabled:!!getCfg("authorTag"),authorFolderEnabled:!!getCfg("authorFolderEnabled"),authorRootId:String(getCfg("authorRootId")||""),
        notification:officialNotice(),likeOnSave:!!getCfg("likeOnSave"),autoOpen:!!getCfg("autoOpen")};
      const live=()=>sameCollagePost(article,key);
      const anchor=live() ? firstOwnImageElement(article)||article : null;
      close();
      const preview=beginSavePreview(anchor,live()?article:null,ordered.map(model=>model.target),"",live);
      const fail=text=>{
        collageTerminal(preview,text,true);
        if (!live()) return;
        const btn=ownedWrap(article)?.querySelector(".eagle-bar-btn:not(.eagle-gear)");
        if (btn) { btn.classList.add("eagle-fail"); setButtonTip(btn,text); setTimeout(()=>{if(live())syncButton(btn,article);},5000); }
      };
      try {
        await ensureCurrentLibrary();
        if (library.epoch!==clickEpoch) throw new Error("Eagle 库已切换，未提交拼图");
        const result=await composeCollage(ordered,layout,cols);
        await ensureCurrentLibrary();
        if (library.epoch!==clickEpoch) throw new Error("Eagle 库已切换，未提交拼图");
        const target={type:"image",url:result.dataUrl,sourceStatus:singleSource,derivedSources:derived};
        const extra={...extraSnapshot,libraryEpoch:clickEpoch};
        if (categorise) {
          if (preview.current()) hideSavePreview(0);
          openCategoryPanel([target],null,async choice=>{
            // The category panel itself is built entirely from captured source
            // information; saving does not depend on the original post staying mounted.
            await submitCollage(article,target,collageFileName(choice.name||collageName),{...extra,...choice},null);
          },collageName,extraSnapshot);
          return;
        }
        await submitCollage(article,target,collageName,extra,preview);
      } catch(error) {
        fail("拼图失败："+String(error?.message||"未知原因").slice(0,42));
        log("拼图后台处理失败",error?.message);
      } finally { busyCollageIds.delete(key); }

    });

    updateControls();
    return true;
  }

  function openEagleItem(id) {
    if (!id) return;
    const href = "eagle://item/" + id;
    try {
      const a = document.createElement("a");
      a.href = href;
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      setTimeout(() => a.remove(), 0);
    } catch (e) {
      try { window.open(href, "_self"); } catch (e2) { log("打开 Eagle 失败", e2.message); }
    }
  }

  /* =========================== 10. Visible-post snapshot: privacy, rendering & transaction =========================== */
  // No browser capture permission, page screenshot, hidden-media load or
  // arbitrary cross-origin resource in this feature. Only the selected post.
  const SNAPSHOT_MEDIA_LIMIT=8, SNAPSHOT_BYTES_LIMIT=2*1024*1024;
  const snapshotJobs=new Set(), snapshotPending=new Set();
  let snapshotSelection=null;

  // Determine an observable rectangular clip, fail closed for effects whose
  // visibility we cannot prove. In particular, a single visible parent does
  // NOT make opaque-zero descendants or accessibility-only text visible.
  function snapshotClipBounds(node,article,viewport=true) {
    if(!node?.isConnected||!article?.contains(node))return null;
    const card=article.getBoundingClientRect();
    let left=card.left,right=card.right,top=card.top,bottom=card.bottom;
    const intersect=(l,t,r,b)=>{left=Math.max(left,l);top=Math.max(top,t);right=Math.min(right,r);bottom=Math.min(bottom,b);};
    const valid=()=>right-left>=1&&bottom-top>=1;
    let effectiveOpacity=1;
    if(viewport)intersect(0,0,innerWidth,innerHeight);
    if(!valid())return null;
    const measure=(token,size)=>{
      if(token==="0")return 0;
      if(/^-?(?:\d+(?:\.\d+)?|\.\d+)px$/.test(token))return parseFloat(token);
      if(/^-?(?:\d+(?:\.\d+)?|\.\d+)%$/.test(token))return parseFloat(token)*size/100;
      return NaN;
    };
    for(let p=node;p;p=p.parentElement){
      const c=getComputedStyle(p);
      effectiveOpacity*=Number(c.opacity);
      if(effectiveOpacity<.02)return null;
      if(p.hidden||c.display==="none"||c.visibility!=="visible"||c.contentVisibility==="hidden"||c.contentVisibility==="auto"&&typeof p.checkVisibility==="function"&&!p.checkVisibility({contentVisibilityAuto:true})||Number(c.opacity)<=0||
        /opacity\(\s*0(?:\.0+)?%?\s*\)/i.test(c.filter||"")||
        c.maskImage&&c.maskImage!=="none"||c.webkitMaskImage&&c.webkitMaskImage!=="none")return null;
      const r=p.getBoundingClientRect();
      if(/hidden|clip|auto|scroll/.test(c.overflowX))intersect(r.left,-Infinity,r.right,Infinity);
      if(/hidden|clip|auto|scroll/.test(c.overflowY))intersect(-Infinity,r.top,Infinity,r.bottom);
      // Legacy rect() and inset() cover common sr-only rules. A circle,
      // polygon, SVG clip or unknown mask is not safely reconstructable.
      if(c.clip&&c.clip!=="auto"){
        const m=c.clip.match(/^rect\(([^)]+)\)$/);
        if(!m)return null;
        const v=m[1].split(/[,\s]+/).filter(Boolean);
        if(v.length!==4)return null;
        const n=v.map((x,i)=>x==="auto"?(i===1?r.width:i===2?r.height:0):measure(x,i%2?r.width:r.height));
        if(!n.every(Number.isFinite))return null;
        intersect(r.left+n[3],r.top+n[0],r.left+n[1],r.top+n[2]);
      }
      if(c.clipPath&&c.clipPath!=="none"){
        const m=c.clipPath.match(/^inset\(([^)]+)\)$/);
        if(!m||/round/i.test(m[1]))return null;
        let v=m[1].trim().split(/\s+/);
        if(v.length<1||v.length>4)return null;
        v=v.length===1?[v[0],v[0],v[0],v[0]]:v.length===2?[v[0],v[1],v[0],v[1]]:v.length===3?[v[0],v[1],v[2],v[1]]:v;
        const n=v.map((x,i)=>measure(x,i%2?r.width:r.height));
        if(!n.every(Number.isFinite))return null;
        intersect(r.left+n[3],r.top+n[0],r.right-n[1],r.bottom-n[2]);
      }
      if(!valid())return null;
      if(p===article)break;
    }
    return {left,right,top,bottom};
  }
  function snapshotRenderedRect(node,article,viewport=true) {
    const clip=snapshotClipBounds(node,article,viewport);
    if(!clip)return null;
    const raw=node.getBoundingClientRect(),left=Math.max(raw.left,clip.left),right=Math.min(raw.right,clip.right),
      top=Math.max(raw.top,clip.top),bottom=Math.min(raw.bottom,clip.bottom);
    return right-left>=1&&bottom-top>=1?{left,right,top,bottom,width:right-left,height:bottom-top,raw}:null;
  }

  function snapshotPublicThumbnail(raw) {
    try {
      const u=new URL(raw);
      if (u.protocol!=="https:" || u.hostname!=="pbs.twimg.com" || u.username || u.password ||
          !/^\/(?:media|ext_tw_video_thumb|tweet_video_thumb|amplify_video_thumb|profile_images)\//.test(u.pathname) ||
          u.searchParams.get("name")==="orig" || Array.from(u.searchParams.keys()).some(k=>k!=="name"&&k!=="format") ||
          !/\.(?:png|jpe?g|gif|webp|avif)$/i.test(u.pathname) && !/^(?:png|jpe?g|gif|webp|avif)$/i.test(u.searchParams.get("format")||"")) return "";
      return u.href;
    } catch(e) { return ""; }
  }
  function snapshotCrop(node,rect,width,height) {
    const c=getComputedStyle(node),r=rect.raw,fit=c.objectFit||"fill";
    let sx=r.width/width,sy=r.height/height;
    if (fit==="cover"||fit==="contain"||fit==="scale-down"||fit==="none") {
      const scale=fit==="cover"?Math.max(sx,sy):fit==="none"?1:fit==="scale-down"?Math.min(1,sx,sy):Math.min(sx,sy);
      sx=sy=scale;
    }
    const pos=(c.objectPosition||"50% 50%").split(/\s+/);
    const offset=(v,space)=>/%$/.test(v)?space*(parseFloat(v)||0)/100: /px$/.test(v)?parseFloat(v)||0:space/2;
    const x=r.left+offset(pos[0]||"50%",r.width-width*sx),y=r.top+offset(pos[1]||"50%",r.height-height*sy);
    const l=Math.max(0,(rect.left-x)/sx),t=Math.max(0,(rect.top-y)/sy);
    const rr=Math.min(width,(rect.right-x)/sx),bb=Math.min(height,(rect.bottom-y)/sy);
    return rr>l && bb>t ? {x:l/width,y:t/height,w:(rr-l)/width,h:(bb-t)/height} : null;
  }
  function snapshotClipData(node,crop,w,h) {
    let canvas=null;
    try {
      canvas=document.createElement("canvas");
      const scale=Math.min(1,640/Math.max(w*crop.w,h*crop.h));
      canvas.width=Math.max(1,Math.round(w*crop.w*scale));canvas.height=Math.max(1,Math.round(h*crop.h*scale));
      const ctx=canvas.getContext("2d");if(!ctx)return "";
      ctx.drawImage(node,crop.x*w,crop.y*h,crop.w*w,crop.h*h,0,0,canvas.width,canvas.height);
      return canvas.toDataURL("image/png");
    } catch(e) { return ""; } finally { if(canvas)canvas.width=canvas.height=0; }
  }
  function snapshotMediaModel(node,article) {
    const rect=snapshotRenderedRect(node,article,true);
    if(!rect ||rect.width<16||rect.height<16)return null;
    const image=node.tagName==="IMG",w=image?node.naturalWidth:node.videoWidth,h=image?node.naturalHeight:node.videoHeight;
    if (!(w>0&&h>0) || (image?!node.complete:node.readyState<2)) return null;
    const crop=snapshotCrop(node,rect,w,h);
    if(!crop)return null;
    const data=snapshotClipData(node,crop,w,h);
    const url=image&&!data?snapshotPublicThumbnail(node.currentSrc||node.getAttribute("src")):"";
    return {left:rect.left,top:rect.top,width:rect.width,height:rect.height,crop,data,url,kind:image?"image":"video"};
  }
  async function snapshotReadThumbnail(model) {
    // A tainted canvas may not be serialized. For an already decoded, visible
    // public image we may read exactly its thumbnail URL anonymously, within
    // a small bound. No opt-out from browser security, no orig or guessed URL.
    if(model.data){
      try { const img=new Image();img.src=model.data;await img.decode();return {el:img,w:img.naturalWidth,h:img.naturalHeight,crop:{x:0,y:0,w:1,h:1},release:()=>{img.src="";}}; } catch(e){return null;}
    }
    if(!model.url || typeof GM_xmlhttpRequest!=="function")return null;
    let decoded=null;
    try {
      const bytes=await new Promise((resolve,reject)=>{
        let handle=null,done=false;
        const end=(error,value)=>{if(done)return;done=true;error?reject(error):resolve(value);};
        handle=GM_xmlhttpRequest({method:"GET",url:model.url,anonymous:true,responseType:"arraybuffer",timeout:8000,
          onprogress:r=>{if(r.loaded>SNAPSHOT_BYTES_LIMIT||r.lengthComputable&&r.total>SNAPSHOT_BYTES_LIMIT){end(new Error("preview too large"));handle?.abort?.();}},
          onload:r=>{
            if(r.status!==200 || !r.response?.byteLength || r.response.byteLength>SNAPSHOT_BYTES_LIMIT || (r.finalUrl && r.finalUrl!==model.url)) return end(new Error("preview unavailable"));
            if (String(r.responseHeaders||"").toLowerCase().includes("image/svg")) return end(new Error("svg"));
            end(null,r.response);
          },onerror:()=>end(new Error("preview unavailable")),ontimeout:()=>end(new Error("preview timeout")),onabort:()=>end(new Error("preview cancelled"))
        });
      });
      decoded=await decodeImageBlob(new Blob([bytes]));
      return {el:decoded.source,w:decoded.width,h:decoded.height,crop:model.crop,release:()=>decoded.release()};
    }catch(e){decoded?.release?.();return null;}
  }

  function snapshotVisibleText(node,article) {
    if(!node||!snapshotClipBounds(node,article,false))return "";
    const walker=document.createTreeWalker(node,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT),range=document.createRange();
    const segmenter=typeof Intl.Segmenter==="function"?new Intl.Segmenter(undefined,{granularity:"grapheme"}):null;
    let out="",lastTop=null,lastLineHeight=0,breaks=0,scanned=0;
    const paintVisible=c=>{
      const clear=value=>value==="transparent"||/^rgba\([^)]*,\s*0(?:\.0+)?\s*\)$/.test(value||"")||/\/\s*0(?:\.0+)?%?\s*\)$/.test(value||"");
      return parseFloat(c.fontSize)>0&&!clear(c.color)&&!clear(c.webkitTextFillColor);
    };
    for(let n=walker.nextNode();n;n=walker.nextNode()){
      if(n.nodeType===1){
        if(n.tagName==="BR"&&snapshotClipBounds(n,article,false))breaks++;
        continue;
      }
      const parent=n.parentElement;
      if(!parent)continue;
      const clip=snapshotClipBounds(parent,article,false),c=getComputedStyle(parent);
      if(!clip||!paintVisible(c))continue;
      const value=n.nodeValue||"";
      let offset=0;const segments=segmenter?segmenter.segment(value):Array.from(value,segment=>{const index=offset;offset+=segment.length;return {segment,index};});
      for(const {segment,index} of segments){
        if(++scanned>16000)throw new Error("可见内容过长，未截断保存");
        range.setStart(n,index);range.setEnd(n,index+segment.length);
        const visible=Array.from(range.getClientRects()).find(b=>{
          if(!(b.width>0&&b.height>=4))return false;
          const w=Math.max(0,Math.min(b.right,clip.right)-Math.max(b.left,clip.left)),h=Math.max(0,Math.min(b.bottom,clip.bottom)-Math.max(b.top,clip.top));
          // A tiny clipped sliver (e.g. sr-only width:1px) is not readable.
          const paintedLine=Math.min(b.height,parseFloat(c.lineHeight)||b.height);
          return w>=b.width*.8&&h>=paintedLine*.8&&h>=4&&(b.top+b.bottom)/2>=clip.top&&(b.top+b.bottom)/2<=clip.bottom;
        });
        if(!visible)continue;
        const lineHeight=parseFloat(c.lineHeight)||visible.height;
        const newLine=lastTop!==null&&visible.top-lastTop>Math.max(8,lastLineHeight*.55);
        if(newLine||breaks){
          if(out&&!out.endsWith("\n"))out+="\n";
          if(breaks>1&&out)out+="\n".repeat(Math.min(8,breaks-1));
        }
        out+=segment;lastTop=visible.top;lastLineHeight=lineHeight;breaks=0;
      }
    }
    return out.replace(/\r\n?/g,"\n").trim();
  }

  function snapshotSafeMetricLabel(label,kind){
    // Visible numeric text is read separately. Accessible state is included
    // only for recognized action-label grammar, not arbitrary hidden strings.
    const words={
      reply:"repl(?:y|ies)|回复|回覆",
      repost:"reposts?|retweets?|reposted|转发|轉發|已转发|已轉發",
      like:"likes?|liked|unlike|喜欢|喜歡|已喜欢|已喜歡|点赞|已点赞",
      bookmark:"bookmarks?|bookmarked|remove bookmark|书签|書籤|已收藏",
      views:"views?|view post analytics|view analytics|浏览量?|查看次数|瀏覽量?"
    }[kind];
    const number="[0-9][0-9,.\\s]*(?:[KMBkmb万亿萬億])?\\s*(?:条|次|个|條|個)?\\s*";
    const phrase="(?:"+number+")?(?:"+words+")";
    const re=new RegExp("^(?:"+phrase+")(?:[.,，。]\\s*(?:"+phrase+"))?$","i");
    return words&&re.test(label)?label:"";
  }

  function captureVisiblePost(article) {
    const status=getStatusInfo(article);
    if(!article?.isConnected || !status?.id || !snapshotRenderedRect(article,article,true))return null;
    refreshQuoteScopes(article);
    const owned=node=>!isInQuotedTweet(node,article)&&!isInsideQuoteScope(node,article)&&!isInForeignStatusCard(node,article,status.id);
    const displayed=node=>{const r=snapshotRenderedRect(node,article,false);return !!(r&&r.width>=2&&r.height>=5);};
    const nameBox=ownQuery(article,'[data-testid="User-Name"],[id$="-author"]');
    const linkedHandle=node=>{
      try { const u=new URL(node.getAttribute("href")||"",location.href);return /^(?:www\.)?(?:x|twitter)\.com$/i.test(u.hostname)?validHandle(u.pathname.match(/^\/([A-Za-z0-9_]+)$/)?.[1]):validHandle((node.getAttribute("href")||"").match(/^\/([A-Za-z0-9_]+)$/)?.[1]); } catch(e){return "";}
    };
    const visibleLinks=nameBox?Array.from(nameBox.querySelectorAll("a")).filter(n=>owned(n)&&displayed(n)).map(n=>({handle:linkedHandle(n),text:snapshotVisibleText(n,article)})).filter(x=>x.handle&&x.text):[];
    const handle=validHandle(status.handle)||visibleLinks.find(x=>x.text.toLowerCase()==="@"+x.handle.toLowerCase())?.handle||"";
    const authorLinks=visibleLinks.filter(x=>x.handle.toLowerCase()===handle.toLowerCase()).map(x=>x.text);
    const visibleBox=nameBox&&displayed(nameBox)?snapshotVisibleText(nameBox,article):"";
    const visibleName=authorLinks.find(name=>name&&!name.startsWith("@"))||(visibleBox.split("\n")[0].split("@"+handle)[0].trim())||"";
    const displayName=visibleName||"作者名未显示";
    const profile={handle,display:visibleName||handle,displayKnown:!!visibleName};
    const texts=Array.from(article.querySelectorAll('[data-testid="tweetText"],[id$="-text"]')).filter(n=>owned(n)&&displayed(n));
    const topTexts=texts.filter(n=>!texts.some(p=>p!==n&&p.contains(n)));
    const body=topTexts.map(n=>snapshotVisibleText(n,article)).filter(Boolean).join("\n\n");
    const published=publishedDateFor(article,status),timeNode=ownQuery(article,"time[datetime]");
    if(published.display)published.display=timeNode?snapshotVisibleText(timeNode,article):"";
    const metrics=[];
    const bar=findActionBar(article),seen=new Set();
    for(const b of bar?.querySelectorAll('button,a,[role="button"]')||[]){
      if(!owned(b)||b.closest(".eagle-bar-wrap")||!displayed(b))continue;
      const label=String(b.getAttribute("aria-label")||"").trim();
      const key=String(b.getAttribute("data-engagement-action")||b.getAttribute("data-testid")||"").toLowerCase();
      const kind=/reply|回复|回覆/i.test(key+" "+label)?"reply":/repost|retweet|转发|轉發/i.test(key+" "+label)?"repost":/like|喜欢|喜歡|点赞/i.test(key+" "+label)?"like":/bookmark|书签|書籤/i.test(key+" "+label)?"bookmark":/analytics|views|view count|查看次数|浏览量/i.test(key+" "+label)?"views":"";
      if(!kind||seen.has(kind))continue;
      const visible=snapshotVisibleText(b,article),safeLabel=snapshotSafeMetricLabel(label,kind);
      if(!safeLabel&&!visible)continue;
      seen.add(kind);metrics.push({kind,label:safeLabel,visible,pressed:b.hasAttribute("aria-pressed")?b.getAttribute("aria-pressed"):""});
    }
    const gated=Array.from(article.querySelectorAll('[data-testid="mediaWarning"],[data-testid="contentWarning"],[data-testid="sensitiveMediaWarning"],[aria-label*="sensitive content" i]')).some(n=>owned(n)&&displayed(n));
    const media=[];let omitted=0;
    if(!gated){
      for(const node of article.querySelectorAll("img,video")){
        if(!owned(node)||nameBox?.contains(node)||!snapshotRenderedRect(node,article,true))continue;
        if(node.tagName==="IMG"&&!/pbs\.twimg\.com\/(?:media|ext_tw_video_thumb|tweet_video_thumb|amplify_video_thumb)\//i.test(node.currentSrc||node.getAttribute("src")||""))continue;
        const item=snapshotMediaModel(node,article);
        if(!item||media.length>=SNAPSHOT_MEDIA_LIMIT){omitted++;continue;}
        media.push(item);
      }
    }
    const quoteOmitted=refreshQuoteScopes(article).length>0;
    return {status:{...status},profile:{...profile},displayName,body,published,metrics,media,omitted,gated,quoteOmitted,capturedAt:new Date().toISOString()};
  }

  function snapshotLines(ctx,text,font,width) {
    ctx.font=font;const out=[];
    for(const line of String(text||"").split("\n")){
      if(!line){out.push("");continue;}
      let current="";
      const tokens=typeof Intl.Segmenter==="function"?Array.from(new Intl.Segmenter(undefined,{granularity:"grapheme"}).segment(line),p=>p.segment):Array.from(line);
      for(const token of tokens){
        if(current && ctx.measureText(current+token).width>width){out.push(current);current=token;}
        else current+=token;
      }
      out.push(current);
    }
    return out;
  }

  async function renderVisibleSnapshot(data) {
    // Explicit visual reconstruction, not a claim of byte-for-byte screenshot.
    if(Array.from(data.body).length>12000)throw new Error("可见文字过长，无法在清晰画布内完整保存");
    const width=600,pad=26,content=width-pad*2,font='TwitterChirp,"Segoe UI","Microsoft YaHei",system-ui,sans-serif';
    const canvas=document.createElement("canvas");canvas.width=width;
    let ctx=canvas.getContext("2d");
    if(!ctx)throw new Error("无法创建快照画布");
    const operations=[];let y=pad;
    const text=(value,size,weight,color,lineHeight,space=0)=>{
      if(!value)return;const f=weight+" "+size+"px "+font,lines=snapshotLines(ctx,value,f,content);
      for(const line of lines){const top=y;operations.push(c=>{c.font=f;c.fillStyle=color;c.textBaseline="top";c.fillText(line,pad,top,content);});y+=lineHeight;}y+=space;
    };
    text("可见内容快照",12,600,"#536471",17,12);
    text(data.displayName,20,700,"#0f1419",26,3);
    if(data.profile.handle)text("@"+data.profile.handle,14,400,"#536471",20,8);
    text(data.published.value?"发布 "+data.published.value.replace("T"," ").replace(".000Z"," UTC")+" · "+data.published.source+(data.published.display?"（页面 "+data.published.display+"）":""):"发布时间未确认",12,400,"#536471",17,12);
    text(data.body,16,400,"#0f1419",24,12);
    const images=[];
    try{
      let next=0;
      await Promise.all(Array.from({length:Math.min(2,data.media.length)},async()=>{
        while(next<data.media.length){const i=next++;images[i]=await snapshotReadThumbnail(data.media[i]);}
      }));
      const ordered=data.media.map((m,i)=>({...m,i})).sort((a,b)=>a.top-b.top||a.left-b.left);
      const groups=[];
      for(const item of ordered){
        const last=groups.at(-1);
        if(last&&Math.abs(last[0].top-item.top)<20)last.push(item);else groups.push([item]);
      }
      for(const row of groups){
        row.sort((a,b)=>a.left-b.left);
        const gap=4,space=content-gap*(row.length-1),total=row.reduce((n,m)=>n+m.width,0);
        const h=Math.max(54,Math.min(360,...row.map(m=>m.height*space/total)));
        let x=pad;
        row.forEach((m,i)=>{
          const w=i===row.length-1?pad+content-x:Math.round(space*m.width/total),left=x,top=y,img=images[m.i];
          operations.push(c=>{
            c.fillStyle="#f2f4f5";c.fillRect(left,top,w,h);
            if(img){
              const crop=img.crop,sw=img.w*crop.w,sh=img.h*crop.h,scale=Math.min(w/sw,h/sh),dw=sw*scale,dh=sh*scale;
              c.drawImage(img.el,img.w*crop.x,img.h*crop.y,sw,sh,left+(w-dw)/2,top+(h-dh)/2,dw,dh);
            }else{c.font="12px "+font;c.fillStyle="#536471";c.textBaseline="middle";c.textAlign="center";c.fillText(m.kind==="video"?"视频帧不可导出":"缩略图不可导出",left+w/2,top+h/2,w-6);c.textAlign="start";}
          });x+=w+gap;
        });y+=h+gap;
      }
      if(data.gated)text("媒体受内容警告保护，未读取。",12,400,"#536471",18,7);
      if(data.omitted)text(data.omitted+" 项不可用或超过可见预览上限，未读取。",12,400,"#536471",18,7);
      if(data.quoteOmitted)text("引用卡仅记录所选帖子主体，不展开引用内容。",12,400,"#536471",18,7);
      const divider=y+6;operations.push(c=>{c.fillStyle="#eff3f4";c.fillRect(pad,divider,content,1);});y+=18;
      const labels={reply:"回复",repost:"转发",like:"喜欢",bookmark:"书签",views:"浏览"};
      const metrics=data.metrics.map(m=>labels[m.kind]+": "+(m.visible||m.label)+(m.label&&m.visible&&m.label!==m.visible?" ("+m.label+")":"")+(m.pressed==="true"?" · 已选":"")).join("  ·  ");
      if(metrics)text(metrics,12,400,"#536471",18,8);
      text("捕获 "+data.capturedAt.replace("T"," ").replace("Z"," UTC"),12,400,"#536471",17,3);
      text(data.status.url,12,400,"#536471",17,6);
      text("页面可见数据重绘 · 非原帖像素截图",10,400,"#8899a6",15);
      const height=Math.ceil(y+pad),scale=Math.min(2,Math.sqrt(16e6/(width*height)),8192/Math.max(width,height));
      if(scale<1)throw new Error("内容过长，快照不会截断文字");
      canvas.width=Math.round(width*scale);canvas.height=Math.round(height*scale);
      ctx=canvas.getContext("2d");ctx.scale(scale,scale);ctx.fillStyle="#fff";ctx.fillRect(0,0,width,height);
      ctx.strokeStyle="#e1e8ed";ctx.lineWidth=1;ctx.strokeRect(.5,.5,width-1,height-1);
      for(const draw of operations)draw(ctx);
      return canvas.toDataURL("image/png");
    }finally{for(const img of images)img?.release();canvas.width=canvas.height=0;}
  }

  function snapshotTarget(requireHover=false) {
    const focused=mainArticleFromNode(document.activeElement);
    if(focused&&snapshotRenderedRect(focused,focused,true))return focused;
    const s=snapshotSelection;
    return s?.article?.isConnected&&getStatusInfo(s.article)?.id===s.id&&snapshotRenderedRect(s.article,s.article,true)&&(!requireHover||s.article.matches(":hover"))?s.article:null;
  }
  function noteSnapshotSelection(ev) {
    const article=mainArticleFromNode(ev.target);
    const status=article&&getStatusInfo(article);
    if(status?.id)snapshotSelection={article,id:status.id};
  }
  function handleSnapshotShortcut(ev) {
    if(ev.altKey&&ev.shiftKey&&!ev.ctrlKey&&!ev.metaKey&&String(ev.key).toLowerCase()==="s"&&!ev.repeat&&!ev.target?.matches?.("input,textarea,[contenteditable=true]")){
      const article=snapshotTarget(true);if(!article)return;
      ev.preventDefault();ev.stopPropagation();saveVisibleSnapshot(article).catch(e=>log("快照失败",e?.message));
    }
  }

  async function submitVisibleSnapshot(article,data,target,name,extra,preview) {
    const key=data.status.id;
    if(snapshotPending.has(key))return;
    snapshotPending.add(key);
    const finish=(text,failed=false)=>{snapshotPending.delete(key);collageTerminal(preview,text,failed);};
    try{
      await ensureCurrentLibrary();
      if(library.epoch!==extra.libraryEpoch)throw new Error("Eagle 库已切换，未提交快照");
      const excluded=await snapshotReceiptKeys();
      const entry={type:"image",url:target.url,name,snapshot:true,item:null,error:null};
      const result=await submitOne(target.url,name,{...extra,snapshot:true},null);
      if(!result.started)throw new Error(result.error||"未提交");
      const resolved=items=>{
        if(items[0]?.item)rememberSnapshotReceipt(items[0].item,data.status.id);
        finish("帖子快照已保存到 Eagle");
        if(extra.autoOpen&&items[0]?.item?.id)setTimeout(()=>openEagleItem(items[0].item.id),300);
      };
      const timeout=()=>finish("快照入库尚未确认，请到 Eagle 查看",true);
      const track=()=>trackPendingSaveEntries([entry],data.status,excluded,resolved,timeout);
      confirmAll([entry],data.status,excluded).then(()=>{if(entry.item)resolved([entry]);else if(entry.error)timeout();else track();}).catch(track);
    }catch(error){finish("快照失败："+String(error?.message||"未知原因").slice(0,40),true);}
  }
  async function saveVisibleSnapshot(article) {
    const selected=getStatusInfo(article);if(selected?.id&&(snapshotJobs.has(selected.id)||snapshotPending.has(selected.id)))return false;
    let data;try{data=captureVisiblePost(article);}catch(error){collageTerminal(null,"快照失败："+String(error?.message||"无法读取可见内容").slice(0,40),true);return false;}
    if(!data){collageTerminal(null,"请选择屏幕上的帖子再保存快照",true);return false;}
    const key=data.status.id;
    if(snapshotJobs.has(key)||snapshotPending.has(key))return false;
    snapshotJobs.add(key);
    const clickEpoch=library.epoch,askCategory=!!getCfg("askCategory"),valid=()=>sameCollagePost(article,key);
    const extra={mediaSource:data.status,authorProfile:data.profile,publishedAt:data.published.value,libraryEpoch:clickEpoch,
      authorFolderEnabled:!!getCfg("authorFolderEnabled"),authorGroupEnabled:!!getCfg("authorGroupEnabled"),authorQuarterEnabled:!!getCfg("authorQuarterEnabled"),authorRootId:String(getCfg("authorRootId")||""),
      authorTagEnabled:!!getCfg("authorTag"),notification:officialNotice(),autoOpen:!!getCfg("autoOpen"),
      annotation:[data.displayName+(data.profile.handle?" (@"+data.profile.handle+")":""),data.body,
        "发布: "+(data.published.value||"未确认")+" · "+data.published.source+(data.published.display?" · 页面 "+data.published.display:""),
        "捕获: "+data.capturedAt, "来源: "+data.status.url,
        data.metrics.map(m=>[m.kind,m.visible,m.label,m.pressed==="true"?"已选":""].filter(Boolean).join(" ")).join("\n"),"可见内容快照 · 非原始像素截图"].filter(Boolean).join("\n\n")};
    let preview=beginSavePreview(article,article,[],"",valid);
    try{
      await ensureCurrentLibrary();if(library.epoch!==clickEpoch)throw new Error("Eagle 库已切换，未提交快照");
      const png=await renderVisibleSnapshot(data),target={type:"image",url:png,sourceStatus:data.status};
      const name=snapshotFileName((data.profile.handle?"@"+data.profile.handle:"X")+" "+data.status.id,data.capturedAt);
      if(askCategory){
        if(preview.current())hideSavePreview(0);
        openCategoryPanel([target],null,async choice=>{
          const next=beginSavePreview(valid()?article:null,null,[target],"",valid);
          await submitVisibleSnapshot(article,data,target,snapshotFileName(choice.name||name,data.capturedAt),{...extra,...choice},next);
        },name,extra);
      }else{
        preview.replace([target],"");await submitVisibleSnapshot(article,data,target,name,extra,preview);
      }
      return true;
    }catch(error){collageTerminal(preview,"快照失败："+String(error?.message||"未知原因").slice(0,40),true);return false;}
    finally{snapshotJobs.delete(key);}
  }

  /* =========================== 11. Settings & dialog lifecycle =========================== */

  const PLACEHOLDERS = [
    ["{user-name}", "显示名"],
    ["{user-id}", "用户 ID"],
    ["{status-id}", "帖子 ID"],
    ["{date-time}", "时间"],
    ["{full-text}", "帖子正文"],
    ["{file-name}", "文件名"],
    ["{file-type}", "扩展名"],
  ];

  const HEAD_ICON = ICON_SVG;

  function segIcon(kind) {
    const box = (inner, stroke) =>
      `<svg class="ico" viewBox="0 0 40 30" xmlns="http://www.w3.org/2000/svg">
        <rect x="1" y="1" width="38" height="28" rx="5" fill="#fff" stroke="${stroke || "#dcdcdc"}"/>
        ${inner}</svg>`;
    if (kind === "video") return box(`<rect x="7" y="7" width="15" height="16" rx="2.5" fill="#eef3f9" stroke="#bcc9d9"/><path d="M24 15l9 5.5-9 5.5z" fill="#1D9BF0"/>`);
    if (kind === "image") return box(`<circle cx="12" cy="11" r="2.6" fill="#1D9BF0"/><path d="M5 24l8-9 6 6 4-3 12 6z" fill="#cfe0f5"/>`);
    if (kind === "all") return box(`<path d="M5 24l7-8 5 5 4-3 14 6z" fill="#cfe0f5"/><circle cx="11" cy="11" r="2.4" fill="#1D9BF0"/><rect x="25" y="6" width="10" height="9" rx="2" fill="#1D9BF0"/>`);
    return box(`<circle cx="20" cy="15" r="8.5" fill="none" stroke="#c2c2c2" stroke-width="2"/><path d="M14 9l12 12" stroke="#c2c2c2" stroke-width="2"/>`);
  }

  function rowSwitch(title, desc, checked, onChange) {
    const row = el("div", "eagle-row");
    const txt = el("div", "txt");
    txt.appendChild(el("div", "ttl", escapeHtml(title)));
    if (desc) txt.appendChild(el("div", "desc", escapeHtml(desc)));
    row.appendChild(txt);
    const sw = el("label", "eagle-switch");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = !!checked;
    input.setAttribute("aria-label", title);
    input.addEventListener("change", () => onChange(input.checked));
    sw.appendChild(input);
    sw.appendChild(el("span", "slider"));
    row.appendChild(sw);
    return row;
  }

  function closeEaglePanels() {
    for (const id of ["eagle-panel-mask", "eagle-cat-mask", "eagle-collage-mask"]) {
      const old = document.getElementById(id);
      if (!old) continue;
      if (typeof old._eagleClose === "function") old._eagleClose();
      else old.remove();
    }
  }

  function initDialog(mask, panel, initialFocus) {
    mask.setAttribute("role", "dialog");
    mask.setAttribute("aria-modal", "true");
    mask._prevFocus = document.activeElement;
    panel.tabIndex = -1;
    setTimeout(() => {
      try {
        const target = initialFocus || mask.querySelector("button, input, textarea, select, [tabindex]") || panel;
        if (target && typeof target.focus === "function") target.focus({ preventScroll: true });
      } catch (e) {}
    }, 0);
  }

  function dialogKeyHandler(mask, close) {
    return function (e) {
      if (e.key === "Escape") {
        e.stopPropagation();
        close();
        return;
      }
      if (e.key !== "Tab") return;
      const focusables = Array.from(mask.querySelectorAll('summary,button:not([disabled]),input:not([disabled]),textarea:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])'))
        .filter((node) => { const r = node.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
      if (!focusables.length) return;
      const first = focusables[0], last = focusables[focusables.length - 1];
      if (e.shiftKey && (document.activeElement === first || !mask.contains(document.activeElement))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !mask.contains(document.activeElement))) {
        e.preventDefault();
        first.focus();
      }
    };
  }

  function applyPanelTheme(panel) {
    if (!panel) return;
    const dark = !!getCfg("darkMode");
    panel.classList.remove("eagle-theme-light", "eagle-theme-dark");
    panel.classList.add(dark ? "eagle-theme-dark" : "eagle-theme-light");
  }

  function openSettingsPanel(article) {
    closeEaglePanels();

    const mask = el("div", "eagle-panel-mask eagle-settings-mask");
    mask.id = "eagle-panel-mask";
    const panel = el("div", "eagle-panel eagle-settings");
    applyPanelTheme(panel);

    const head = el("div", "eagle-panel-head");
    head.innerHTML = HEAD_ICON + '<span id="eagle-settings-title">收藏设置</span>';
    panel.appendChild(head);

    const body = el("div", "eagle-panel-body");
    const snapshotBtn=el("button","eagle-btn ghost eagle-snapshot-action",actionText("保存本帖可见内容快照","Save visible post snapshot"));snapshotBtn.type="button";snapshotBtn.disabled=!article||!getStatusInfo(article)?.id;body.appendChild(snapshotBtn);

    // Native disclosures support keyboard activation, find-in-page and narrow screens
    // without introducing a custom tab widget. Older hosts may open several at once.
    const section = (id, label, open = false) => {
      const details = el("details", "eagle-card eagle-settings-group");
      details.dataset.section = id; details.open = open;
      const summary = el("summary", "eagle-section-title"); summary.textContent = label;
      details.appendChild(summary);
      const content = el("div", "eagle-section-content"); details.appendChild(content);
      body.appendChild(details); return content;
    };
    const card1 = section("capture", "浏览与收藏", true);
    const cardAppearance = section("display", "界面与通知");
    const cardFolders = section("organize", "归档与标签");
    const card2 = section("names", "命名与备注");
    const seg = el("div", "eagle-seg");
    seg.setAttribute("role", "radiogroup");
    seg.setAttribute("aria-label", "收藏媒体");
    const SEGS = [
      { key: "all", label: "全部", v: true, i: true },
      { key: "video", label: "仅视频", v: true, i: false },
      { key: "image", label: "仅图片", v: false, i: true },
      { key: "none", label: "关闭", v: false, i: false },
    ];
    function currentSegKey() {
      const v = !!getCfg("catchVideo"), i = !!getCfg("catchImage");
      const s = SEGS.find((x) => x.v === v && x.i === i);
      return s ? s.key : "all";
    }
    const segEls = [];
    for (const s of SEGS) {
      const item = el("div", "eagle-seg-item" + (currentSegKey() === s.key ? " on" : ""));
      item.setAttribute("role", "radio");
      item.setAttribute("aria-checked", currentSegKey() === s.key ? "true" : "false");
      item.setAttribute("aria-label", s.label);
      item.tabIndex = 0;
      item.innerHTML = segIcon(s.key) + '<span class="lbl">' + s.label + "</span>";
      const selectSeg = () => {
        setCfg("catchVideo", s.v);
        setCfg("catchImage", s.i);
        segEls.forEach((x) => {
          const on = x.s.key === s.key;
          x.el.classList.toggle("on", on);
          x.el.setAttribute("aria-checked", on ? "true" : "false");
        });
        hint.textContent = "已保存";
        scheduleSync();
        updatePreview();
      };
      item.addEventListener("click", selectSeg);
      item.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); selectSeg(); }
      });
      segEls.push({ el: item, s: s });
      seg.appendChild(item);
    }
    card1.appendChild(seg);


    /* Card 2: filename template. */

    const tpl = el("textarea", "eagle-tpl");
    tpl.spellcheck = false;
    tpl.setAttribute("aria-label", "文件名格式");
    tpl.value = getCfg("nameTemplate") || DEFAULT_TEMPLATE;
    card2.appendChild(tpl);

    const phBox = el("div", "eagle-ph");
    for (const [ph, label] of PLACEHOLDERS) {
      const chip = el("button", null, escapeHtml(label));
      chip.type = "button";
      chip.title = "插入：" + label + "（" + ph + "）";
      chip.setAttribute("aria-label", chip.title);
      chip.addEventListener("click", () => {
        const s = tpl.selectionStart == null ? tpl.value.length : tpl.selectionStart;
        const e2 = tpl.selectionEnd == null ? tpl.value.length : tpl.selectionEnd;
        tpl.value = tpl.value.slice(0, s) + ph + tpl.value.slice(e2);
        tpl.focus();
        tpl.selectionStart = tpl.selectionEnd = s + ph.length;
        updatePreview();
      });
      phBox.appendChild(chip);
    }
    card2.appendChild(phBox);
    const preview = el("div", "eagle-preview");
    card2.appendChild(preview);


    const switchMap = {};
    const choiceMap = {};
    const addSwitch = (card, key, title, desc, after) => {
      const row = rowSwitch(title, desc, getCfg(key), (v) => {
        setCfg(key, v);
        if (after) after(v);
      });
      switchMap[key] = row.querySelector("input");
      switchMap[key].dataset.eagleSetting = key;
      card.appendChild(row);
    };
    const addChoice = (card, key, title, desc, options, current, after) => {
      const row = el("div", "eagle-row");
      const text = el("div", "txt");
      text.appendChild(el("div", "ttl", escapeHtml(title)));
      if (desc) text.appendChild(el("div", "desc", escapeHtml(desc)));
      row.appendChild(text);
      const select = el("select", "eagle-choice");
      select.setAttribute("aria-label", title);
      select.dataset.eagleSetting = key;
      for (const [value, label] of options) {
        const option = document.createElement("option");
        option.value = value; option.textContent = label; select.appendChild(option);
      }
      select.value = current();
      select.addEventListener("change", () => { setCfg(key, select.value); if (after) after(); hint.textContent = "已保存"; });
      choiceMap[key] = { select, current };
      row.appendChild(select); card.appendChild(row);
    };

    /* Appearance card. */

    addSwitch(cardAppearance, "darkMode", "深色模式",
      "开启后设置面板和保存前选择文件夹面板使用深色外观；默认关闭（浅色）。",
      () => applyPanelTheme(panel));
    addChoice(cardAppearance, "actionLanguage", "浮动操作语言", "拼图、引用保存等浮动操作文字；默认简体中文。", [["zh-CN", "简体中文"], ["en", "English"]],
      () => getCfg("actionLanguage") === "en" ? "en" : "zh-CN", () => { hideCollageFab(); hideQuoteFab(); });


    addChoice(cardAppearance, "notificationMode", "保存通知", "网页立即预览；Eagle 通知由客户端决定。", [["custom", "仅网页"], ["official", "仅 Eagle"], ["both", "两者"]],
      notificationMode, () => { if (!customNotice()) { hideSavePreview(0); hideButtonTip(); } });
    addSwitch(card1, "hidePromoted", "隐藏广告帖子", "仅隐藏有明确广告标记的帖子。", refreshPromotedVisibility);
    addSwitch(cardFolders, "askCategory", "保存前选择文件夹", "先选择文件夹、标签及备注。");
    addSwitch(card1, "preventResave", "防止重复下载",
      "开启后，已保存的条目再次点击不会重复保存；关闭后可再次保存（便于测试）。");
    addSwitch(card1, "catchQuoteImage", "引用帖可单独保存",
      "开启后，引用卡内显示单独保存入口。主帖的收藏按钮只保存主帖媒体。", () => {
        for (const a of collectPostArticles()) queueArticle(a);
        scheduleSync();
        updatePreview();
      });
    addSwitch(cardFolders, "rememberFolder", "记住上次文件夹",
      "自动带上上次保存的文件夹；标签不会自动选中，只按使用次数排序。");
    addSwitch(card1, "autoOpen", "保存后打开 Eagle", "完成后跳转到 Eagle 中对应条目。");
    addSwitch(card1, "likeOnSave", "保存时同时点赞", "保存被接受后，同时喜欢当前帖子。");
    addSwitch(card2, "originalAndTranslation", "原文与翻译",
      "{full-text} 使用原文；Eagle 注释（备注）自动加上翻译后的文本（X 显示翻译时）。");
    addSwitch(cardFolders, "authorTag", "添加作者标签", "可选：保存时添加稳定的 @用户名 标签，不修改已有收藏。");
    addSwitch(cardFolders, "authorFolderEnabled", "按作者归档", "新收藏按作者分类；手动选择优先。", () => refreshAuthorRootChoices());
    addSwitch(cardFolders, "authorGroupEnabled", "按作者首字母分组", "根目录下 A–Z / Others；重名用 @用户名 区分，不移动旧收藏。");
    addSwitch(cardFolders, "authorQuarterEnabled", "按发布日期分季度", "作者目录内建 YYYY-Qn（UTC）；未知日期单列；不移动旧收藏。");
    addChoice(cardFolders, "authorRootId", "归档根目录", "选择现有文件夹；A–Z / Others 和作者目录仅新建，Eagle 侧栏可用自身排序。", [["", "请选择根目录"]], () => String(getCfg("authorRootId") || ""));
    const rootSelect = choiceMap.authorRootId.select;
    let rootChoiceLoading = false;
    async function refreshAuthorRootChoices() {
      if (rootChoiceLoading) return;
      rootChoiceLoading = true;
      try {
        const list = await getFolders(true);
        if (!rootSelect.isConnected) return;
        const saved = String(getCfg("authorRootId") || "");
        rootSelect.replaceChildren();
        const option = document.createElement("option"); option.value = ""; option.textContent = "请选择已有根目录"; rootSelect.appendChild(option);
        for (const f of flattenFolders(list, 0)) {
          const o = document.createElement("option"); o.value = f.id; o.textContent = f.name; rootSelect.appendChild(o);
        }
        if (saved && !Array.from(rootSelect.options).some((o) => o.value === saved)) {
          const missing = document.createElement("option"); missing.value = saved; missing.textContent = "原目录暂不可用（请重新选择）"; rootSelect.appendChild(missing);
        }
        rootSelect.value = saved;
      } finally { rootChoiceLoading = false; }
    }
    rootSelect.addEventListener("focus", refreshAuthorRootChoices);


    panel.appendChild(body);

    const foot = el("div", "eagle-panel-foot");
    const hint = el("div", "hint", "更改会自动保存");
    foot.appendChild(hint);
    const right = el("div", null, "");
    right.style.display = "flex";
    right.style.gap = "10px";
    const resetBtn = el("button", "eagle-btn ghost", "恢复默认");
    resetBtn.type = "button";
    const okBtn = el("button", "eagle-btn primary", "完成");
    okBtn.type = "button";
    right.appendChild(resetBtn);
    right.appendChild(okBtn);
    foot.appendChild(right);
    panel.appendChild(foot);

    mask.appendChild(panel);
    document.body.appendChild(mask);
    mask.setAttribute("aria-labelledby", "eagle-settings-title");
    initDialog(mask, panel, panel.querySelector("summary") || null);
    if (getCfg("authorFolderEnabled")) refreshAuthorRootChoices();

    function updatePreview() {
      const tg = collectTargets(article);
      const sample = tg.length ? tg[0].url : "";
      try {
        const ext = sample && /pbs\.twimg\.com/.test(sample) ? "jpg" : sample ? "mp4" : "jpg";
        preview.textContent = renderTemplate(tpl.value, metaForArticle(article, sample)) + "." + ext;
      } catch (e) {
        preview.textContent = "(预览失败: " + e.message + ")";
      }
    }
    tpl.addEventListener("input", () => {
      setCfg("nameTemplate", tpl.value.trim() || DEFAULT_TEMPLATE);
      hint.textContent = "已保存";
      updatePreview();
    });
    updatePreview();

    resetBtn.addEventListener("click", () => {
      for (const k of Object.keys(DEFAULTS)) {
        if (k !== "lastFolderId" && k !== "lastTags" && k !== "tagUsage" && k !== "hiddenTags") setCfg(k, DEFAULTS[k]);
      }
      tpl.value = DEFAULT_TEMPLATE;
      for (const [key, inp] of Object.entries(switchMap)) inp.checked = !!getCfg(key);
      for (const { select, current } of Object.values(choiceMap)) select.value = current();
      refreshPromotedVisibility();
      applyPanelTheme(panel);
      const cur = currentSegKey();
      segEls.forEach((x) => {
        const on = x.s.key === cur;
        x.el.classList.toggle("on", on);
        x.el.setAttribute("aria-checked", on ? "true" : "false");
      });
      hint.textContent = "已恢复默认";
      updatePreview();
      scheduleSync();
    });

    function close() {
      setCfg("nameTemplate", tpl.value.trim() || DEFAULT_TEMPLATE);
      mask.remove();
      document.removeEventListener("keydown", onKey, true);
      try { if (mask._prevFocus && mask._prevFocus.isConnected) mask._prevFocus.focus({ preventScroll: true }); } catch (e) {}
      scheduleSync();
    }
    mask._eagleClose = close;
    const onKey = dialogKeyHandler(mask, close);
    document.addEventListener("keydown", onKey, true);
    mask.addEventListener("click", (e) => { if (e.target === mask) close(); });
    okBtn.addEventListener("click", close);
    snapshotBtn.addEventListener("click",()=>{close();saveVisibleSnapshot(article).catch(e=>log("快照失败",e?.message));});
  }

  /* =========================== 12. Category panel, tags & author archive routing =========================== */

  let foldersCache = null;
  let tagsCache = null;

  async function getFolders(fresh = false) {
    if (foldersCache && !fresh) return foldersCache;
    try {
      foldersCache = ((await apiGet("/api/folder/list")) || {}).data || [];
      return foldersCache;
    } catch (e) { return []; }
  }
  async function getTags() {
    if (tagsCache) return tagsCache;
    try {
      tagsCache = ((await apiGet("/api/tag/list")) || {}).data || [];
      return tagsCache;
    } catch (e) { return []; }
  }
  const folderCollator = new Intl.Collator("en",{sensitivity:"base",numeric:true,ignorePunctuation:true});
  function compareFolderNames(a,b) {
    if (a?.name==="Others"&&b?.name!=="Others")return 1;
    if (b?.name==="Others"&&a?.name!=="Others")return -1;
    const split = f => {
      const full=String(f?.name||"").trim();
      const m=full.match(/^(.*) \(@([A-Za-z0-9_]+)\)$/);
      return m?[m[1],m[2]]:[full.replace(/^@/,""),full.replace(/^@/,"")];
    };
    const [an,ah]=split(a),[bn,bh]=split(b);
    return folderCollator.compare(an,bn)||folderCollator.compare(ah,bh)||String(a?.id||"").localeCompare(String(b?.id||""),"en");
  }
  function flattenFolders(list, depth, sorted=false) {
    const out = [];
    const nodes=(list||[]).filter(Boolean).slice();
    if (sorted) nodes.sort(compareFolderNames);
    for (const f of nodes) {
      if (!f) continue;
      out.push({ id: f.id, name: (depth ? "　".repeat(depth) + "└ " : "") + (f.name || "未命名") });
      if (f.children && f.children.length) out.push(...flattenFolders(f.children, depth + 1, sorted || f.id===String(getCfg("authorRootId")||"")));
    }
    return out;
  }

  const AUTO_AUTHOR_FOLDER = "__eagle_auto_author__";
  const authorFolderJobs = new Map();
  function authorFolderName(profile) {
    const handle = validHandle(profile?.handle).toLowerCase();
    if (!handle) return "";
    const display = Array.from(String(profile.display || "").normalize("NFC").replace(/[<>:"/\\|?*\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, "_").replace(/\s+/g, " ").trim().replace(/[ .]+$/, "")).slice(0, 64).join("");
    return !display || display.toLowerCase() === handle || display === "@" + handle ? "@" + handle : display + " (@" + handle + ")";
  }
  const ARCHIVE_OTHERS = "Others";
  const PINYIN_BOUNDARY = Array.from("阿八擦搭蛾发噶哈击咖拉妈拿哦趴七然撒他挖昔压匝");
  const PINYIN_INITIALS = Array.from("ABCDEFGHJKLMNOPQRSTWXYZ");
  const PINYIN_AMBIGUOUS = new Set(Array.from("重行长長乐樂单單曾解查区區朴仇柏朝折沈翟秘繁盖蓋籍尉召隗种種任宿屈藏都贾賈"));
  let pinyinCollator=null;
  try {
    const candidate=new Intl.Collator("zh-u-co-pinyin");
    if (Intl.Collator.supportedLocalesOf(["zh-u-co-pinyin"]).length &&
        PINYIN_BOUNDARY.every((x,i)=>i===0||candidate.compare(PINYIN_BOUNDARY[i-1],x)<0) &&
        candidate.compare("李","拉")>=0&&candidate.compare("李","妈")<0) pinyinCollator=candidate;
  }catch(e){}
  const KANA_GROUPS=[
    ["A","あぁいぃうぅえぇおぉ"],["K","かきくけこ"],["G","がぎぐげご"],["S","さしすせそ"],["Z","ざずぜぞづ"],["J","じぢ"],
    ["T","たつてとっ"],["C","ち"],["D","だでど"],["N","なにぬねのん"],["H","はひへほ"],["F","ふ"],["B","ばびぶべぼ"],
    ["P","ぱぴぷぺぽ"],["M","まみむめも"],["Y","やゃゆゅよょ"],["R","らりるれろ"],["W","わゎゐゑを"],["V","ゔ"]
  ];
  const CYRILLIC_GROUPS=[
    ["A","А"],["B","Б"],["V","В"],["G","ГҐ"],["D","Д"],["E","ЕЭЄ"],["Y","ЁЫЙЮЯ"],["Z","ЖЗ"],["I","ИІЇ"],["K","КХ"],
    ["L","Л"],["M","М"],["N","Н"],["O","О"],["P","П"],["R","Р"],["S","СШЩ"],["T","ТЦ"],["U","У"],["F","Ф"],["C","Ч"]
  ];
  function authorInitialGroup(profile) {
    if(profile?.displayKnown===false || !profile?.display)return ARCHIVE_OTHERS;
    const name=String(profile.display).normalize("NFKC").trim();
    const first=Array.from(name).find(ch=>/\p{Letter}/u.test(ch));
    if(!first)return ARCHIVE_OTHERS;
    const special={ß:"S",Æ:"A",æ:"A",Ø:"O",ø:"O",Ł:"L",ł:"L",Đ:"D",đ:"D",Þ:"T",þ:"T"};
    const latin=special[first] || first.normalize("NFKD").replace(/\p{Mark}/gu,"").toUpperCase();
    if(/^[A-Z]$/.test(latin))return latin;
    let kana=first;
    if (/^[\u30a1-\u30f6]$/.test(kana)) kana=String.fromCodePoint(kana.codePointAt(0)-0x60);
    for(const [initial,letters] of KANA_GROUPS)if(letters.includes(kana))return initial;
    const code=first.codePointAt(0)-0xac00;
    if(code>=0&&code<11172){
      const leading=Math.floor(code/588),vowel=Math.floor((code%588)/28);
      const initials=["G","K","N","D","T","R","M","B","P","S","S","","J","J","C","K","T","P","H"];
      const vowels=["A","A","Y","Y","E","E","Y","Y","O","W","W","O","Y","U","W","W","W","Y","E","U","I"];
      return initials[leading]||vowels[vowel]||ARCHIVE_OTHERS;
    }
    for(const [initial,letters] of CYRILLIC_GROUPS)if(letters.includes(first.toUpperCase()))return initial;
    // Locale-defined pinyin *group*, not the person's actual transliteration.
    // Kana elsewhere signals a Japanese name with unresolved initial kanji.
    if(/\p{Script=Han}/u.test(first)&&!/[\u3040-\u30ff]/.test(name)&&pinyinCollator&&!PINYIN_AMBIGUOUS.has(first)){
      let i=0;while(i<PINYIN_BOUNDARY.length&&pinyinCollator.compare(first,PINYIN_BOUNDARY[i])>=0)i++;
      return PINYIN_INITIALS[i-1]||ARCHIVE_OTHERS;
    }
    return ARCHIVE_OTHERS;
  }
  function folderAtId(tree, id) {
    for (const f of tree || []) {
      if (f?.id === id) return f;
      if (Array.isArray(f?.children)) { const nested = folderAtId(f.children, id); if (nested) return nested; }
    }
    return null;
  }
  function authorChild(root, handle) {
    const suffix = "(@" + handle + ")";
    const matches = root.children.filter((f) => {
      const name = String(f?.name || "").trim().toLowerCase();
      return name === "@" + handle || name.endsWith(" " + suffix);
    });
    if (matches.length > 1) throw new Error("存在多个同一作者目录，请手动选择");
    return matches[0] || null;
  }
  async function currentFolderTree() {
    const result = await apiGet("/api/folder/list");
    if (!Array.isArray(result?.data)) throw new Error("无法读取 Eagle 文件夹");
    foldersCache = result.data;
    return result.data;
  }
  async function ensureAuthorFolder(rootId, profile, expectedEpoch) {
    const handle = validHandle(profile?.handle).toLowerCase();
    if (!rootId) throw new Error("尚未选择归档根目录");
    if (!handle) throw new Error("当前帖作者身份未确认，请手动选择目录");
    const key = rootId + ":" + handle + ":" + (expectedEpoch ?? library.epoch);
    if (authorFolderJobs.has(key)) return authorFolderJobs.get(key);
    const verifyEpoch = async () => {
      if (expectedEpoch === undefined) return;
      await ensureCurrentLibrary();
      if (library.epoch !== expectedEpoch) throw new Error("Eagle 库已切换，未创建作者目录");
    };
    const task = async () => {
      await verifyEpoch();
      const root = folderAtId(await currentFolderTree(), rootId);
      if (!root || !Array.isArray(root.children)) throw new Error("选定根目录不在当前 Eagle 库中");
      const existing = authorChild(root, handle);
      if (existing?.id) return existing.id;
      await verifyEpoch();
      const created = await apiPost("/api/folder/create", { folderName: authorFolderName(profile), parent: rootId });
      if (created?.status !== "success") throw new Error("Eagle 创建作者目录失败");
      // Verify the new folder in the selected parent. Do not attempt another
      // create if the API accepted it but a receipt is missing or ambiguous.
      await verifyEpoch();
      const updated = folderAtId(await currentFolderTree(), rootId);
      if (!updated || !Array.isArray(updated.children)) throw new Error("创建请求已接受，但根目录尚未确认");
      const child = authorChild(updated, handle);
      if (!child?.id) throw new Error("创建请求已接受，但子目录尚未确认，请检查后重试");
      return child.id;
    };
    const work = (typeof navigator !== "undefined" && navigator.locks?.request)
      ? navigator.locks.request("eagle-author-folder:" + key, task) : task();
    const promise = Promise.resolve(work).finally(() => authorFolderJobs.delete(key));
    authorFolderJobs.set(key, promise);
    return promise;
  }
  const quarterFolderJobs=new Map();
  async function ensureArchiveChild(parentId,quarter,expectedEpoch) {
    if (!parentId || !/^(?:[A-Z]|Others|\d{4}-Q[1-4]|未知发布日期)$/.test(quarter)) throw new Error("无效的归档分组");
    const key=parentId+":"+quarter+":"+expectedEpoch;
    if (quarterFolderJobs.has(key)) return quarterFolderJobs.get(key);
    const verify=async()=>{
      await ensureCurrentLibrary();
      if (library.epoch!==expectedEpoch) throw new Error("Eagle 库已切换，未创建归档目录");
    };
    const task=async()=>{
      const findChild=root=>{
        if (!root || !Array.isArray(root.children)) throw new Error("归档父目录不在当前 Eagle 库中");
        const children=root.children.filter(f=>String(f?.name||"")===quarter);
        if (children.length>1) throw new Error("存在多个同名归档目录，请手动选择");
        return children[0]?.id || "";
      };
      await verify();
      const existing=findChild(folderAtId(await currentFolderTree(),parentId));
      if (existing) return existing;
      await verify();
      const created=await apiPost("/api/folder/create",{folderName:quarter,parent:parentId});
      if (created?.status!=="success") throw new Error("Eagle 创建归档目录失败");
      await verify();
      const id=findChild(folderAtId(await currentFolderTree(),parentId));
      if (!id) throw new Error("归档目录创建请求未确认，请检查后重试");
      return id;
    };
    const work=typeof navigator!=="undefined" && navigator.locks?.request
      ? navigator.locks.request("eagle-quarter-folder:"+key,task) : task();
    const promise=Promise.resolve(work).finally(()=>quarterFolderJobs.delete(key));
    quarterFolderJobs.set(key,promise);
    return promise;
  }
  const groupedAuthorJobs=new Map();
  async function ensureGroupedAuthorFolder(rootId,profile,epoch) {
    const handle=validHandle(profile?.handle).toLowerCase();
    if(!handle)throw new Error("当前帖作者身份未确认，请手动选择目录");
    const key=rootId+":"+handle+":"+epoch;
    if(groupedAuthorJobs.has(key))return groupedAuthorJobs.get(key);
    const task=async()=>{
      await ensureCurrentLibrary();
      if(library.epoch!==epoch)throw new Error("Eagle 库已切换，未归档");
      const root=folderAtId(await currentFolderTree(),rootId);
      if(!root||!Array.isArray(root.children))throw new Error("选定根目录不在当前 Eagle 库中");
      // Keep the first archive identity even if the author's display name
      // later changes its initial. Never migrate old direct author folders.
      const groups=root.children.filter(f=>/^(?:[A-Z]|Others)$/.test(String(f.name||""))&&Array.isArray(f.children));
      const matches=groups.filter(f=>authorChild(f,handle));
      if(matches.length>1)throw new Error("多个分组中已有同一作者，请手动选择");
      const parent=matches[0]?.id || await ensureArchiveChild(rootId,authorInitialGroup(profile),epoch);
      return ensureAuthorFolder(parent,profile,epoch);
    };
    const work=typeof navigator!=="undefined" && navigator.locks?.request ? navigator.locks.request("eagle-grouped-author:"+rootId+":"+handle,task) : Promise.resolve().then(task);
    const promise=Promise.resolve(work).finally(()=>groupedAuthorJobs.delete(key));
    groupedAuthorJobs.set(key,promise);return promise;
  }
  async function prepareSaveExtra(extra, article) {
    if (extra?.folderPrepared || !(extra?.authorFolderEnabled ?? getCfg("authorFolderEnabled"))) return extra;
    if (extra && Object.prototype.hasOwnProperty.call(extra, "folderId") && !extra.autoAuthorFolder) return extra;
    if (extra?.derivedSources?.length > 1) throw new Error("多个原帖的拼图需手动选择归档目录");
    const rootId = String((extra?.authorRootId ?? getCfg("authorRootId")) || "");
    const withQuarter=extra?.authorQuarterEnabled ?? getCfg("authorQuarterEnabled");
    const withGroup=extra?.authorGroupEnabled ?? getCfg("authorGroupEnabled");
    if (!rootId) throw new Error("尚未选择归档根目录");
    if ((withQuarter||withGroup)&&extra?.libraryEpoch===undefined) await ensureCurrentLibrary();
    const epoch=extra?.libraryEpoch ?? library.epoch;
    const profile=extra?.authorProfile||authorProfileFor(article,extra?.mediaSource||getStatusInfo(article));
    const folderId=withGroup ? await ensureGroupedAuthorFolder(rootId,profile,epoch) : await ensureAuthorFolder(rootId,profile,withQuarter||extra?.collage||extra?.snapshot?epoch:undefined);
    if (!withQuarter) return {...extra,folderId,folderPrepared:true};
    const date=extra?.publishedAt ?? publishedDateFor(article,extra?.mediaSource || getStatusInfo(article)).value;
    const childId=await ensureArchiveChild(folderId,publicationQuarter(date),epoch);
    return {...extra,folderId:childId,folderPrepared:true};
  }
  function derivedSourcesNote(sources) {
    return sources?.length > 1 ? actionText("拼图素材来源：", "Collage media sources:") + "\n" + sources.join("\n") : "";
  }

  function openCategoryPanel(targets, article, onConfirm, previewName, snapshot) {
    closeEaglePanels();

    const mask = el("div", "eagle-panel-mask");
    mask.id = "eagle-cat-mask";
    const panel = el("div", "eagle-panel");
    applyPanelTheme(panel);
    const head = el("div", "eagle-panel-head");
    head.innerHTML = HEAD_ICON + '<span id="eagle-cat-title">保存到 Eagle（' + targets.length + " 项）</span>";
    panel.appendChild(head);

    const body = el("div", "eagle-panel-body");
    if (targets.length) body.appendChild(createMediaStrip(article, targets));
    const card = el("div", "eagle-card");

    const mkField = (labelText, node) => {
      const f = el("div", null, "");
      f.style.marginBottom = "12px";
      const lb = el("div", "eagle-card-title", escapeHtml(labelText));
      lb.style.marginBottom = "6px";
      f.appendChild(lb);
      f.appendChild(node);
      return f;
    };

    const nameInput = el("input", "eagle-tpl");
    nameInput.type = "text";
    nameInput.style.fontFamily = "inherit";
    nameInput.style.minHeight = "0";
    nameInput.value = targets.length === 1 ? (previewName || buildName(article, targets[0].url, targets[0].sourceStatus)) : "";
    if (targets.length > 1) nameInput.placeholder = "多项时按文件名格式生成";
    card.appendChild(mkField("文件名", nameInput));

    const folderSelect = el("div", "eagle-select");
    const folderBtn = el("button", "eagle-select-btn");
    folderBtn.type = "button";
    folderBtn.setAttribute("aria-haspopup", "listbox");
    folderBtn.setAttribute("aria-expanded", "false");
    const folderLabel = el("span", "eagle-select-label", "不指定（存到「全部」）");
    const folderCaret = el("span", "eagle-caret", "▾");
    folderBtn.appendChild(folderLabel);
    folderBtn.appendChild(folderCaret);
    const folderMenu = el("div", "eagle-select-menu");
    folderMenu.setAttribute("role", "listbox");
    folderSelect.appendChild(folderBtn);
    folderSelect.appendChild(folderMenu);
    card.appendChild(mkField("文件夹", folderSelect));
    const chosenAuthorName = targets.length === 1 ? authorFolderName(snapshot?.authorProfile || authorProfileFor(article, targets[0].sourceStatus || getStatusInfo(article))) : "";
    const authorOption = (snapshot?.authorFolderEnabled ?? getCfg("authorFolderEnabled")) ? { id: AUTO_AUTHOR_FOLDER, name: chosenAuthorName ? "按作者归档：" + chosenAuthorName : "分别按素材原作者自动归档" } : null;
    let folderValue = authorOption ? AUTO_AUTHOR_FOLDER : "";
    let folderOptions = [{ id: "", name: "不指定（存到「全部」）" }];
    function renderFolderMenu() {
      folderMenu.innerHTML = "";
      for (const f of folderOptions) {
        const opt = el("div", "eagle-select-option" + (f.id === folderValue ? " on" : ""), escapeHtml(f.name));
        opt.setAttribute("role", "option");
        opt.setAttribute("aria-selected", f.id === folderValue ? "true" : "false");
        opt.addEventListener("click", () => {
          folderValue = f.id;
          folderLabel.textContent = f.name;
          folderSelect.classList.remove("open");
          folderBtn.setAttribute("aria-expanded", "false");
          renderFolderMenu();
        });
        folderMenu.appendChild(opt);
      }
    }
    function setFolderOptions(list) {
      folderOptions = (authorOption ? [authorOption] : []).concat([{ id: "", name: "不指定（存到「全部」）" }], list || []);
      const cur = folderOptions.find((f) => f.id === folderValue) || folderOptions[0];
      folderValue = cur.id;
      folderLabel.textContent = cur.name;
      renderFolderMenu();
    }
    setFolderOptions([]);
    folderBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const open = folderSelect.classList.toggle("open");
      folderBtn.setAttribute("aria-expanded", open ? "true" : "false");
      if (open) renderFolderMenu();
    });
    folderSelect.addEventListener("click", (ev) => ev.stopPropagation());
    const closeFolderMenu = () => {
      folderSelect.classList.remove("open");
      folderBtn.setAttribute("aria-expanded", "false");
    };
    const onDocClick = (ev) => {
      if (!folderSelect.contains(ev.target)) closeFolderMenu();
    };
    document.addEventListener("click", onDocClick);

    const tagInput = el("input", "eagle-tag-input-field");
    tagInput.type = "text";
    tagInput.placeholder = "输入标签后回车";
    const tagBox = el("div", "eagle-tag-input");
    tagBox.appendChild(tagInput);
    tagBox.addEventListener("click", (ev) => {
      if (ev.target === tagBox) tagInput.focus();
    });
    card.appendChild(mkField("标签", tagBox));

    const poolWrap = el("div", "eagle-tag-pool");
    const poolHead = el("div", "eagle-tag-pool-head");
    const poolBox = el("div", "eagle-tag-pool-box");
    poolWrap.appendChild(poolHead);
    poolWrap.appendChild(poolBox);
    card.appendChild(poolWrap);

    const remember = !!getCfg("rememberFolder");
    // Tags are NEVER auto-selected from the previous save. Only folder is
    // remembered; tag usage counts are used to order the pool.
    const tagSet = new Set();
    let suggestedTags = [];
    let tagPoolSource = [];
    let tagManageMode = false;
    let tagDeleteArmed = false;
    const tagDeleteSet = new Set();
    let selectedChipNodes = [];

    function sortedTagNames(tags) {
      const usage = getCfg("tagUsage") || {};
      const hidden = new Set(Array.isArray(getCfg("hiddenTags")) ? getCfg("hiddenTags") : []);
      const stats = new Map();
      for (const t of tags || []) {
        const name = t && t.name;
        if (!name || hidden.has(name)) continue;
        stats.set(name, {
          usage: Number(usage[name]) || 0,
          imageCount: Number(t.imageCount) || 0,
        });
      }
      return Array.from(stats.keys()).sort((a, b) => {
        const A = stats.get(a), B = stats.get(b);
        if (B.usage !== A.usage) return B.usage - A.usage;
        if (B.imageCount !== A.imageCount) return B.imageCount - A.imageCount;
        return a.localeCompare(b);
      });
    }

    function renderSelectedTags() {
      for (const n of selectedChipNodes) n.remove();
      selectedChipNodes = [];
      for (const t of tagSet) {
        const c = el("button", "eagle-tag-chip");
        c.type = "button";
        c.title = "点击移除";
        c.setAttribute("aria-label", "移除标签 " + t);
        c.appendChild(el("span", null, escapeHtml(t)));
        c.appendChild(el("span", "eagle-tag-x", "✕"));
        c.addEventListener("click", (ev) => {
          ev.stopPropagation();
          tagSet.delete(t);
          renderSelectedTags();
          renderTagPool();
        });
        tagBox.insertBefore(c, tagInput);
        selectedChipNodes.push(c);
      }
    }

    function renderPoolHeader() {
      poolHead.innerHTML = "";
      const title = el("span", "eagle-tag-pool-title", tagManageMode ? "选择要删除的标签（仅脚本内）" : "所有标签");
      poolHead.appendChild(title);
      const actions = el("div", "eagle-tag-pool-actions");
      if (!tagManageMode) {
        const hiddenCount = Array.isArray(getCfg("hiddenTags")) ? getCfg("hiddenTags").length : 0;
        if (hiddenCount > 0) {
          const restore = el("button", "eagle-tag-icon-btn", "恢复隐藏 (" + hiddenCount + ")");
          restore.type = "button";
          restore.title = "恢复被脚本隐藏的标签（不影响 Eagle）";
          restore.addEventListener("click", (ev) => {
            ev.stopPropagation();
            restoreHiddenTags();
          });
          actions.appendChild(restore);
        }
        const manage = el("button", "eagle-tag-icon-btn", TRASH_SVG + "<span>管理</span>");
        manage.type = "button";
        manage.title = "管理标签（仅从脚本标签列表删除）";
        manage.setAttribute("aria-label", "管理标签");
        manage.addEventListener("click", (ev) => {
          ev.stopPropagation();
          tagManageMode = true;
          tagDeleteSet.clear();
          tagDeleteArmed = false;
          renderPoolHeader();
          renderTagPool();
        });
        actions.appendChild(manage);
      } else {
        const del = el("button", "eagle-tag-delete-btn" + (tagDeleteArmed ? " armed" : ""),
          tagDeleteArmed ? "确认删除 " + tagDeleteSet.size + " 个（不影响 Eagle）" : "删除所选 (" + tagDeleteSet.size + ")");
        del.type = "button";
        del.disabled = tagDeleteSet.size === 0;
        del.addEventListener("click", (ev) => {
          ev.stopPropagation();
          if (tagDeleteSet.size === 0) return;
          if (!tagDeleteArmed) {
            tagDeleteArmed = true;
            renderPoolHeader();
            return;
          }
          hideTags(Array.from(tagDeleteSet));
        });
        actions.appendChild(del);
        const cancel = el("button", "eagle-tag-icon-btn", "取消");
        cancel.type = "button";
        cancel.addEventListener("click", (ev) => {
          ev.stopPropagation();
          tagManageMode = false;
          tagDeleteSet.clear();
          tagDeleteArmed = false;
          renderPoolHeader();
          renderTagPool();
        });
        actions.appendChild(cancel);
      }
      poolHead.appendChild(actions);
    }

    function renderTagPool() {
      poolBox.innerHTML = "";
      if (!suggestedTags.length) {
        poolBox.appendChild(el("span", "eagle-tag-empty", "暂无标签"));
        return;
      }
      for (const n of suggestedTags) {
        const inSet = tagSet.has(n);
        let cls = "eagle-tag-chip suggested";
        let label = n;
        if (tagManageMode) {
          const chosen = tagDeleteSet.has(n);
          cls += " manage" + (chosen ? " delete-selected" : "");
        } else if (inSet) {
          cls += " in-set";
        }
        const c = el("button", cls, escapeHtml(label));
        c.type = "button";
        c.title = tagManageMode ? "点击选择是否删除" : (inSet ? "已选择的标签" : "点击添加标签");
        c.setAttribute("aria-pressed", tagManageMode ? (tagDeleteSet.has(n) ? "true" : "false") : (inSet ? "true" : "false"));
        c.addEventListener("click", (ev) => {
          ev.stopPropagation();
          if (tagManageMode) {
            if (tagDeleteSet.has(n)) tagDeleteSet.delete(n); else tagDeleteSet.add(n);
            tagDeleteArmed = false;
            renderPoolHeader();
            renderTagPool();
          } else {
            tagSet.add(n);
            renderSelectedTags();
            renderTagPool();
          }
        });
        poolBox.appendChild(c);
      }
    }

    function hideTags(tags) {
      if (!tags.length) return;
      const current = Array.isArray(getCfg("hiddenTags")) ? getCfg("hiddenTags").slice() : [];
      const hidden = new Set(current);
      for (const t of tags) hidden.add(t);
      setCfg("hiddenTags", Array.from(hidden));
      for (const t of tags) tagSet.delete(t);
      try {
        const usage = Object.assign({}, getCfg("tagUsage") || {});
        for (const t of tags) delete usage[t];
        setCfg("tagUsage", usage);
      } catch (e) {}
      suggestedTags = sortedTagNames(tagPoolSource);
      tagManageMode = false;
      tagDeleteSet.clear();
      tagDeleteArmed = false;
      renderPoolHeader();
      renderTagPool();
      renderSelectedTags();
      hint.textContent = "已从脚本标签列表删除 " + tags.length + " 个标签（不影响 Eagle）";
    }

    function restoreHiddenTags() {
      setCfg("hiddenTags", []);
      suggestedTags = sortedTagNames(tagPoolSource);
      tagManageMode = false;
      tagDeleteSet.clear();
      tagDeleteArmed = false;
      renderPoolHeader();
      renderTagPool();
      hint.textContent = "已恢复被脚本隐藏的标签";
    }

    renderPoolHeader();
    renderTagPool();
    renderSelectedTags();
    tagInput.addEventListener("keydown", (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Enter") {
        e.preventDefault();
        const v = tagInput.value.trim().replace(/,$/, "");
        if (v) {
          tagSet.add(v);
          tagInput.value = "";
          renderSelectedTags();
          renderTagPool();
        }
      }
    });

    const anno = document.createElement("textarea");
    anno.className = "eagle-tpl";
    anno.style.fontFamily = "inherit";
    anno.style.minHeight = "50px";
    anno.placeholder = "添加备注（可选）";
    // Preview the automatic note (translation when X is showing one) so the
    // save panel shows exactly what will be stored; the user can still edit it.
    const autoNote = snapshot?.annotation ?? (article ? [annotationTextOf(article, "", targets.length === 1 ? targets[0].sourceStatus : null), derivedSourcesNote(targets.length === 1 ? targets[0].derivedSources : null)].filter(Boolean).join("\n\n") : "");
    const mixedSources = targets.length > 1 && targets.some((target) => target.sourceStatus);
    if (autoNote) anno.value = autoNote;
    card.appendChild(mkField("备注", anno));
    if (mixedSources) card.appendChild(el("div", "eagle-collage-hint", "多来源素材：不编辑默认备注时，将按每项实际原作者分别生成备注；编辑后使用你的自定义备注。"));

    body.appendChild(card);
    panel.appendChild(body);

    const foot = el("div", "eagle-panel-foot");
    const hint = el("div", "hint", "加载中…");
    foot.appendChild(hint);
    const right = el("div", null, "");
    right.style.display = "flex";
    right.style.gap = "10px";
    const cancel = el("button", "eagle-btn ghost", "取消");
    cancel.type = "button";
    const ok = el("button", "eagle-btn primary", "保存");
    ok.type = "button";
    right.appendChild(cancel);
    right.appendChild(ok);
    foot.appendChild(right);
    panel.appendChild(foot);

    mask.appendChild(panel);
    document.body.appendChild(mask);
    mask.setAttribute("aria-labelledby", "eagle-cat-title");
    initDialog(mask, panel, nameInput);

    getFolders().then((raw) => {
      const flat = flattenFolders(raw, 0);
      const last = String(getCfg("lastFolderId") || "");
      if (!authorOption && remember && last && flat.some((f) => f.id === last)) folderValue = last;
      setFolderOptions(flat);
      hint.textContent = flat.length ? flat.length + " 个文件夹" : "未读取到文件夹";
      getTags().then((tags) => {
        tagPoolSource = Array.isArray(tags) ? tags : [];
        suggestedTags = sortedTagNames(tagPoolSource);
        renderPoolHeader();
        renderTagPool();
      });
    });

    function close() {
      mask.remove();
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("click", onDocClick);
      try { if (mask._prevFocus && mask._prevFocus.isConnected) mask._prevFocus.focus({ preventScroll: true }); } catch (e) {}
    }
    mask._eagleClose = close;
    const onKey = dialogKeyHandler(mask, close);
    document.addEventListener("keydown", onKey, true);
    mask.addEventListener("click", (e) => { if (e.target === mask) close(); });
    cancel.addEventListener("click", close);

    ok.addEventListener("click", async () => {
      const extra = {
        folderId: folderValue === AUTO_AUTHOR_FOLDER ? "" : folderValue,
        autoAuthorFolder: folderValue === AUTO_AUTHOR_FOLDER,
        tags: Array.from(tagSet),
        annotation: mixedSources && anno.value.trim() === autoNote.trim() ? undefined : anno.value.trim(),
        name: nameInput.value.trim(),
      };
      if (getCfg("rememberFolder") && !extra.autoAuthorFolder) setCfg("lastFolderId", extra.folderId);
      // Record tag frequency for suggestion ordering; never pre-select them.
      try {
        const usage = Object.assign({}, getCfg("tagUsage") || {});
        for (const t of extra.tags) usage[t] = (Number(usage[t]) || 0) + 1;
        setCfg("tagUsage", usage);
      } catch (e) {}
      close();
      await onConfirm(extra);
    });
  }

  /* =========================== 13. Boot, incremental observation & test seam =========================== */

  let syncTimer = null;
  function scheduleSync() {
    if (syncTimer) return;
    syncTimer = setTimeout(() => {
      syncTimer = null;
      processPendingArticles();
      syncAllButtons();
    }, 350);
  }

  let tickBusy = false;
  async function tickLibraryAndButtons() {
    if (tickBusy) return;
    tickBusy = true;
    try {
      await refreshLibrary(100);
    } catch (e) {}
    tickBusy = false;
    syncAllButtons();
    scheduleLibraryHydration(120);
  }

  let scanTimer = null;
  let scanObserver = null;
  let scanFirstDue = 0;
  let scanFallbackTimer = null;
  let tickTimer = null;
  let barResizeObserver = null;
  const observedBarParents = new Set();
  let scanCount = 0;
  let incrementalScans = 0;
  let lastScanMs = 0;
  const pendingArticles = new Set();
  const MAX_PENDING_ARTICLES = 400;

  function queueArticle(art) {
    if (!art || pendingArticles.has(art)) return;
    if (pendingArticles.size < MAX_PENDING_ARTICLES) pendingArticles.add(art);
  }

  function queueArticleNode(node) {
    if (!node || node.nodeType !== 1) return false;
    let queued = false;
    const candidates = [];
    try {
      if (node.closest('.eagle-bar-wrap,.eagle-panel-mask,.eagle-save-preview,.eagle-media-action')) return false;
      if (node.matches('article,[role="article"]')) candidates.push(node);
      const anc = node.closest && node.closest('article,[role="article"]');
      if (anc) candidates.push(anc);
      for (const el of node.querySelectorAll('article,[role="article"]')) candidates.push(el);
      for (const el of candidates) {
        let root = postRoot(el);
        while (root && isNestedPostRoot(root)) root = postRoot(root.parentElement);
        if (!root) continue;
        const art = root.tagName === "ARTICLE" ? root : (root.querySelector("article") || root);
        if (art && !pendingArticles.has(art) && pendingArticles.size < MAX_PENDING_ARTICLES) {
          pendingArticles.add(art);
          queued = true;
        }
      }
    } catch (e) {}
    return queued;
  }

  function processPendingArticles() {
    if (document.hidden) return;
    const batch = [];
    for (const art of pendingArticles) {
      pendingArticles.delete(art);
      batch.push(art);
      if (batch.length >= 50) break;
    }
    for (const art of batch) {
      if (!art || !art.isConnected) continue;
      injectOneArticle(art);
    }
    incrementalScans++;
    pruneBarObservers();
    if (pendingArticles.size) scheduleMediaScan(0);
  }

  function runMediaScan() {
    if (document.hidden) return;
    const started = performance.now();
    scanPerformance();
    scanScripts();
    scanDomImages();
    injectAll();
    pendingArticles.clear();
    pruneBarObservers();
    scanCount++;
    lastScanMs = Math.round((performance.now() - started) * 100) / 100;
  }

  function scheduleMediaScan(delay) {
    if (document.hidden) return;
    const ms = delay == null ? 220 : delay;
    const now = Date.now();
    if (!scanFirstDue || scanFirstDue <= now) scanFirstDue = now + 1000;
    clearTimeout(scanTimer);
    scanTimer = setTimeout(() => {
      scanTimer = null;
      scanFirstDue = 0;
      if (!document.hidden) processPendingArticles();
    }, Math.max(0, Math.min(ms, scanFirstDue - now)));
  }

  function startRuntimeLoops() {
    if (document.hidden) return;
    if (!scanObserver) {
      try {
        // Trailing debounce with a 1s max wait: bursts are coalesced instead of
        // running one full scan per fixed interval.
        scanObserver = new MutationObserver((records) => {
          let queued = false;
          let removed = false;
          for (const rec of records) {
            if (rec.type === "attributes") {
              if (rec.attributeName === "aria-label" && (!getCfg("hidePromoted") || (!AD_LABELS.has(String(rec.target.getAttribute("aria-label") || "").trim().toLowerCase()) && !rec.target.closest(".eagle-promoted-hidden")))) continue;
              if (queueArticleNode(rec.target)) queued = true; continue;
            }
            if (rec.type === "characterData") { if (getCfg("hidePromoted") && queueArticleNode(rec.target.parentElement)) queued = true; continue; }
            for (const node of rec.addedNodes) if (queueArticleNode(node)) queued = true;
            if (rec.removedNodes.length) { removed = true; if (queueArticleNode(rec.target)) queued = true; }
          }
          if (removed) pruneBarObservers();
          if ((removed || queued) && savePreviewOwnerValid && savePreviewOwner) scheduleSavePreviewPosition();
          if (queued) scheduleMediaScan(220);
        });
        scanObserver.observe(document.documentElement, {
          childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["src", "data-testid", "data-promoted", "data-ad", "aria-label"],
        });
      } catch (e) { scanObserver = null; }
    }
    if (!barResizeObserver && typeof ResizeObserver === "function") {
      try {
        barResizeObserver = new ResizeObserver((entries) => {
          if (document.hidden) return;
          for (const entry of entries) {
            try {
              for (const wrap of entry.target.querySelectorAll(".eagle-bar-wrap")) refreshOneWrap(wrap);
            } catch (e) {}
          }
        });
        observedBarParents.clear();
        for (const wrap of document.querySelectorAll(".eagle-bar-wrap")) observeBarParent(wrap.parentElement);
      } catch (e) { barResizeObserver = null; }
    }
    if (scanFallbackTimer == null) scanFallbackTimer = setInterval(runMediaScan, 12000);
    scheduleLibraryHydration(80);
    if (tickTimer == null) tickTimer = setInterval(() => {
      if (!document.hidden && document.querySelector(".eagle-bar-wrap")) tickLibraryAndButtons().catch(() => {});
    }, 4000);
  }

  function stopRuntimeLoops() {
    clearTimeout(scanTimer);
    scanTimer = null;
    scanFirstDue = 0;
    if (scanFallbackTimer != null) { clearInterval(scanFallbackTimer); scanFallbackTimer = null; }
    if (tickTimer != null) { clearInterval(tickTimer); tickTimer = null; }
    if (library.hydrateTimer != null) {
      try { if (typeof cancelIdleCallback === "function") cancelIdleCallback(library.hydrateTimer); } catch (e) {}
      clearTimeout(library.hydrateTimer);
      library.hydrateTimer = null;
    }
    if (barResizeObserver) { try { barResizeObserver.disconnect(); } catch (e) {} barResizeObserver = null; }
    observedBarParents.clear();
    if (scanObserver) { try { scanObserver.disconnect(); } catch (e) {} scanObserver = null; }
  }

  function observeBarParent(parent) {
    if (!parent || !barResizeObserver || document.hidden || observedBarParents.has(parent)) return;
    try {
      observedBarParents.add(parent);
      barResizeObserver.observe(parent);
    } catch (e) {}
  }

  function pruneBarObservers() {
    if (!barResizeObserver) return;
    for (const parent of Array.from(observedBarParents)) {
      if (parent.isConnected && parent.querySelector(".eagle-bar-wrap")) continue;
      try { barResizeObserver.unobserve(parent); } catch (e) {}
      observedBarParents.delete(parent);
    }
  }

  function boot() {
    log("脚本已加载 v3.7.4");
    injectCSS();
    loadLibraryIndex();
    runMediaScan();
    startRuntimeLoops();
    let resizeTimer = null;
    window.addEventListener("resize", () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        refreshOwnedMetrics();
        if (eagleTipOwner && eagleTipEl) placeTipBubble(eagleTipOwner, eagleTipEl);
        scheduleSavePreviewPosition();
        scheduleCollagePosition();
        scheduleQuotePosition();
      }, 150);
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        startRuntimeLoops();
        runMediaScan();
        refreshOwnedMetrics();
        tickLibraryAndButtons().catch(() => {});
      } else stopRuntimeLoops();
    });
    window.addEventListener("scroll", () => {
      hideButtonTip();
      scheduleSavePreviewPosition();
      scheduleCollagePosition();
      scheduleQuotePosition();
    }, true);
    window.addEventListener("focus", () => {
      if (Date.now() - library.lastRefresh > 1200) tickLibraryAndButtons().catch(() => {});
    });
    document.addEventListener("keydown", handleCollageShortcut, true);
    document.addEventListener("keydown",handleSnapshotShortcut,true);
    document.addEventListener("pointerover",noteSnapshotSelection,true);
    document.addEventListener("focusin",noteSnapshotSelection,true);
    document.addEventListener("pointerover", ev => {
      scheduleNativeTipSample(ev);
      if (collageFab && collageFab.contains(ev.target)) return;
      if (collageHoverArticle && !collageHoverArticle.contains(ev.target)) hideCollageFab();
    }, true);
    document.addEventListener("focusin", scheduleNativeTipSample, true);
    registerMenu();
  }

  // Register Tampermonkey menu entries as a reliable fallback to the action-bar gear.
  function registerMenu() {
    try {
      if (typeof GM_registerMenuCommand !== "function") return;
      GM_registerMenuCommand("Eagle 收藏设置", function () {
        const art = document.querySelector("article");
        openSettingsPanel(art);
      });
      GM_registerMenuCommand("保存当前帖子到 Eagle", function () {
        const art = document.querySelector("article");
        if (!art) return;
        const w = ownedWrap(art);
        const btn = w && w.querySelector(".eagle-bar-btn:not(.eagle-gear)");
        if (btn) btn.click();
      });
      GM_registerMenuCommand("保存选中帖子可见内容快照（Alt+Shift+S）",()=>saveVisibleSnapshot(snapshotTarget()).catch(e=>log("快照失败",e?.message)));
      GM_registerMenuCommand("拼接当前帖子图片（Alt+Shift+G）", function () {
        const art = currentCollageTarget();
        if (art) openCollagePreview(art);
      });
    } catch (e) {}
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();

  // The offline browser fixtures deliberately load this file by file://. Do
  // not place a privileged Eagle proxy or private index/config on live X pages.
  const offlineFixture = typeof location !== "undefined" && location.protocol === "file:" && /\/tests\/browser-[a-z-]+\.html$/i.test(location.pathname);
  if (offlineFixture) window.__eagleMedia = {
    videos: () => Array.from(mediaIdToUrl.entries()),
    images: () => Array.from(imageUrlSet),
    perfStats: () => ({
      scans: scanCount, incrementalScans: incrementalScans, lastScanMs: lastScanMs, pendingArticles: pendingArticles.size,
      videoCache: mediaIdToUrl.size, imageCache: imageUrlSet.size, perfCache: seenPerf.size,
      observerActive: !!scanObserver,
      libraryPages: library.nextPage, libraryLoaded: library.loaded, libraryHasMore: library.hasMore,
      libraryComplete: !!(library.loaded && !library.hasMore && !library.loading && !library.loadingMore),
      libraryIndexed: library.items.size, activeBarObservers: observedBarParents.size,
    }),
    netStats: () => Object.assign({}, netStats),
    netHooked: () => {
      try {
        return {
          page: !!(pageWin && pageWin.__eagleMediaNetHooked_v330),
          window: !!(typeof window !== "undefined" && window.__eagleMediaNetHooked_v330),
          sameWindow: pageWin === window,
        };
      } catch (e) { return null; }
    },
    targets: (a) => collectTargets(a || document.querySelector("article")),
    media: (a) => collectMedia(a || document.querySelector("article")),
    statusInfo: (a) => getStatusInfo(a || document.querySelector("article")),
    meta: (a, u) => metaForArticle(a || document.querySelector("article"), u || ""),
    toOriginalImage,
    idOf: mediaIdOf,
    rescan: () => { scanScripts(); scanPerformance(); scanDomImages(); injectAll(); },
    save: (u, extra) => {
      const a = document.querySelector("article");
      return saveToEagle(u, buildName(a, u), extra, a);
    },
    saved: () => Array.from(library.items.values()),
    libraryStats: () => ({
      loaded: library.loaded,
      items: library.items.size,
      mediaKeys: library.mediaItems.size,
      names: library.nameItems.size,
      statuses: library.status.size,
      lastRefresh: library.lastRefresh,
    }),
    refreshLibrary: (limit) => refreshLibrary(limit || 100),
    tick: () => tickLibraryAndButtons(),
    setAsk: (v) => setCfg("askCategory", !!v),
    getAsk: () => getCfg("askCategory"),
    cfg: () => Object.fromEntries(Object.keys(DEFAULTS).map((k) => [k, getCfg(k)])),
    openSettings: () => openSettingsPanel(document.querySelector("article")),
    saveSnapshot: article=>saveVisibleSnapshot(article),quarter:publicationQuarter,authorGroup:authorInitialGroup,sortedFolders: list=>flattenFolders(list,0,true),
    openCollage: (a) => openCollagePreview(a || document.querySelector("article")),
    collageModels: (a) => collageModelsForArticle(a || document.querySelector("article")),
    openCategory: (a) => {
      const art = a || document.querySelector("article");
      const media = collectMedia(art);
      return openCategoryPanel(media.targets, art, async () => {});
    },
    // Test hook: shorten confirmation timeouts to avoid 45 second waits.
    setConfirmTimeout: (ms, intervalMs) => {
      if (ms) CONFIRM_TIMEOUT_MS = ms;
      if (intervalMs) CONFIRM_INTERVAL_MS = intervalMs;
    },
    reloadLibrary: () => {
      invalidateLibraryIndex();
      return loadLibraryIndex();
    },
    // Diagnostics: snapshot key state for missing panels or buttons.
    diag: () => {
      const articles = Array.from(document.querySelectorAll("article"));
      const withMedia = articles.filter((a) => {
        try { return !!a.querySelector("video") || !!a.querySelector('img[src*="pbs.twimg.com/media/"]'); } catch (e) { return false; }
      });
      const styleEl = document.getElementById("eagle-save-style");
      const mask = document.getElementById("eagle-panel-mask");
      const gear = document.querySelector(".eagle-gear");
      let gearInfo = null;
      if (gear) {
        const r = gear.getBoundingClientRect();
        const cs = getComputedStyle(gear);
        gearInfo = {
          rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
          display: cs.display, visibility: cs.visibility, opacity: cs.opacity,
          parentClass: gear.parentElement && gear.parentElement.className,
        };
      }
      return {
        // Read the real version from GM_info instead of hardcoding a stale one.
        version: (function () {
          try {
            if (typeof GM_info !== "undefined" && GM_info && GM_info.script && GM_info.script.version) {
              return GM_info.script.version;
            }
          } catch (e) {}
          return "unknown";
        })(),
        url: location.href,
        styleInjected: !!styleEl,
        styleLength: styleEl ? styleEl.textContent.length : 0,
        articles: articles.length,
        articlesWithMedia: withMedia.length,
        barWraps: document.querySelectorAll(".eagle-bar-wrap").length,
        waitingButtons: document.querySelectorAll(".eagle-bar-btn.eagle-waiting").length,
        savedButtons: document.querySelectorAll(".eagle-bar-btn.eagle-saved").length,
        library: {
          loaded: library.loaded, items: library.items.size, statuses: library.status.size,
          names: library.nameItems.size, mediaKeys: library.mediaItems.size,
        },
        gearFound: !!gear,
        gear: gearInfo,
        panelOpen: !!mask,
        panelZ: mask ? getComputedStyle(mask).zIndex : null,
        cfg: Object.fromEntries(Object.keys(DEFAULTS).map((k) => [k, getCfg(k)])),
      };
    },
  };
})();
