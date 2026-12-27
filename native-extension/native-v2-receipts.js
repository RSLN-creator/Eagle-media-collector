  // V1 remains the only write path. The installed Eagle's V2 URL filter
  // works without field projection (projection can fail or be ignored).
  // Read a complete bounded exact-source set, strip record contents locally,
  // and never trust an acceptance response, an old ID, or an ambiguous row.
  const NATIVE_V2_RECEIPT_LIMIT=20;
  let nativeV2UnavailableEpoch=null;
  function nativeV2Rows(response,limit){
    const data=response?.data;
    if(response?.status!=="success"||!Array.isArray(data?.data)||
       !Number.isSafeInteger(data.total)||data.total<0||data.total!==data.data.length||data.total>limit)return null;
    const ids=new Set(),rows=[];
    for(const r of data.data){
      if(typeof r?.id!=="string"||!r.id||r.id.length>128||ids.has(r.id)||
         typeof r.name!=="string"||typeof r.url!=="string"||typeof r.ext!=="string"||
         typeof r.isDeleted!=="boolean")return null;
      ids.add(r.id);rows.push({id:r.id,name:r.name,url:r.url,ext:r.ext,isDeleted:r.isDeleted});
    }
    return rows;
  }
  function nativeV2LibraryMatches(exact){
    return library.identityMode==="v2"&&!!library.identity&&library.identity===exact.identity&&library.epoch===exact.epoch;
  }
  async function nativeV2URLRows(exact){
    const response=await apiGet("/api/v2/item/get?url="+encodeURIComponent(exact.url)+"&limit="+NATIVE_V2_RECEIPT_LIMIT+"&offset=0",2000);
    const rows=nativeV2Rows(response,NATIVE_V2_RECEIPT_LIMIT);
    return rows&&rows.every(r=>r.url===exact.url)?rows:null;
  }
  async function nativePrepareExactReceipt(plans,status,excludedKeys,epoch){
    if(!excludedKeys||plans.length!==1||nativeV2UnavailableEpoch===epoch||library.identityMode!=="v2"||!library.identity||library.epoch!==epoch)return;
    const plan=plans[0],source=plan.sourceStatus||status;
    const url=mediaWebsite(source,plan,false),ref=mediaPermalink(url);
    const kind=plan.type==="image"?"photo":plan.type==="video"?"video":"";
    if(!EaglePolicy.source(url)||!ref||ref.id!==source?.id||ref.mediaKind!==kind||!ref.mediaIndex)return;
    const exact={url,identity:library.identity,epoch,polls:0,active:true,baseline:null};
    try{
      const rows=await nativeV2URLRows(exact);
      if(!rows||!nativeV2LibraryMatches(exact))throw Error("Exact receipt baseline unavailable");
      exact.baseline=new Set(rows.map(r=>r.id));
      // itemKeyOf() uses the same string ID when present. Exclude old exact
      // records from the shared V1 and pending fallback sets as well.
      for(const id of exact.baseline)excludedKeys.add(id);
      excludedKeys.nativeExact=exact;
    }catch{nativeV2UnavailableEpoch=epoch;}
  }
  // null means use the existing recent-100 fallback. [] means an exact
  // successful read found no newly verified record, not an error or success.
  async function nativeReadExactReceipt(entries,statusId,excludedKeys){
    const exact=excludedKeys?.nativeExact;
    if(!exact?.active||entries.length!==1||!nativeV2LibraryMatches(exact))return null;
    // Periodically keep the old fallback at the original cadence: some older
    // clients store a bare or normalized source even for a valid import.
    if(++exact.polls%4===0)return null;
    const entry=entries[0];
    try{
      await ensureCurrentLibrary();
      if(!nativeV2LibraryMatches(exact))return null;
      const rows=await nativeV2URLRows(exact);
      if(!rows||!nativeV2LibraryMatches(exact))throw Error("Exact receipt lookup unavailable");
      const fresh=rows.filter(row=>!row.isDeleted&&!exact.baseline.has(row.id)&&!excludedKeys.has(row.id)&&!nativeReceiptClaimed(row.id));
      if(!fresh.length)return [];
      if(fresh.length!==1||!itemMatchesSaveEntry(entry,fresh[0],statusId,false))throw Error("Ambiguous exact receipt");
      const found=fresh[0];
      // This ID was not present before the write. Require one active row
      // with the same exact canonical source and type in this same library.
      const response=await apiGet("/api/v2/item/get?id="+encodeURIComponent(found.id)+"&fields=id%2Cname%2Curl%2Cext%2CisDeleted&limit=1&offset=0",1500);
      const readback=nativeV2Rows(response,1);
      await ensureCurrentLibrary();
      if(!nativeV2LibraryMatches(exact))return null;
      if(readback?.length!==1||readback[0].id!==found.id||readback[0].url!==exact.url||
         readback[0].isDeleted||!itemMatchesSaveEntry(entry,readback[0],statusId,false)||
         excludedKeys.has(found.id)||nativeReceiptClaimed(found.id))throw Error("Exact receipt identity changed");
      indexItem(readback[0]);
      return readback;
    }catch{
      exact.active=false;nativeV2UnavailableEpoch=exact.epoch;
      return null;
    }
  }
