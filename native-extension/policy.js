/* Shared pure boundary validation; no DOM, storage, or network. */
"use strict";
const EaglePolicy = (() => {
  const PAGE_HOSTS = new Set(["x.com","twitter.com","fixupx.com","fxtwitter.com","vxtwitter.com"]);
  const API_ORIGIN = "http://localhost:41595";
  const FIXTURE_ORIGIN = ""; // explicitly replaced only in an isolated test build
  const REQUEST_LIMIT = 96 * 1024 * 1024;
  const RESPONSE_LIMIT = 32 * 1024 * 1024;
  const BLOB_RESPONSE_LIMIT=128*1024*1024,BLOB_CHUNK_BYTES=1024*1024;
  const parse = value => { try { return new URL(value); } catch { return null; } };
  const permittedPage = value => {
    const u = parse(value);
    return !!u && (u.protocol === "https:" && PAGE_HOSTS.has(u.hostname) && !u.port && !u.username && !u.password || FIXTURE_ORIGIN && u.origin === FIXTURE_ORIGIN);
  };
  // Browser's optional all-sites capture permission is used only for an
  // actual X origin and never widens our page/media/API request allowlists.
  const directCapturePage = value => {
    const u=parse(value);
    return !!u&&!u.username&&!u.password&&((u.origin==="https://x.com"||u.origin==="https://twitter.com")||FIXTURE_ORIGIN&&u.origin===FIXTURE_ORIGIN);
  };
  const source = value => {
    const u = parse(value);
    return !!u && u.origin === "https://x.com" && !u.username && !u.password && !u.search && !u.hash &&
      /^\/(?:[A-Za-z0-9_]+|i\/web)\/status\/[0-9]+(?:\/(?:photo|video)\/[1-9]\d*)?$/.test(u.pathname);
  };
  const media = value => {
    const u = parse(value);
    return !!u && u.protocol === "https:" && !u.port && !u.username && !u.password &&
      (u.hostname === "pbs.twimg.com" && /^\/(?:media|card_img|(?:ext_tw_video|tweet_video|amplify_video)_thumb)\//.test(u.pathname) ||
       u.hostname === "video.twimg.com" && /^\/(?:ext_tw_video|tweet_video|amplify_video)\//.test(u.pathname));
  };
  const png = value => typeof value === "string" && value.length <= REQUEST_LIMIT &&
    /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/=]+$/.test(value);
  const objectKeys = (o, keys) => !!o && typeof o === "object" && !Array.isArray(o) && Object.keys(o).every(k => keys.includes(k));
  const small = (v, max=256) => typeof v === "string" && v.length <= max;
  const nonempty = (v,max=256) => small(v,max) && v.length > 0;
  function request(spec) {
    if (!spec || typeof spec !== "object" || !small(spec.url,2048) || !["GET","POST"].includes(spec.method)) throw Error("Unsupported request");
    const u = parse(spec.url), method = spec.method;
    if (!u || u.username || u.password || u.hash) throw Error("Invalid URL");
    const timeout = Math.max(100, Math.min(60000, Number(spec.timeout)||30000));
    if (u.origin === "https://pbs.twimg.com" && method === "GET" && media(u.href) && ["arraybuffer","blob"].includes(spec.responseType) && spec.data == null) {
      return {url:u.href,method,timeout,binary:true,blob:spec.responseType==="blob",body:undefined};
    }
    if (u.origin !== API_ORIGIN) throw Error("Blocked destination");
    const keys = [...u.searchParams.keys()];
    if (method === "GET") {
      if (spec.data != null || ["arraybuffer","blob"].includes(spec.responseType)) throw Error("Invalid read");
      const fixed = ["/api/v2/library/info","/api/library/info","/api/folder/list","/api/tag/list"].includes(u.pathname) && !keys.length;
      const single = u.pathname === "/api/item/info" && keys.length === 1 && keys[0] === "id" && nonempty(u.searchParams.get("id"),128);
      const list = u.pathname === "/api/item/list" && keys.length === 3 && new Set(keys).size === 3 &&
        keys.every(x=>["limit","offset","orderBy"].includes(x)) && /^\d+$/.test(u.searchParams.get("limit")||"") &&
        Number(u.searchParams.get("limit"))>=1 && Number(u.searchParams.get("limit"))<=10000 &&
        /^\d+$/.test(u.searchParams.get("offset")||"") && u.searchParams.get("orderBy")==="CREATEDATE";
      // Narrow V2 receipt reads only: exact canonical X media URL bounded
      // to 20 entries, or one verified item ID with a fixed field projection.
      const v2=u.pathname==="/api/v2/item/get"&&new Set(keys).size===keys.length&&u.searchParams.get("offset")==="0"&&(
        keys.length===3&&keys.every(k=>["url","limit","offset"].includes(k))&&u.searchParams.get("limit")==="20"&&
          source(u.searchParams.get("url"))&&/\/(?:photo|video)\/[1-9]\d*$/.test(u.searchParams.get("url")||"")||
        keys.length===4&&keys.every(k=>["id","fields","limit","offset"].includes(k))&&u.searchParams.get("limit")==="1"&&
          nonempty(u.searchParams.get("id"),128)&&u.searchParams.get("fields")==="id,name,url,ext,isDeleted");
      if (!fixed && !single && !list && !v2) throw Error("Blocked read endpoint");
      return {url:u.href,method,timeout,binary:false,body:undefined};
    }
    if (keys.length || !small(spec.data,REQUEST_LIMIT) || ["arraybuffer","blob"].includes(spec.responseType)) throw Error("Invalid write");
    let body;
    try { body = JSON.parse(spec.data); } catch { throw Error("Invalid JSON"); }
    if (u.pathname === "/api/folder/create") {
      if (!objectKeys(body,["folderName","parent"]) || !nonempty(body.folderName,256) || !nonempty(body.parent,128))
        throw Error("Invalid folder request");
    } else if (u.pathname === "/api/item/addFromURL") {
      if (!objectKeys(body,["url","name","notification","website","folderId","tags","annotation"]) ||
        !(typeof body.url==="string" && (media(body.url)||png(body.url))) ||
        !nonempty(body.name,256) || typeof body.notification !== "boolean" ||
        (body.website !== undefined && !source(body.website)) ||
        (body.folderId !== undefined && !small(body.folderId,128)) ||
        (body.annotation !== undefined && !small(body.annotation,1024*1024)) ||
        (body.tags !== undefined && (!Array.isArray(body.tags)||body.tags.length>1000||!body.tags.every(t=>nonempty(t,256)))))
        throw Error("Invalid import request");
    } else throw Error("Blocked write endpoint");
    return {url:u.href,method,timeout,binary:false,body:spec.data};
  }
  function geometry({left,top,right,bottom,scrollX,scrollY,viewportWidth,viewportHeight,documentHeight=viewportHeight+scrollY,allowBelow=false,scale,visualScale=1,visualX=0,visualY=0}) {
    if (![left,top,right,bottom,scrollX,scrollY,viewportWidth,viewportHeight,documentHeight,scale,visualScale,visualX,visualY].every(Number.isFinite) ||
      visualScale!==1||Math.abs(visualX)>.01||Math.abs(visualY)>.01||scale<.5||scale>4)
      throw Error("当前页面缩放不支持截图，请恢复正常缩放");
    if(left<0||top<0||right>viewportWidth||right<=left||bottom<=top||top>=viewportHeight-32||
       (!allowBelow&&bottom>viewportHeight)||bottom+scrollY>documentHeight+.1||top+scrollY<0)
      throw Error("请将原帖顶部与完整宽度移到屏幕内，再直接截图");
    const x=Math.ceil(left+scrollX),y=Math.ceil(top+scrollY),width=Math.floor(right+scrollX)-x,height=Math.floor(bottom+scrollY)-y;
    if(width<32||height<32||width*height*scale*scale>16e6||Math.max(width,height)*scale>8192) throw Error("原帖过大，超出原生截图限制");
    return {rect:{x,y,width,height},scale};
  }
  function lockKey(value){
    if(!Array.isArray(value)||value.length!==4||!["author","archive","grouped"].includes(value[0])||
      typeof value[1]!=="string"||value[1].length>2048||!nonempty(value[2],128)||!nonempty(value[3],256))
      throw Error("Invalid archive lock identity");
    return JSON.stringify(value);
  }
  // Firefox/Zen drawSnapshot applies the tab's full page zoom to the
  // provided scale. The page DPR already includes that zoom. Request the
  // native device-scale factor, but verify the original measured CSS-DPR
  // output, not the compensated API argument.
  function captureOptions(capture,zoom){
    if(!capture?.rect||!Number.isFinite(capture.scale)||capture.scale<.5||capture.scale>4||
      !Number.isFinite(zoom)||zoom<.3||zoom>5)throw Error("无法核实浏览器截图比例，请恢复正常缩放后重试");
    const scale=capture.scale/zoom;
    if(scale<.25||scale>8)throw Error("当前设备与页面缩放比例超出截图范围，请恢复正常缩放");
    return {format:"png",rect:capture.rect,scale};
  }
  function pngDimensions(data) {
    if (!png(data)) throw Error("浏览器没有返回有效原帖 PNG，未保存");
    const prefix = atob(data.slice("data:image/png;base64,".length, "data:image/png;base64,".length+32));
    const n = offset => Array.from(prefix.slice(offset,offset+4)).reduce((value,ch)=>value*256+ch.charCodeAt(0),0);
    if(prefix.slice(12,16)!=="IHDR")throw Error("浏览器返回的截图格式无效，未保存");
    return [n(16),n(20)];
  }
  function edgeCrop(capture,width,height){
    const v=capture?.viewport,r=capture?.rect,scale=capture?.scale;
    if(!v||!r||![v.width,v.height,v.clientWidth,v.clientHeight,v.scrollX,v.scrollY,r.x,r.y,r.width,r.height,scale,width,height].every(Number.isFinite)||
       !Number.isInteger(width)||!Number.isInteger(height)||width<=0||height<=0||width*height>32e6||Math.max(width,height)>8192||scale<.5||scale>4||
       v.clientWidth>v.width||v.clientHeight>v.height||v.clientWidth<=0||v.clientHeight<=0||
       Math.abs(width-v.width*scale)>1||Math.abs(height-v.height*scale)>1||
       r.x<v.scrollX||r.y<v.scrollY||r.x+r.width>v.scrollX+v.clientWidth||r.y+r.height>v.scrollY+v.clientHeight)
      throw Error("Edge 原帖超出当前可见屏幕或像素尺寸无法核实，请完整显示原帖后截图");
    const x=Math.ceil((r.x-v.scrollX)*scale),y=Math.ceil((r.y-v.scrollY)*scale);
    const right=Math.floor((r.x+r.width-v.scrollX)*scale),bottom=Math.floor((r.y+r.height-v.scrollY)*scale);
    if(x<0||y<0||right>width||bottom>height||right<=x||bottom<=y||(right-x)*(bottom-y)>16e6)
      throw Error("Edge 截图裁剪范围无法核实，未保存");
    return {x,y,width:right-x,height:bottom-y};
  }
  function checkImage(data,capture) {
    const [w,h]=pngDimensions(data);
    if(capture.viewport){
      const crop=edgeCrop(capture,Math.round(capture.viewport.width*capture.scale),Math.round(capture.viewport.height*capture.scale));
      if(w!==crop.width||h!==crop.height)throw Error("Edge 原帖裁剪像素尺寸不匹配，未保存");
      return true;
    }
    const expectedW=capture.rect.width*capture.scale,expectedH=capture.rect.height*capture.scale;
    // One device pixel accommodates only the browser's integer raster rounding.
    // Never accept a different viewport, clipped card or changed zoom.
    if(Math.abs(w-expectedW)>1||Math.abs(h-expectedH)>1)
      throw Error("原帖截图尺寸不符（预期约 "+Math.round(expectedW)+"×"+Math.round(expectedH)+"，实际 "+w+"×"+h+"），未保存。请恢复浏览器缩放到 100% 后重试。");
    return true;
  }
  return Object.freeze({PAGE_HOSTS,API_ORIGIN,FIXTURE_ORIGIN,permittedPage,directCapturePage,request,media,source,geometry,captureOptions,edgeCrop,pngDimensions,checkImage,lockKey,REQUEST_LIMIT,RESPONSE_LIMIT,BLOB_RESPONSE_LIMIT,BLOB_CHUNK_BYTES});
})();
if(typeof module!=="undefined")module.exports=EaglePolicy;
