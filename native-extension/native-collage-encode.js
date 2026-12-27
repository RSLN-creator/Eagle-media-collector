  // Native-only lossless export. The browser can encode the large canvas off
  // the page event loop. Release the rendered backing store once the PNG Blob
  // is available, before materializing the base64 URI required by Eagle V1.
  async function nativeEncodeCollagePNG(canvas){
    const width=canvas.width,height=canvas.height;
    const blob=await new Promise((resolve,reject)=>{
      canvas.toBlob(value=>{
        if(value?.type==="image/png"&&value.size>0)resolve(value);
        else reject(new Error("PNG 编码失败"));
      },"image/png");
    });
    canvas.width=0;canvas.height=0;
    const dataUrl=await new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>typeof reader.result==="string"&&reader.result.startsWith("data:image/png;base64,")
        ?resolve(reader.result):reject(new Error("PNG 编码失败"));
      reader.onerror=reader.onabort=()=>reject(new Error("PNG 编码失败"));
      reader.readAsDataURL(blob);
    });
    return {dataUrl,width,height};
  }
