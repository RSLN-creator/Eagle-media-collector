/* Extension-private cross-tab archive coordinator (no page Web Locks). */
"use strict";
class EagleArchiveLocks {
  constructor(validate,{limit=64}={}){
    this.validate=validate;this.limit=limit;this.count=0;this.entries=new Map();this.blocked=new Set();
  }
  attach(port){
    let job=null,closed=false;
    const post=m=>{if(closed)return false;try{port.postMessage(m);return true;}catch{return false;}};
    const fail=text=>post({kind:"error",error:text});
    const drop=()=>{
      if(!job)return;
      const entry=this.entries.get(job.key);
      if(!entry){job=null;return;}
      if(entry.active===job){
        entry.active=null;this.count--;this.ambiguous(job.key,entry);
      }else{
        const i=entry.queue.indexOf(job);if(i>=0){entry.queue.splice(i,1);this.count--;}
        if(!entry.active&&!entry.queue.length)this.entries.delete(job.key);
      }
      job=null;
    };
    port.onDisconnect.addListener(()=>{closed=true;drop();});
    port.onMessage.addListener(message=>{
      if(closed)return;
      if(message.kind==="acquire"){
        if(job){fail("重复归档锁请求");return;}
        let key;try{key=this.validate(message.key);}catch{fail("自动归档身份无效");return;}
        if(this.blocked.has(key)){fail("上次目录创建未确认，请检查 Eagle 目录后重新加载扩展；未重试创建");return;}
        if(this.count>=this.limit){fail("自动归档排队繁忙，请稍后重试");return;}
        let entry=this.entries.get(key);
        if(!entry){entry={active:null,queue:[]};this.entries.set(key,entry);}
        job={key,post};this.count++;entry.queue.push(job);this.advance(key,entry);
      }else if(message.kind==="release"){
        if(!job)return;
        const entry=this.entries.get(job.key);
        if(!entry||entry.active!==job){fail("归档锁不属于此操作");return;}
        const key=job.key;entry.active=null;job=null;this.count--;
        post({kind:"released"});
        // Error/disconnect may follow an accepted create with a lost receipt.
        // Refuse queued/automatic retries rather than silently create duplicates.
        if(message.success!==true){this.ambiguous(key,entry);return;}
        this.advance(key,entry);
      }
    });
  }
  ambiguous(key,entry){
    this.blocked.add(key);
    for(const waiting of entry.queue){this.count--;waiting.post({kind:"error",error:"上一个归档请求未确认；请检查 Eagle 目录后重新加载扩展，未重复创建"});}
    entry.queue=[];this.entries.delete(key);
  }
  advance(key,entry){
    if(entry.active)return;
    if(!entry.queue.length){this.entries.delete(key);return;}
    const job=entry.queue.shift();entry.active=job;
    if(!job.post({kind:"granted"})){entry.active=null;this.count--;this.ambiguous(key,entry);}
  }
}
if(typeof module!=="undefined")module.exports=EagleArchiveLocks;
