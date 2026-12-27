/* Durable native-PNG receipt journal, background only. Storage is never
 * exposed to an embedded settings frame or the X DOM. Writes are serialized
 * across tabs (including service-worker restarts). */
"use strict";
class EagleSnapshotJournal {
  constructor(storage,now=()=>Date.now()){this.storage=storage;this.now=now;this.tail=Promise.resolve();}
  change(message,sender){
    const work=this.tail.then(()=>this.apply(message,sender));this.tail=work.catch(()=>{});return work;
  }
  async apply(m,s){
    const key=m?.key,token=m?.token,id=m?.itemId;
    if(typeof key!=="string"||!/^[a-f0-9]{64}:\d{1,30}:native-png$/.test(key)||
       typeof token!=="string"||!/^[a-f0-9-]{36}$/i.test(token)||!Number.isInteger(s?.tab?.id)||typeof s.documentId!=="string"||!s.documentId)return {ok:false};
    const data=await this.storage.get("nativeScreenshotReceiptsV1"),rows=data.nativeScreenshotReceiptsV1||{};
    if(typeof rows!=="object"||Array.isArray(rows))return {ok:false};
    let prev=rows[key],now=this.now();
    if(prev?.state==="reserved"&&now-prev.at>180000)prev=null; // no write before durable writing marker
    const own=prev?.token===token&&prev.ownerTab===s.tab.id&&prev.ownerDocument===s.documentId;
    let next;
    switch(m.op){
      case "reserve":
        if(prev&&["confirmed","reserved","writing","unknown"].includes(prev.state))return {ok:false,state:prev.state};
        // Keep every ambiguous/active transaction; do not evict and permit a duplicate.
        if(!prev&&Object.keys(rows).length>=20000){const disposable=Object.entries(rows).filter(([,r])=>r.state==="failed").sort((a,b)=>a[1].at-b[1].at)[0];if(!disposable)return {ok:false,state:"full"};delete rows[disposable[0]];}
        next={state:"reserved",token,at:now,ownerTab:s.tab.id,ownerDocument:s.documentId};break;
      case "writing":if(!own||prev.state!=="reserved")return {ok:false};next={...prev,state:"writing",at:now};break;
      case "failed":if(!own||prev.state!=="reserved")return {ok:false};next={state:"failed",token,at:now};break;
      case "not-sent":if(!own||prev.state!=="writing")return {ok:false};next={state:"failed",token,at:now};break;
      case "unknown":if(!own||prev.state!=="writing")return {ok:false};next={state:"unknown",token,at:now};break;
      case "confirmed":if(!own||prev.state!=="writing"||typeof id!=="string"||!id||id.length>128)return {ok:false};next={state:"confirmed",token,itemId:id,at:now};break;
      case "observed":
        if(typeof id!=="string"||!id||id.length>128)return {ok:false};
        if(prev&&["reserved","writing"].includes(prev.state))return {ok:false,state:prev.state};
        if(prev?.state==="confirmed"&&prev.itemId===id)return {ok:true,state:"confirmed"};
        if(!prev&&Object.keys(rows).length>=20000)return {ok:false,state:"full"};
        next={state:"confirmed",token,itemId:id,at:now};break;
      case "deleted":
        if(prev?.state!=="confirmed"||prev.token!==token||prev.itemId!==id)return {ok:false};
        delete rows[key];await this.storage.set({nativeScreenshotReceiptsV1:rows});return {ok:true,state:"deleted"};
      default:return {ok:false};
    }
    rows[key]=next;await this.storage.set({nativeScreenshotReceiptsV1:rows});return {ok:true,state:next.state};
  }
}
if(typeof module!=="undefined")module.exports=EagleSnapshotJournal;
