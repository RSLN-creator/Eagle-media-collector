  // Wake only active confirmations, using a fresh recent-library response
  // from an already-running refresh. No background timer or extra HTTP call.
  const nativeReceiptWaiters=new Set();
  let nativeReceiptClaimsEpoch=null;
  const nativeReceiptClaims=new Map();
  function nativePublishRecent(items,epoch){
    if(!library.recentValid||epoch!==library.epoch||!Array.isArray(items))return;
    const recent=items.slice(0,100);
    for(const wake of [...nativeReceiptWaiters])wake(recent,epoch);
  }
  function nativeAwaitRecent(epoch,wait){
    return new Promise(resolve=>{
      let timer;
      function finish(value){nativeReceiptWaiters.delete(wake);clearTimeout(timer);resolve(value);}
      function wake(items,observedEpoch){if(observedEpoch===epoch)finish(items);}
      nativeReceiptWaiters.add(wake);
      timer=setTimeout(()=>finish(null),Math.max(0,wait));
    });
  }
  function nativeReceiptClaimsForCurrentEpoch(){
    if(nativeReceiptClaimsEpoch!==library.epoch){
      nativeReceiptClaims.clear();nativeReceiptClaimsEpoch=library.epoch;
    }
    return nativeReceiptClaims;
  }
  function nativeReceiptClaimed(key){return nativeReceiptClaimsForCurrentEpoch().has(key);}
  function nativeRecordReceiptClaim(key){
    const claims=nativeReceiptClaimsForCurrentEpoch();
    claims.set(key,true);
    while(claims.size>4096)claims.delete(claims.keys().next().value);
  }
  // A synchronous pass may confirm dozens of assets. Keep each exact
  // binding immediately in the existing live Map; serialize its final state
  // once in the same event-loop turn, rather than clone/write all 2000 cached
  // bindings for every claim. Separate turns still flush independently.
  let nativeReceiptStorageQueued=false;
  function nativeScheduleReceiptStorage(map){
    if(nativeReceiptStorageQueued)return;
    nativeReceiptStorageQueued=true;
    queueMicrotask(()=>{
      nativeReceiptStorageQueued=false;
      setCfg("assetReceipts",Array.from(map.entries()));
    });
  }
