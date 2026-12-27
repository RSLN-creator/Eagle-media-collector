// Usage: node tests/run-browser-fixtures.cjs [browser-executable] [fixture.html ...]
// Fresh disposable Chromium/Edge profile; fixtures prohibit external requests.
// Real time, not Chromium --virtual-time-budget, so asynchronous image decoding
// and PNG encoding are measured correctly by the fixture.
const {spawn} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const sleep = ms => new Promise(resolve=>setTimeout(resolve,ms));
const defaultBrowser = process.platform==='win32' ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : 'chromium';
const browser = process.argv[2] || process.env.EAGLE_BROWSER || defaultBrowser;
const fixtures = process.argv.slice(3).length ? process.argv.slice(3) : [
  'browser-save-flow.html','browser-collage-flow.html','browser-polish-flow.html',
  'browser-quote-flow.html','browser-author-folder.html','browser-inline-source.html','browser-library-identity.html','browser-action-layout.html','browser-lazy-video.html','browser-snapshot-quarters.html','browser-tooltip-narrow.html',
];

async function run(fixture) {
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'eagle-offline-test-'));
  const child=spawn(browser,['--headless=new','--disable-extensions','--disable-background-networking','--disable-component-update',
    '--no-first-run','--no-default-browser-check','--disable-sync','--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'],{windowsHide:true,stdio:'ignore'});
  let socket, startingError;
  child.on('error',err=>{startingError=err;});
  const pending=new Map(); let seq=0;
  function command(method,params={}) {
    return new Promise((resolve,reject)=>{
      const id=++seq;const timeout=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout: '+method));},5000);
      pending.set(id,{resolve,reject,timeout});socket.send(JSON.stringify({id,method,params}));
    });
  }
  try {
    const portFile=path.join(profile,'DevToolsActivePort');
    for(let i=0;i<150&&!fs.existsSync(portFile);i++){if(startingError)throw startingError;await sleep(100);}
    const port=Number(fs.readFileSync(portFile,'utf8').split(/\r?\n/)[0]);
    const targets=await fetch(`http://127.0.0.1:${port}/json/list`).then(r=>r.json());
    const target=targets.find(t=>t.type==='page');
    socket=new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true});});
    socket.addEventListener('message',e=>{const m=JSON.parse(e.data);const p=pending.get(m.id);if(!p)return;pending.delete(m.id);clearTimeout(p.timeout);if(m.error)p.reject(Error(m.error.message));else p.resolve(m.result);});
    await command('Page.enable');
    await command('Emulation.setFocusEmulationEnabled',{enabled:true});
    if(fixture==='browser-tooltip-narrow.html')await command('Emulation.setDeviceMetricsOverride',{width:320,height:600,deviceScaleFactor:1,mobile:false});
    await command('Page.navigate',{url:pathToFileURL(path.resolve(__dirname,fixture)).href});
    for(let i=0;i<320;i++){
      await sleep(100);
      const r=await command('Runtime.evaluate',{expression:"document.querySelector('#result')?.textContent",returnByValue:true}).catch(()=>null);
      const value=r?.result?.value;
      if(value&&/^(PASS|FAIL)/.test(value)){
        console.log(`${fixture}: ${value}`);
        if(value.startsWith('FAIL'))throw Error(value);
        return;
      }
    }
    throw Error(fixture+': no fixture result before timeout');
  } finally {
    if(socket?.readyState===WebSocket.OPEN){await command('Browser.close').catch(()=>{});socket.close();}
    if(child.exitCode===null)child.kill();
    // Only the newly created test profile is left to the OS temp cleanup.
  }
}
(async()=>{for(const fixture of fixtures)await run(fixture);})().catch(err=>{console.error(err.message);process.exitCode=1;});
