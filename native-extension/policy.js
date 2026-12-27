/* Shared pure boundary validation; no DOM, storage, or network. */
"use strict";
const EaglePolicy = (() => {
  const PAGE_HOSTS = new Set(["x.com","twitter.com","fixupx.com","fxtwitter.com","vxtwitter.com"]);
  const API_ORIGIN = "http://localhost:41595";
  const FIXTURE_ORIGIN = ""; // explicitly replaced only in an isolated test build
  const REQUEST_LIMIT = 96 * 1024 * 1024;
  const RESPONSE_LIMIT = 32 * 1024 * 1024;
  const parse = value => { try { return new URL(value); } catch { return null; } };
  const permittedPage = value => {
    const u = parse(value);
    return !!u && (u.protocol === "https:" && PAGE_HOSTS.has(u.hostname) && !u.port && !u.username && !u.password || FIXTURE_ORIGIN && u.origin === FIXTURE_ORIGIN);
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
    if (u.origin === "https://pbs.twimg.com" && method === "GET" && media(u.href) && spec.responseType === "arraybuffer" && spec.data == null) {
      return {url:u.href,method,timeout,binary:true,body:undefined};
    }
    if (u.origin !== API_ORIGIN) throw Error("Blocked destination");
    const keys = [...u.searchParams.keys()];
    if (method === "GET") {
      if (spec.data != null || spec.responseType === "arraybuffer") throw Error("Invalid read");
      const fixed = ["/api/v2/library/info","/api/library/info","/api/folder/list","/api/tag/list"].includes(u.pathname) && !keys.length;
      const single = u.pathname === "/api/item/info" && keys.length === 1 && keys[0] === "id" && nonempty(u.searchParams.get("id"),128);
      const list = u.pathname === "/api/item/list" && keys.length === 3 && new Set(keys).size === 3 &&
        keys.every(x=>["limit","offset","orderBy"].includes(x)) && /^\d+$/.test(u.searchParams.get("limit")||"") &&
        Number(u.searchParams.get("limit"))>=1 && Number(u.searchParams.get("limit"))<=10000 &&
        /^\d+$/.test(u.searchParams.get("offset")||"") && u.searchParams.get("orderBy")==="CREATEDATE";
      if (!fixed && !single && !list) throw Error("Blocked read endpoint");
      return {url:u.href,method,timeout,binary:false,body:undefined};
    }
    if (keys.length || !small(spec.data,REQUEST_LIMIT) || spec.responseType === "arraybuffer") throw Error("Invalid write");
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
      visualScale!==1||Math.abs(visualX)>.01||Math.abs(visualY)>.01||scale<1||scale>4)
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
  function pngDimensions(data) {
    if (!png(data)) throw Error("Native PNG unavailable");
    const prefix = atob(data.slice("data:image/png;base64,".length, "data:image/png;base64,".length+32));
    const n = offset => Array.from(prefix.slice(offset,offset+4)).reduce((value,ch)=>value*256+ch.charCodeAt(0),0);
    if(prefix.slice(12,16)!=="IHDR")throw Error("Invalid PNG header");
    return [n(16),n(20)];
  }
  function checkImage(data,capture) {
    const [w,h]=pngDimensions(data);
    if(Math.abs(w-capture.rect.width*capture.scale)>1||Math.abs(h-capture.rect.height*capture.scale)>1)
      throw Error("Browser did not return the requested native region.");
    return true;
  }
  return Object.freeze({PAGE_HOSTS,API_ORIGIN,FIXTURE_ORIGIN,permittedPage,request,media,source,geometry,checkImage,lockKey,RESPONSE_LIMIT});
})();
if(typeof module!=="undefined")module.exports=EaglePolicy;
