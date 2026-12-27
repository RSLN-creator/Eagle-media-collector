/* Full-tab pixels exist only transiently in the privileged service worker.
 * Crop inward at actual device pixel coordinates; no scale/resample/fallback. */
"use strict";
async function edgeCropVisiblePNG(full,capture){
  const size=EaglePolicy.pngDimensions(full);
  const crop=EaglePolicy.edgeCrop(capture,size[0],size[1]);
  let bitmap=null,canvas=null;
  try{
    const blob=await (await fetch(full)).blob();full=null;
    bitmap=await createImageBitmap(blob);
    if(bitmap.width!==size[0]||bitmap.height!==size[1])throw Error("Viewport pixels changed");
    canvas=new OffscreenCanvas(crop.width,crop.height);
    const ctx=canvas.getContext("2d",{alpha:false});
    if(!ctx)throw Error("Cannot crop native screenshot");
    ctx.imageSmoothingEnabled=false;
    ctx.drawImage(bitmap,crop.x,crop.y,crop.width,crop.height,0,0,crop.width,crop.height);
    bitmap.close();bitmap=null;
    const png=await canvas.convertToBlob({type:"image/png"});
    canvas.width=0;canvas.height=0;
    const bytes=new Uint8Array(await png.arrayBuffer());
    const chunks=[];
    if(typeof bytes.toBase64==="function")return "data:image/png;base64,"+bytes.toBase64();
    // Only use aligned groups when encoding in chunks; no base64 padding in
    // the middle of the one actual PNG.
    for(let i=0;i<bytes.length;i+=32766)chunks.push(btoa(String.fromCharCode(...bytes.subarray(i,i+32766))));
    return "data:image/png;base64,"+chunks.join("");
  }finally{
    full=null;bitmap?.close();if(canvas){canvas.width=0;canvas.height=0;}
  }
}
