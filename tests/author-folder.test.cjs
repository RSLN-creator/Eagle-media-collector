// Mock only Eagle's public folder/list, folder/create and item/addFromURL boundaries.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const script=fs.readFileSync(path.join(__dirname,'..','save-twitter-media-to-eagle.user.js'),'utf8');
const end=script.lastIndexOf('\n})();');
function fixture(){
  const h={cfg:{authorFolderEnabled:false,authorGroupEnabled:false,authorQuarterEnabled:false,authorRootId:'root'},tree:[{id:'outside',name:'Other',children:[{id:'unrelated',name:'@alice',children:[]}]},{id:'root',name:'Chosen root',children:[]}],reads:0,creates:[],items:[],showCreated:true};
  const context={window:{},document:{readyState:'loading',addEventListener(){}},h,URL,console};
  const adapter=`
    getCfg=k=>Object.hasOwn(h.cfg,k)?h.cfg[k]:DEFAULTS[k];
    authorProfileFor=a=>a?.author||{};
    getStatusInfo=a=>a?.link?{id:'123',handle:a.author.handle,url:a.link}:null;
    annotationTextOf=()=>'';
    apiGet=async p=>{if(p!=='/api/folder/list')throw Error('unexpected GET');h.reads++;return {status:'success',data:h.tree};};
    apiPost=async(p,data)=>{
      if(p==='/api/folder/create'){
        h.creates.push(data);const parent=folderAtId(h.tree,data.parent);
        if(h.showCreated)parent.children.push({id:'new-'+h.creates.length,name:data.folderName,children:[]});
        return {status:'success'};
      }
      if(p==='/api/item/addFromURL'){h.items.push(data);return {status:'success'};}
      throw Error('unexpected POST');
    };
    h.name=authorFolderName;h.route=prepareSaveExtra;h.save=saveToEagle;h.initial=authorInitialGroup;h.quarter=publicationQuarter;h.sorted=folders=>flattenFolders(folders,0,true);
  `;
  vm.runInNewContext(script.slice(0,end)+'\n'+adapter+script.slice(end),context);return h;
}
const article=(handle='Alice',display='Alice Art')=>({author:{handle,display},link:'https://x.com/'+handle+'/status/123'});
const url='https://pbs.twimg.com/media/FixturePhoto123.jpg?name=orig';
test('default off and an explicit manual folder never read or create directories',async()=>{
  const h=fixture();await h.save(url,'one',null,article());assert.equal(h.reads,0);assert.equal(h.creates.length,0);assert.equal(h.items[0].folderId,undefined);
  h.cfg.authorFolderEnabled=true;await h.save(url,'two',{folderId:'manual'},article());assert.equal(h.reads,0);assert.equal(h.items[1].folderId,'manual');
  await h.save(url,'uncategorized',{folderId:''},article());assert.equal(h.items[2].folderId,undefined);assert.equal(h.creates.length,0);
});
test('safe display name plus stable handle creates only under the selected existing root',async()=>{
  const h=fixture();h.cfg.authorFolderEnabled=true;
  const a=article('Alice','A/B:*? 作者. \u202e');
  await h.save(url,'one',null,a);
  assert.equal(h.creates.length,1);assert.equal(h.creates[0].parent,'root');assert.match(h.creates[0].folderName,/\(@alice\)$/);
  assert.doesNotMatch(h.creates[0].folderName,/[<>:"/\\|?*\u202e]/);assert.equal(h.items[0].folderId,'new-1');assert.equal(h.reads,2);
  await h.save(url,'two',null,article('ALICE','New display'));
  assert.equal(h.creates.length,1);assert.equal(h.items[1].folderId,'new-1');
});
test('same display name from distinct authors is not a collision; concurrent same-author work is coalesced',async()=>{
  const h=fixture();h.cfg.authorFolderEnabled=true;
  const a=article('alice','Same');const [x,y]=await Promise.all([h.route(null,a),h.route(null,a)]);
  assert.equal(x.folderId,y.folderId);assert.equal(h.creates.length,1);
  const b=await h.route(null,article('bob','Same'));assert.notEqual(b.folderId,x.folderId);assert.equal(h.creates.length,2);
  assert.equal(h.name(article('alice','alice').author),'@alice');
});
test('missing author, missing root or ambiguous existing children never submits or creates blindly',async()=>{
  const h=fixture();h.cfg.authorFolderEnabled=true;
  await assert.rejects(h.save(url,'missing',null,article('', 'Name')),/身份未确认/);
  h.cfg.authorRootId='removed';await assert.rejects(h.save(url,'root missing',null,article()),/根目录不在/);
  h.cfg.authorRootId='root';h.tree[1].children.push({id:'a',name:'Alice (@alice)'},{id:'b',name:'@ALICE'});
  await assert.rejects(h.save(url,'ambiguous',null,article()),/多个同一作者/);
  assert.equal(h.items.length,0);assert.equal(h.creates.length,0);
});
test('unconfirmed folder creation never submits into an unknown location or retries the create',async()=>{
  const h=fixture();h.cfg.authorFolderEnabled=true;h.showCreated=false;
  await assert.rejects(h.save(url,'uncertain',{folderId:'',autoAuthorFolder:true},article()),/子目录尚未确认/);
  assert.equal(h.creates.length,1);assert.equal(h.items.length,0);
});

test('archive initials preserve reliable common-script rules and unknown names',()=>{
  const h=fixture();
  for(const [display,initial] of [['Élodie','E'],['Álvaro','A'],['Øyvind','O'],['李明','L'],['张三','Z'],['王','W'],['重','Others'],['山田かな','Others'],['さくら','S'],['チカ','C'],['김','G'],['이','I'],['Алекс','A'],['😀','Others'],['علي','Others']]){
    assert.equal(h.initial({display}),initial,display);
  }
  assert.equal(h.initial({display:'fallback',displayKnown:false,handle:'fallback'}),'Others');
  assert.equal(h.quarter('2026-04-01T00:30:00+01:00'),'2026-Q1');
  assert.equal(h.quarter('2026-10-01T00:00:00Z'),'2026-Q4');
  assert.equal(h.quarter('not a date'),'未知发布日期');
  assert.equal(h.quarter('2026-04-01T00:00:00'),'未知发布日期');
  const names=h.sorted([{id:'c',name:'Zoe (@beta)'},{id:'b',name:'Zoe (@alpha)'},{id:'a',name:'Ånne'},{id:'o',name:'Others'},{id:'z',name:'Z'}]);
  assert.ok(names.findIndex(x=>x.id==='a')<names.findIndex(x=>x.id==='b'));
  assert.ok(names.findIndex(x=>x.id==='b')<names.findIndex(x=>x.id==='c'));
  assert.ok(names.findIndex(x=>x.id==='z')<names.findIndex(x=>x.id==='o'));
});
test('root/group/author/quarter route preserves legacy folders, stable handle and unknown date',async()=>{
  const h=fixture();h.cfg.authorFolderEnabled=true;h.cfg.authorGroupEnabled=true;h.cfg.authorQuarterEnabled=true;
  const old={id:'legacy-author',name:'Old Alice (@alice)',children:[]};h.tree[1].children.push(old);
  const a=article('alice','Élodie');const first=await h.route({publishedAt:'2026-04-01T00:30:00+01:00'},a);
  const e=h.tree[1].children.find(f=>f.name==='E');assert.ok(e);const auth=e.children.find(f=>f.name==='Élodie (@alice)');assert.ok(auth);
  assert.equal(auth.children.find(f=>f.name==='2026-Q1').id,first.folderId);assert.equal(h.tree[1].children.find(f=>f.id===old.id),old);
  const renamed=article('ALICE','Zoe');
  const second=await h.route({publishedAt:'2026-12-10T12:00:00Z'},renamed);
  assert.equal(auth.children.find(f=>f.name==='2026-Q4').id,second.folderId);assert.equal(h.tree[1].children.some(f=>f.name==='Z'),false);
  const unknown=await h.route({publishedAt:''},article('bob','😀'));
  const group=h.tree[1].children.find(f=>f.name==='Others');assert.ok(group);
  assert.equal(group.children[0].children.find(f=>f.name==='未知发布日期').id,unknown.folderId);
  const before=h.creates.length;const m=await h.route({folderId:'manual',publishedAt:'2026-12-01T00:00:00Z'},article('new','李'));
  assert.equal(m.folderId,'manual');assert.equal(h.creates.length,before);
  const [one,two]=await Promise.all([h.route({publishedAt:'2026-12-09T01:00:00Z'},article('same','张')),h.route({publishedAt:'2026-12-09T01:00:00Z'},article('SAME','Taylor'))]);
  assert.equal(one.folderId,two.folderId);
});
