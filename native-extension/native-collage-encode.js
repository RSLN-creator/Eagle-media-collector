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
    // Small true derivative of the composed canvas, never the full PNG data
    // URL in a page preview, with no network or second full-size decode.
    let previewThumb="";try{if(typeof customNotice==="function"&&customNotice()){const ratio=Math.min(1,220/Math.max(width,height)),thumb=document.createElement("canvas");thumb.width=Math.max(1,Math.round(width*ratio));thumb.height=Math.max(1,Math.round(height*ratio));thumb.getContext("2d").drawImage(canvas,0,0,thumb.width,thumb.height);previewThumb=thumb.toDataURL("image/png");thumb.width=0;thumb.height=0;}}catch{}
    canvas.width=0;canvas.height=0;
    const dataUrl=await new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>typeof reader.result==="string"&&reader.result.startsWith("data:image/png;base64,")
        ?resolve(reader.result):reject(new Error("PNG 编码失败"));
      reader.onerror=reader.onabort=()=>reject(new Error("PNG 编码失败"));
      reader.readAsDataURL(blob);
    });
    return {dataUrl,width,height,previewThumb};
  }
