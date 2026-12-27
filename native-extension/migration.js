/* Strict settings import from a user-selected, local JSON object. */
"use strict";
const EagleMigration=(()=>{
  const bools=new Set(["showNativeScreenshotIcon","catchVideo","catchImage","catchQuoteImage","askCategory","rememberFolder","autoOpen","likeOnSave","preventResave","originalAndTranslation","darkMode","hidePromoted","authorTag","authorFolderEnabled","authorGroupEnabled","authorQuarterEnabled"]);
  const strings=new Set(["authorRootId","nameTemplate","lastFolderId","lastTags"]);
  const keys=new Set([...bools,...strings,"notificationMode","actionLanguage","tagUsage","hiddenTags","assetReceipts","snapshotReceiptIds"]);
  const short=(v,n=256)=>typeof v==="string"&&v.length<=n;
  function validate(input){
    if(!input||typeof input!=="object"||Array.isArray(input))throw Error("Expected a settings object.");
    if(input.schema!==undefined&&input.schema!==1)throw Error("Unknown settings export schema.");
    const values=input.schema===1?input.values:input;
    if(!values||typeof values!=="object"||Array.isArray(values))throw Error("Invalid settings values.");
    const out=Object.create(null);
    for(const k of Object.keys(values)){
      if(!keys.has(k))continue;
      const v=values[k];
      let valid=false;
      if(bools.has(k))valid=typeof v==="boolean";
      else if(strings.has(k))valid=short(v,k==="nameTemplate"?4096:1024);
      else if(k==="notificationMode")valid=["custom","official","both",false].includes(v);
      else if(k==="actionLanguage")valid=["zh-CN","en"].includes(v);
      else if(k==="hiddenTags")valid=Array.isArray(v)&&v.length<=1000&&v.every(t=>short(t));
      else if(k==="tagUsage")valid=v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length<=1000&&Object.entries(v).every(([tag,count])=>short(tag)&&Number.isFinite(count)&&count>=0&&count<=1e6);
      else if(k==="snapshotReceiptIds")valid=Array.isArray(v)&&v.length<=1000&&v.every(r=>Array.isArray(r)&&r.length===2&&short(r[0],2048)&&short(r[1],100)&&/^\d+$/.test(r[1]));
      else if(k==="assetReceipts")valid=Array.isArray(v)&&v.length<=2000&&v.every(r=>Array.isArray(r)&&r.length===2&&short(r[0],2048)&&r[1]&&typeof r[1]==="object"&&
        short(r[1].itemId,128)&&short(r[1].sourceStatusId,100)&&/^\d+$/.test(r[1].sourceStatusId)&&["image","video"].includes(r[1].type)&&r[1].bindingVersion===2&&
        (r[1].libraryIdentity===null||short(r[1].libraryIdentity,2048))&&(r[1].sessionEpoch===null||short(r[1].sessionEpoch,2048))&&
        Object.keys(r[1]).every(k=>["itemId","sourceStatusId","type","bindingVersion","libraryIdentity","sessionEpoch"].includes(k)));
      if(!valid)throw Error("Invalid value for "+k);
      out[k]=v;
    }
    if(!Object.keys(out).length)throw Error("No recognized collector configuration.");
    return out;
  }
  return Object.freeze({validate,keys});
})();
if(typeof module!=="undefined")module.exports=EagleMigration;
