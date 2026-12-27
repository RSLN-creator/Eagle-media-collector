/* MV3 private session journal. A restarted worker must not grant a new
 * folder-create lock whose previous owner could have written without receipt.
 * No timer/heartbeat keeps the worker alive. Active marks are cleared only
 * after a verified successful release. Non-browser-restart state only. */
"use strict";
class EagleEdgeArchiveJournal{
  constructor(storage){
    this.storage=storage;this.keys=null;
    this.tail=storage.get("eagleArchiveActiveV1").then(data=>{
      const saved=data.eagleArchiveActiveV1??[];
      if(!Array.isArray(saved)||saved.length>128||saved.some(k=>typeof k!=="string"||!k||k.length>4096))throw Error("Invalid archive journal");
      this.keys=new Set(saved);
    });
    this.tail.catch(()=>{});
  }
  update(fn){
    const task=this.tail.then(async()=>{
      if(!this.keys)throw Error("Archive journal unavailable");
      const next=new Set(this.keys);fn(next);
      try{await this.storage.set({eagleArchiveActiveV1:[...next]});}catch(error){this.keys=null;throw error;}this.keys=next;
    });
    // A failed write must not silently become a clean reservation state.
    this.tail=task.catch(()=>{});return task;
  }
  reserve(key){return this.update(next=>{
    if(next.has(key)||next.size>=128)throw Error("Previous archive operation uncertain");
    next.add(key);
  });}
  release(key){return this.update(next=>{
    if(!next.has(key))throw Error("Archive journal lost");
    next.delete(key);
  });}
}
if(typeof module!=="undefined")module.exports=EagleEdgeArchiveJournal;
