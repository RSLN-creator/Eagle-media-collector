  let nativeTipStyle=null,nativeTipTimer=0,nativeTipGap=5;
  function sampleNativeTooltip(control, fallback=false){
    if(!control?.isConnected||!control.matches(":hover,:focus"))return false;
    nativeSampleHoverDisk(control);
    const r=control.getBoundingClientRect(),cx=r.left+r.width/2;
    const near=box=>{
      const b=box.getBoundingClientRect();
      return b.width>=18&&b.width<=320&&b.height>=12&&b.height<=80&&
        Math.abs(cx-(b.left+b.width/2))<=27&&Math.min(Math.abs(b.top-r.bottom),Math.abs(r.top-b.bottom))<=40;
    };
    const explicit=[...document.querySelectorAll('[role="tooltip"],[data-testid*="tooltip" i]')].filter(box=>!box.closest(".eagle-tip-bubble")&&near(box));
    // New X wrappers need not set role=tooltip. Inspect only near, compact
    // visible text capsules once after the native delay, not whole-page styles.
    const candidates=[...explicit];
    if(fallback&&!explicit.length){
      const row=control.closest('div[role="group"]');
      const local=new Set([...document.querySelectorAll("#layers div,#layers span,body > div,body > span"),...(row?.querySelectorAll("div,span")||[])]);
      // Never scan every timeline card on hover. The X portal and selected
      // action row are bounded; unknown hosts simply keep the measured defaults.
      let inspected=0;
      for(const box of local){
        if(++inspected>2500)break;
        if(box.childElementCount>2||!box.textContent.trim()||box.textContent.trim().length>60)continue;
        if(box.closest(".eagle-tip-bubble,.eagle-panel-mask,.eagle-save-preview,.eagle-native-toast")||!near(box))continue;
        const c=getComputedStyle(box);
        const radius=parseFloat(c.borderRadius);
        if(radius>=6&&c.backgroundColor!=="transparent"&&!/rgba\([^)]*,\s*0\)$/.test(c.backgroundColor))candidates.push(box);
      }
    }
    const frames=[];
    for(const box of candidates){
      const parts=[box,...box.querySelectorAll("div,span")].filter(x=>x.textContent.trim()&&near(x));
      const frame=parts.find(x=>{const c=getComputedStyle(x);return c.visibility==="visible"&&Number(c.opacity)>.5&&c.backgroundColor!=="transparent"&&!/rgba\([^)]*,\s*0\)$/.test(c.backgroundColor);});
      if(!frame)continue;
      const text=parts.filter(x=>frame.contains(x)).at(-1)||frame;
      const tc=getComputedStyle(text),fc=getComputedStyle(frame),fr=frame.getBoundingClientRect();
      const size=parseFloat(tc.fontSize),radius=parseFloat(fc.borderRadius);
      if(size<9||size>14||radius<5||Number(fc.opacity)<.5)continue;
      frames.push({frame,tc,fc,fr,distance:Math.abs(cx-(fr.left+fr.width/2))});
    }
    frames.sort((a,b)=>a.distance-b.distance);
    if(!frames.length)return false;
    const {tc,fc,fr}=frames[0];
    const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));
    const size=parseFloat(tc.fontSize),lh=parseFloat(tc.lineHeight)||size*1.3;
    const vertical=clamp((fr.height-lh)/2,2,7);
    // Fit each localized label, don't inherit the native label's fixed width.
    nativeTipStyle={fontFamily:tc.fontFamily,fontSize:tc.fontSize,fontWeight:tc.fontWeight,
      lineHeight:lh+"px",color:tc.color,backgroundColor:fc.backgroundColor,boxShadow:fc.boxShadow,
      borderRadius:fc.borderRadius,padding:vertical+"px "+clamp(parseFloat(fc.paddingLeft)||8,4,12)+"px",
      minHeight:clamp(fr.height,17,28)+"px"};
    const icon=control.querySelector("svg")?.getBoundingClientRect();
    const center=r.top+r.height/2,ring=Math.max(r.height,nativeReadHoverDisk(control)?.size||(icon?.height||19)+16);
    const observed=fr.top-(center+ring/2);
    if(observed>=0&&observed<=18)nativeTipGap=observed;
    return true;
  }
  function scheduleNativeTipSample(ev){
    const control=ev.target?.closest?.("button,a");
    if(!control||control.closest(".eagle-bar-wrap")||!control.closest('div[role="group"]')||
       !/bookmark|share|reply|repost|like|书签|分享|回复|喜欢/i.test([control.getAttribute("aria-label"),control.getAttribute("data-testid"),control.getAttribute("data-engagement-action")].join(" ")))return;
    clearTimeout(nativeTipTimer);
    let attempt=0;
    const sample=()=>{
      if(!control.isConnected||!control.matches(":hover,:focus"))return;
      if(sampleNativeTooltip(control,attempt===3)||++attempt>3)return;
      nativeTipTimer=setTimeout(sample,260);
    };
    nativeTipTimer=setTimeout(sample,240);
  }
