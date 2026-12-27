// Run anywhere with Node: node --test tests/save-flow.test.cjs
// Execute the shipped IIFE without booting a real tab. Stub only host edges;
// handleClick -> doSaveAll -> submitOne -> confirmAll and the later library
// refresh path are the production functions. No network or Eagle user data.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const script = fs.readFileSync(process.env.EAGLE_TEST_SCRIPT || path.join(__dirname, '..', 'save-twitter-media-to-eagle.user.js'), 'utf8');
const marker = '\n})();';
const pos = script.lastIndexOf(marker);
assert.notEqual(pos, -1);
const testAdapter = [
  'CONFIRM_TIMEOUT_MS = 0; library.loaded = true;',
  'getCfg = k => k === "preventResave" ? h.prevent : false;',
  'getStatusInfo = a => a.sid ? {id:a.sid, url:a.link} : null;',
  'collectMedia = a => a.media; buildName = a => a.title;',
  'fetchLibraryPage = async () => h.fetch();',
  'apiGet = async path => h.apiRequest(path);',
  'saveToEagle = async (url, name, extra, article) => h.send({url,name,extra,article,website:mediaWebsite(extra?.mediaSource || getStatusInfo(article),extra?.mediaTarget,extra?.collage)});',
  'showSavePreview = (b,a,t,label) => { savePreviewSeq++; savePreviewOwner=b; h.paint.push([b.id,label]); };',
  'updateSavePreview = label => h.paint.push([savePreviewOwner?.id,label]);',
  'hideSavePreview = delay => h.paint.push([savePreviewOwner?.id,"hide:"+delay]);',
  'flashButtonTip = () => {}; setButtonTip = () => {}; syncButton = () => {}; scheduleButtonSync = () => {}; scheduleSync = () => {};',
  'firstOwnImageElement = a => a.anchor;',
  'h.api = {click:handleClick, unsaved:unsavedTargets, index:indexItem, refresh:()=>refreshLibrary(100),',
  'collage:submitCollage, confirmed:u=>savedIds.has(mediaKey(u)), pending:()=>pendingSaveGroups.size, harvestOwned:harvestOwnedMedia};',
].join('\n');
function fixture() {
  const timers = [];
  const h = { prevent:true, rows:[], sent:[], paint:[], timers, libraryPath:'fixture-A.library',
    fetch(){return this.rows.slice(0,100);},
    async apiRequest(path){if(path.includes('/library/info'))return {status:'success',data:this.libraryPath?{path:this.libraryPath}:{}};if(path.startsWith('/api/item/info?id=')){const found=this.rows.find(i=>String(i.id)===decodeURIComponent(path.split('=')[1]));return found?{status:'success',data:found}:{status:'error'};}throw Error('unexpected GET '+path);},
    async send(e){ this.sent.push(e); return {status:'success'}; }
  };
  const context={window:{},document:{readyState:'loading',addEventListener(){}},console,URL,h,
    setTimeout(fn,ms) {
      const t={fn,ms,cancelled:false}; timers.push(t);
      if((ms>=0&&ms<=500) || ms===1500) queueMicrotask(()=>{if(!t.cancelled) fn();});
      return t;
    },clearTimeout(t){if(t) t.cancelled=true;}
  };
  vm.runInNewContext(script.slice(0,pos)+'\n'+testAdapter+script.slice(pos),context);
  return h;
}
const photo = n => ({ type:'image',url:'https://pbs.twimg.com/media/A0123456789'+n+'.jpg' });
const movie = n => ({ type:'video',url:'https://video.twimg.com/ext_tw_video/'+n+'/vid/clip.mp4' });
const post = (sid, targets, title='title') => ({ sid,title,link:sid?'https://x.com/test/status/'+sid:'',media:{targets,pending:0} });
const owned = (sid, targets, title) => post(sid,targets.map((t,i)=>({...t,mediaKind:t.type==='image'?'photo':'video',mediaIndex:i+1})),title);
const item = (id,name,ext,url='') => ({id,name,ext,url});
function button(id='A'){
  const s=new Set();
  return {id,classList:{contains:x=>s.has(x),add:(...xs)=>xs.forEach(x=>s.add(x)),remove:(...xs)=>xs.forEach(x=>s.delete(x))}};
}
function deferred(){let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};}

test('stateless save: an unrelated recent JPG cannot acknowledge a post without a permalink',async()=>{
  const h=fixture(), p=post(null,[photo(1)]);
  h.rows=[item('old','unrelated','jpg')];
  await h.api.click(button(),p);
  assert.equal(h.sent.length,1);
  assert.equal(h.api.confirmed(photo(1).url),false);
  assert.equal(h.api.pending(),1);
  h.rows.unshift(item('new','title','jpg'));
  await h.api.refresh();
  assert.equal(h.api.confirmed(photo(1).url),true);
  assert.equal(h.api.pending(),0);
});

test('stateless same-name file already present before submit is never a fresh receipt',async()=>{
  const h=fixture(), p=post(null,[photo(1)]);
  h.rows=[item('old','title','jpg')]; // not yet indexed
  await h.api.click(button(),p);
  await h.api.refresh();
  assert.equal(h.api.confirmed(photo(1).url),false);
  assert.equal(h.api.pending(),1);
});

test('same-name JPG cannot confirm an MP4, including in the later poll',async()=>{
  const h=fixture(), p=owned('7',[movie(12345)]);
  h.send=async e=>{h.sent.push(e);h.rows=[item('wrong','title','jpg',p.link)];return {status:'success'};};
  await h.api.click(button(),p);
  await h.api.refresh();
  assert.equal(h.api.confirmed(movie(12345).url),false);
  h.rows.unshift(item('right','title','mp4',p.link+'/video/1'));
  await h.api.refresh();
  assert.equal(h.api.confirmed(movie(12345).url),true);
});

test('same extension and title on a different post cannot become a receipt',async()=>{
  const h=fixture(), p=post('7',[photo(1)]);
  h.send=async()=>{h.rows=[item('wrong','title','jpg','https://x.com/test/status/8')];return {status:'success'};};
  await h.api.click(button(),p);
  assert.equal(h.api.confirmed(photo(1).url),false);
});

test('renamed duplicates are not evidence every photo in a multi-photo post exists',()=>{
  const h=fixture(), p=owned('8',[photo(1),photo(2)]);
  for(const [i,n] of ['old name','copy'].entries()) h.api.index(item('copy'+i,n,'jpg',p.link));
  assert.equal(h.api.unsaved(p,p.media).length,2);
  h.api.index(item('first','title-01','jpg',p.link));
  assert.equal(h.api.unsaved(p,p.media).length,2); // names alone cannot bind an album position
  h.api.index(item('exact-first','renamed','jpg',p.link+'/photo/1'));
  assert.deepEqual([...h.api.unsaved(p,p.media)].map(t=>t.url),[photo(2).url]);
  h.api.index(item('second','title-02','jpg',p.link+'/photo/2'));
  assert.equal(h.api.unsaved(p,p.media).length,0);
});

test('legitimate single renamed drag save and direct media URL remain exact duplicates',()=>{
  const h=fixture(), p=post('9',[photo(1)]), v=post('11',[photo(2)],'third');
  h.api.harvestOwned('9',{extended_entities:{media:[{type:'photo',id_str:'1',media_url_https:photo(1).url}]}});
  h.api.index(item('a','renamed','png',p.link));
  h.api.index(item('c','external','jpg',photo(2).url));
  for(const a of [p,v]) assert.equal(h.api.unsaved(a,a.media).length,0);
});

test('one old /home row cannot suppress two distinct same-name videos on separate posts',async()=>{
  const h=fixture(), a=owned('701',[movie(11223)],'old'), b=owned('702',[movie(55443)],'old');
  h.rows=[item('historic','@old','mp4','https://x.com/home')];
  h.send=async e=>{
    h.sent.push(e);
    h.rows.unshift(item('new-'+e.article.sid,e.name,'mp4',e.website));
    return {status:'success'};
  };
  await h.api.click(button('A'),a); await h.api.click(button('B'),b);
  assert.deepEqual(h.sent.map(e=>e.url),[a.media.targets[0].url,b.media.targets[0].url]);
  assert.deepEqual(h.sent.map(e=>e.website),[a.link+'/video/1',b.link+'/video/1']);
  assert.equal(h.api.pending(),0);
  await h.api.click(button('A'),a);
  assert.equal(h.sent.length,2); // the later exact permalink receipt still prevents a duplicate
});

test('partial submit: failed + pending stays tracked; late receipt does not mark failed sibling saved',async()=>{
  const h=fixture(), p=owned('12',[photo(1),photo(2)]),b=button();
  h.send=async e=>{h.sent.push(e);return {status:e.url===photo(1).url?'success':'error'};};
  await h.api.click(b,p);
  assert.equal(h.sent.length,2);
  assert.equal(h.api.pending(),1);
  assert.ok(b.classList.contains('eagle-pending'));
  await h.api.click(b,p);
  assert.equal(h.sent.length,2);
  h.rows=[item('ok','title-01','jpg',p.link+'/photo/1')];
  await h.api.refresh();
  assert.equal(h.api.pending(),0);
  assert.equal(b.classList.contains('eagle-pending'),false);
  assert.equal(h.api.confirmed(photo(1).url),true);
  assert.equal(h.api.confirmed(photo(2).url),false);
  assert.equal(h.api.unsaved(p,p.media).length,1);
  assert.ok(h.paint.some(([,msg])=>msg.includes('部分已保存')));
});

test('A finishing after B has taken the panel cannot overwrite or dismiss B’s preview',async()=>{
  const h=fixture(),p=owned('13',[photo(1)],'one'),q=owned('14',[photo(2)],'two');
  const started=deferred(),unblock=deferred();
  h.send=async e=>{
    h.sent.push(e); if(e.article===p){started.resolve();await unblock.promise;}
    h.rows.unshift(item(e.article.sid,e.name,'jpg',e.website));return {status:'success'};
  };
  const a=h.api.click(button('A'),p);await started.promise;
  const b=h.api.click(button('B'),q);assert.equal(h.sent.length,1,'B bypassed the pacing queue');
  const n=h.paint.length;
  unblock.resolve();await Promise.all([a,b]);
  assert.equal(h.api.confirmed(photo(1).url),true);
  assert.equal(h.api.confirmed(photo(2).url),true);
  assert.ok(h.paint.slice(n).every(([owner])=>owner==='B'),'late A overwrote B preview');
});

test('cannot invent a receipt after losing the pre-submit baseline; timeout releases button',async()=>{
  const h=fixture(),p=post('15',[photo(1)]),b=button();h.prevent=false;
  let calls=0;h.fetch=()=>{if(++calls===2)throw Error('offline pre-submit baseline');return [item('existing','title','jpg',p.link)];};
  await h.api.click(b,p);await h.api.refresh();
  assert.equal(h.api.confirmed(photo(1).url),false);
  const timer=h.timers.find(t=>t.ms===120000&&!t.cancelled);
  assert.ok(timer);timer.fn();
  assert.equal(h.api.pending(),0);assert.equal(b.classList.contains('eagle-pending'),false);
});

test('collage submission failing after a new preview cannot close the new preview',async()=>{
  const h=fixture(),p=post('16',[photo(1)]),q=owned('17',[photo(2)],'two');
  p.anchor=button('collage');
  const started=deferred(),unblock=deferred();
  h.send=async e=>{if(e.extra?.collage){started.resolve();await unblock.promise;return {status:'error'};}
    h.rows.unshift(item('ok',e.name,'jpg',e.website));return {status:'success'};};
  const a=h.api.collage(p,photo(1),'combined',{});await started.promise;
  const b=h.api.click(button('B'),q);const n=h.paint.length;
  unblock.resolve();assert.equal((await a).ok,false);await b;
  assert.ok(h.paint.slice(n).every(([owner])=>owner==='B'),'collage failure overwrote B preview');
});

test('inline same-original ordinal is exact evidence; different album position is not',async()=>{
  const h=fixture(), target={...photo(1),sourceStatus:{id:'777',handle:'source',url:'https://x.com/source/status/777',mediaKind:'photo',mediaIndex:1}};
  const p=post('999',[target]);
  h.api.index(item('other','another album photo','jpg','https://x.com/source/status/777/photo/2'));
  assert.deepEqual(Array.from(h.api.unsaved(p,p.media),t=>t.url),[target.url]);
  const prior=item('exact','old renamed original','jpg','https://x.com/source/status/777/photo/1');h.api.index(prior);h.rows=[prior];
  assert.equal(h.api.unsaved(p,p.media).length,0);await h.api.click(button(),p);
  assert.equal(h.sent.length,0);assert.equal(h.api.pending(),0);
});

test('partial legacy entities cannot be mistaken for complete singleton original media',()=>{
  const h=fixture(),target={...photo(1),sourceStatus:{id:'777',handle:'source',url:'https://x.com/source/status/777'}};const p=post('999',[target]);
  h.api.index(item('unknown-album','unidentified original photo','jpg',target.sourceStatus.url));
  const original={type:'photo',id_str:'11',media_url_https:target.url};
  h.api.harvestOwned('777',{entities:{media:[original]}});
  assert.equal(h.api.unsaved(p,p.media).length,1);
  h.api.harvestOwned('777',{extended_entities:{media:[original]}});
  assert.equal(h.api.unsaved(p,p.media).length,0);
});

test('explicit re-save accepted without new receipt terminates as already existing when exact asset is known',async()=>{
  const h=fixture(), target={...photo(1),sourceStatus:{id:'777',handle:'source',url:'https://x.com/source/status/777',mediaKind:'photo',mediaIndex:1}};
  const p=post('999',[target]);h.prevent=false;
  const prior=item('exact','old renamed original','jpg','https://x.com/source/status/777/photo/1');h.api.index(prior);h.rows=[prior];
  await h.api.click(button(),p);
  assert.equal(h.sent.length,1);assert.equal(h.api.pending(),0);
  assert.ok(h.paint.some(([,msg])=>msg.includes('已存在于 Eagle')));
});

test('Eagle 429 stops further submissions, never replays a write or marks unsubmitted siblings pending',async()=>{
  const h=fixture(),p=post('7',[photo(1),photo(2),photo(3)]);
  h.send=async e=>{h.sent.push(e);const error=Error('Eagle 429');error.rateLimited=true;throw error;};
  await h.api.click(button(),p);assert.equal(h.sent.length,1);assert.equal(h.api.pending(),0);
  assert.ok(h.paint.some(([,msg])=>msg.includes('1 项提交失败')&&msg.includes('2 项暂停提交')));
});

test('switching identified library to an empty destination invalidates old duplicate candidates', async()=>{
  const h=fixture(),p=owned('7',[photo(1)]);h.rows=[item('A1','title','jpg',p.link+'/photo/1')];await h.api.refresh();assert.equal(h.api.unsaved(p,p.media).length,0);
  h.libraryPath='fixture-B.library';h.rows=[];await h.api.refresh();assert.equal(h.api.unsaved(p,p.media).length,1);
  await h.api.click(button(),p);assert.equal(h.sent.length,1);
});
test('legacy library without identity cannot skip an item after switching to an empty list',async()=>{
  const h=fixture(),p=owned('7',[photo(1)]);h.libraryPath=null;h.rows=[item('A1','title','jpg',p.link+'/photo/1')];await h.api.refresh();
  h.rows=[];await h.api.refresh();assert.equal(h.api.unsaved(p,p.media).length,1);await h.api.click(button(),p);assert.equal(h.sent.length,1);
});
test('historical cached item must exist in Eagle at click time before skipping',async()=>{
  const h=fixture(),p=owned('7',[photo(1)]);h.rows=[item('other','unrelated','jpg','https://x.com/test/status/8')];await h.api.refresh();
  h.api.index(item('deleted','title','jpg',p.link+'/photo/1'));assert.equal(h.api.unsaved(p,p.media).length,0);
  await h.api.click(button(),p);assert.equal(h.sent.length,1);
});
test('switch during accepted pending request ends old tracking and cannot claim a receipt in the new library',async()=>{
  const h=fixture(),p=post('7',[photo(1)]),b=button();await h.api.click(b,p);assert.equal(h.api.pending(),1);
  h.libraryPath='fixture-B.library';h.rows=[item('Bnew','title','jpg',p.link)];await h.api.refresh();assert.equal(h.api.pending(),0);
  assert.equal(h.api.confirmed(photo(1).url),false);assert.equal(b.classList.contains('eagle-pending'),false);
});
test('only photo 2 rendered from complete two-photo post neither skips nor confirms conflicting ordinal 1',async()=>{
  const h=fixture(),p=post('777',[photo(2)]),orig=[photo(1),photo(2)];
  h.api.harvestOwned('777',{extended_entities:{media:orig.map((x,i)=>({type:'photo',id_str:String(i+1),media_url_https:x.url,expanded_url:p.link+'/photo/'+(i+1)}))}});
  h.rows=[item('prior','title-02','jpg',p.link+'/photo/1')];await h.api.refresh();assert.equal(h.api.unsaved(p,p.media).length,1);
  h.send=async e=>{h.sent.push(e);h.rows.unshift(item('wrong-new',e.name,'jpg',p.link+'/photo/1'));return {status:'success'};};
  await h.api.click(button(),p);assert.equal(h.sent.length,1);assert.equal(h.api.confirmed(photo(2).url),false);assert.equal(h.api.pending(),1);
  h.rows.unshift(item('right','different name','jpg',p.link+'/photo/2'));await h.api.refresh();assert.equal(h.api.confirmed(photo(2).url),true);assert.equal(h.api.pending(),0);
});

test('same-source references retain separate exact permalinks and delayed bare same-name receipts confirm neither',async()=>{
  const h=fixture(), base='https://x.com/source/status/5000';
  const [first,second]=[1,2].map(i=>({...photo(i),sourceStatus:{id:'5000',handle:'source',url:base,mediaKind:'photo',mediaIndex:i}}));
  h.api.harvestOwned('5000',{extended_entities:{media:[first,second].map((x,i)=>({type:'photo',id_str:String(i+1),media_url_https:x.url,expanded_url:base+'/photo/'+(i+1)}))}});
  const p=post('5001',[first],'same original title'),q=post('5002',[second],'same original title');
  h.send=async e=>{h.sent.push(e);if(e.article===q) h.rows.unshift(item('bare-delayed-first',e.name,'jpg',base));return {status:'success'};};
  await h.api.click(button('p'),p);assert.equal(h.api.pending(),1);
  await h.api.click(button('q'),q);assert.equal(h.api.pending(),2);
  assert.deepEqual(h.sent.map(x=>x.website),[base+'/photo/1',base+'/photo/2']);
  assert.equal(h.api.confirmed(first.url),false);assert.equal(h.api.confirmed(second.url),false);
  h.rows.unshift(item('second-arrives-first','same original title','jpg',base+'/photo/2'));await h.api.refresh();
  assert.equal(h.api.confirmed(first.url),false);assert.equal(h.api.confirmed(second.url),true);assert.equal(h.api.pending(),1);
  h.rows.unshift(item('first-arrives-later','same original title','jpg',base+'/photo/1'));await h.api.refresh();
  assert.equal(h.api.confirmed(first.url),true);assert.equal(h.api.pending(),0);
});

test('unproven singleton source with a fresh same-name bare link remains pending, complete singleton can confirm',async()=>{
  const h=fixture(),p=post('5012',[photo(1)]);
  h.send=async e=>{h.sent.push(e);h.rows.unshift(item('bare',e.name,'jpg',p.link));return {status:'success'};};
  await h.api.click(button(),p);assert.equal(h.api.confirmed(photo(1).url),false);assert.equal(h.api.pending(),1);
  h.api.harvestOwned('5012',{extended_entities:{media:[{type:'photo',id_str:'1',media_url_https:photo(1).url}]}});
  await h.api.refresh();assert.equal(h.api.confirmed(photo(1).url),true);assert.equal(h.api.pending(),0);
});

test('same-source two-item batch reuses only folder routing and preserves each exact media link',async()=>{
  const h=fixture(),base='https://x.com/source/status/6000';
  const targets=[1,2].map(i=>({...photo(i),sourceStatus:{id:'6000',handle:'source',url:base,mediaKind:'photo',mediaIndex:i}}));
  const p=post('6001',targets);
  h.send=async e=>{h.sent.push(e);h.rows.unshift(item('row-'+h.sent.length,e.name,'jpg',e.website));return {status:'success'};};
  await h.api.click(button(),p);
  assert.deepEqual(h.sent.map(e=>e.website),[base+'/photo/1',base+'/photo/2']);
  assert.ok(targets.every(t=>h.api.confirmed(t.url)));assert.equal(h.api.pending(),0);
});
