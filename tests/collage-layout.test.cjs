// Exercise the actual userscript IIFE geometry and export pipeline offline.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const script = fs.readFileSync(process.env.EAGLE_TEST_SCRIPT || path.join(__dirname, '..', 'save-twitter-media-to-eagle.user.js'), 'utf8');
const end = script.lastIndexOf('\n})();');
assert.notEqual(end, -1);

function fixture() {
  const h = { downloads: [], decoded: [], released: [], active: 0, peak: 0, networkActive: 0, networkPeak: 0, aborted: 0, delays: new Map(), drawn: [], exported: [], originals: new Map() };
  const context = { window: {}, document: { readyState: 'loading', addEventListener() {}, createElement(tag) {
    assert.equal(tag, 'canvas');
    return { width: 0, height: 0, getContext() { return { drawImage: (...args) => h.drawn.push(args) }; }, toDataURL() {
      h.exported.push([this.width, this.height]); return 'data:image/png;base64,fixture';
    }};
  } }, h, URL, console, setTimeout, clearTimeout, AbortController };
  const adapter = `
    h.plan = planCollageLayout;
    h.previewSizes = collagePreviewSizes;
    h.compose = composeCollage;
    loadImageBlob = async (url, {signal,onProgress}={}) => {
      h.downloads.push(url); h.networkActive++; h.networkPeak=Math.max(h.networkActive,h.networkPeak);
      try {
        await new Promise((resolve,reject)=>{
          const abort=()=>{clearTimeout(timer);h.aborted++;reject(Error('fixture aborted'));};
          const timer=setTimeout(()=>{signal?.removeEventListener('abort',abort);resolve();},h.delays.get(url)||1);
          if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true});
        });
        if (!h.originals.has(url)) throw Error('fixture missing');
        const blob=h.originals.get(url);onProgress?.(blob.size);return blob;
      } finally { h.networkActive--; }
    };
    decodeImageBlob = async blob => {
      h.decoded.push(blob.id); h.active++; h.peak = Math.max(h.active, h.peak);
      return { width: blob.width, height: blob.height, source: blob.id, release: () => { h.released.push(blob.id); h.active--; } };
    };
  `;
  vm.runInNewContext(script.slice(0, end) + '\n' + adapter + script.slice(end), context);
  return h;
}

const size = (width, height) => ({ width, height });
const sizes = [652, 801, 1229, 862, 535].map(w => size(w, 2048));
const normal = (h, input, mode = 'row', cols) => JSON.parse(JSON.stringify(h.plan(input, mode, cols, 4096, 16000000)));

function checkRow(p) {
  assert.equal(p.tiles[0].x, 0);
  assert.equal(p.tiles[p.tiles.length - 1].x + p.tiles[p.tiles.length - 1].width, p.width);
  for (const [i, r] of p.tiles.entries()) {
    assert.equal(r.y, 0); assert.equal(r.height, p.height);
    if (i) assert.equal(r.x, p.tiles[i - 1].x + p.tiles[i - 1].width);
  }
}
function checkCol(p) {
  assert.equal(p.tiles[0].y, 0);
  assert.equal(p.tiles[p.tiles.length - 1].y + p.tiles[p.tiles.length - 1].height, p.height);
  for (const [i, r] of p.tiles.entries()) {
    assert.equal(r.x, 0); assert.equal(r.width, p.width);
    if (i) assert.equal(r.y, p.tiles[i - 1].y + p.tiles[i - 1].height);
  }
}

test('five real source dimensions reconstruct the entire 4079×2048 artwork at native pixel size', () => {
  const p = normal(fixture(), sizes);
  assert.deepEqual([p.width, p.height], [4079, 2048]);
  assert.deepEqual(p.tiles, [
    { x: 0, y: 0, width: 652, height: 2048 }, { x: 652, y: 0, width: 801, height: 2048 },
    { x: 1453, y: 0, width: 1229, height: 2048 }, { x: 2682, y: 0, width: 862, height: 2048 },
    { x: 3544, y: 0, width: 535, height: 2048 },
  ]);
  checkRow(p);
});
test('reverse changes only order, never row or column canvas size', () => {
  const h = fixture();
  const reversed = normal(h, sizes.slice().reverse());
  assert.deepEqual([reversed.width, reversed.height], [4079, 2048]); checkRow(reversed);
  assert.deepEqual(reversed.tiles.map(t => t.width), [535, 862, 1229, 801, 652]);
  const mixed = [size(125, 111), size(70, 37), size(162, 159), size(300, 250)];
  for (const mode of ['row', 'col', 'grid']) {
    const a = normal(h, mixed, mode), b = normal(h, mixed.slice().reverse(), mode);
    assert.deepEqual([a.width, a.height], [b.width, b.height]);
  }
});
test('vertical art with equal widths retains native dimensions; custom single-axis aliases match', () => {
  const h = fixture(), input = [size(800, 200), size(800, 550), size(800, 99)];
  const col = normal(h, input, 'col');
  assert.deepEqual([col.width, col.height], [800, 849]); checkCol(col);
  assert.deepEqual(normal(h, input, 'custom', 1), col);
  assert.deepEqual(normal(h, sizes, 'custom', sizes.length), normal(h, sizes));
});
test('mixed aspect row/col uses smallest shared axis without cropping or enlarging', () => {
  const h = fixture(), input = [size(300, 600), size(1000, 200), size(300, 300)];
  const row = normal(h, input); assert.deepEqual([row.width, row.height], [1300, 200]); checkRow(row);
  assert.deepEqual(row.tiles.map(t => t.width), [100, 1000, 200]);
  const col = normal(h, input, 'col'); assert.deepEqual([col.width, col.height], [300, 960]); checkCol(col);
  assert.deepEqual(col.tiles.map(t => t.height), [600, 60, 300]);
});
test('true multi-row grid keeps complete images and permits only intentional padding', () => {
  const h = fixture(), input = [size(120, 60), size(50, 100), size(120, 100), size(30, 90)];
  const p = normal(h, input, 'grid');
  assert.deepEqual([p.width, p.height], [240, 200]);
  assert.deepEqual(p.tiles, [{x:0,y:20,width:120,height:60},{x:155,y:0,width:50,height:100},
    {x:0,y:100,width:120,height:100},{x:165,y:105,width:30,height:90}]);
  assert.deepEqual(normal(h, input, 'custom', 2), p);
});
test('global limits and integer cumulative boundaries eliminate seams after downscaling equal-size tiles', () => {
  const h = fixture(), input = Array.from({length: 3}, () => size(2048, 2048));
  const p = normal(h, input); assert.deepEqual([p.width, p.height], [4096, 1365]); checkRow(p);
  assert.deepEqual(p.tiles.map(t => t.width), [1365, 1366, 1365]);
  const large = normal(h, Array.from({length: 4}, () => size(8000, 8000)), 'grid');
  assert.ok(large.width <= 4096 && large.height <= 4096 && large.width * large.height <= 16000000);
  assert.equal(normal(h, [size(0, 50), size(10, 10)]), null);
  assert.equal(normal(h, [size(1, 10000000), size(200, 200)]), null);
});
test('preview reads current intrinsic dimensions, not captured or CSS sizes', () => {
  const h = fixture(), img = { complete: false, naturalWidth: 0, naturalHeight: 0, width: 800, height: 200 };
  const models = [{ el: img, width: 1, height: 1 }];
  assert.equal(h.previewSizes(models)[0].width, 0);
  Object.assign(img, { complete: true, naturalWidth: 652, naturalHeight: 2048 });
  assert.deepEqual(JSON.parse(JSON.stringify(h.previewSizes(models))), [{width:652,height:2048}]);
});
test('PNG export obtains all original sizes, downloads once and releases one bitmap at a time', async () => {
  const h = fixture(), models = sizes.map((s, i) => ({ target: { url: `tile${i}` } }));
  models.forEach((m, i) => h.originals.set(m.target.url, { id: i, size: 10, ...sizes[i] }));
  const progress = [];
  const r = await h.compose(models, 'row', undefined, (...event) => progress.push(event));
  assert.deepEqual([r.width, r.height], [4079, 2048]);
  assert.deepEqual(h.downloads, ['tile0','tile1','tile2','tile3','tile4']);
  assert.equal(h.networkPeak,2);
  assert.deepEqual(h.decoded, [0,1,2,3,4,0,1,2,3,4]);
  assert.deepEqual(h.released, h.decoded); assert.equal(h.peak, 1); assert.equal(h.active, 0);
  assert.deepEqual(h.drawn, [[0,0,0,652,2048],[1,652,0,801,2048],[2,1453,0,1229,2048],[3,2682,0,862,2048],[4,3544,0,535,2048]]);
  assert.deepEqual(h.exported, [[4079,2048]]);
  assert.deepEqual(progress, [
    ...Array.from({length:6},(_,i)=>['read',i,5]), ...Array.from({length:6},(_,i)=>['inspect',i,5]),
    ...Array.from({length:6},(_,i)=>['draw',i,5]), ['encode',5,5],
  ]);
});
test('failed image and excessive total compressed bytes abort without exporting an incomplete PNG', async () => {
  const h = fixture();
  h.originals.set('first', { id: 1, size: 10, width: 100, height: 100 });
  await assert.rejects(h.compose([{target:{url:'first'}},{target:{url:'missing'}}], 'row'), /第 2 张原图/);
  assert.equal(h.exported.length, 0); assert.equal(h.active, 0);
  h.originals.set('huge', { id: 2, size: 128 * 1024 * 1024, width: 100, height: 100 });
  await assert.rejects(h.compose([{target:{url:'first'}},{target:{url:'huge'}}], 'row'), /128 MiB/);
  assert.equal(h.exported.length, 0); assert.equal(h.active, 0);
});
test('failure in a two-read window cancels its peer and starts no third request',async()=>{
  const h=fixture();h.originals.set('slow',{id:1,size:10,width:100,height:100});h.delays.set('slow',100);
  h.originals.set('third',{id:3,size:10,width:100,height:100});
  await assert.rejects(h.compose(['slow','missing','third'].map(url=>({target:{url}})),'row'),/第 2 张原图/);
  assert.deepEqual(h.downloads,['slow','missing']);assert.equal(h.networkPeak,2);assert.ok(h.aborted>0);assert.equal(h.networkActive,0);assert.equal(h.exported.length,0);
});
