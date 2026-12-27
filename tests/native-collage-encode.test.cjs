const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const source=fs.readFileSync(path.join(__dirname,"../native-extension/native-collage-encode.js"),"utf8");
function harness(mode){
  const canvas={width:4000,height:4000,toDataURL(){throw Error("synchronous PNG forbidden");}};
  const blob=new Blob([Uint8Array.of(1,2,3)],{type:"image/png"});
  let callback,reads=0;
  canvas.toBlob=(cb,type)=>{assert.equal(type,"image/png");callback=cb;};
  class FileReader{
    readAsDataURL(value){
      assert.equal(canvas.width,0);assert.equal(canvas.height,0);assert.equal(value,blob);reads++;
      if(mode==="error")this.onerror();
      else{this.result="data:image/png;base64,AQID";this.onload();}
    }
  }
  const ctx={FileReader};vm.createContext(ctx);vm.runInContext(source+"\nthis.encode=nativeEncodeCollagePNG;",ctx);
  return {canvas,blob,start:()=>ctx.encode(canvas),finish:value=>callback(value),reads:()=>reads};
}
test("native lossless PNG encode yields to browser, releases backing store before data URI, retains exact size",async()=>{
  const h=harness(),pending=h.start();assert.equal(h.canvas.width,4000);assert.equal(h.reads(),0);
  h.finish(h.blob);const result=await pending;
  assert.equal(result.width,4000);assert.equal(result.height,4000);assert.equal(result.dataUrl,"data:image/png;base64,AQID");assert.equal(h.reads(),1);
});
test("invalid PNG or reader failure never returns a data URI",async()=>{
  const h=harness(),one=h.start();h.finish(null);await assert.rejects(one,/PNG/);assert.equal(h.reads(),0);
  const other=harness("error"),two=other.start();other.finish(other.blob);await assert.rejects(two,/PNG/);assert.equal(other.canvas.width,0);
});
