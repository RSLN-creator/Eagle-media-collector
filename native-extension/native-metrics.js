  // X measurements: the live feed has an approximately 31.5px native tail
  // pitch at its current CSS scale. Detail is a distributed 48px row with
  // separate 22.5px Share glyph and 4px gap, so its added controls need room
  // for the native hover ring instead of the former minimum 24px slot.
  // Read the real X decoration, not the glyph or hit target. Native Share
  // has a centered absolute rounded child: live timeline 34.75px around
  // an 18.75px SVG (+8px each edge), rgba(29,155,240,.1) when hovered.
  function nativeReadHoverDisk(control,svg=control?.querySelector("svg")){
    const glyph=svg?.getBoundingClientRect();
    if(!glyph?.width||!glyph.height)return null;
    const cx=glyph.left+glyph.width/2,cy=glyph.top+glyph.height/2;
    const disks=[];
    for(const n of control.querySelectorAll("div,span")){
      if(n.contains(svg))continue;
      const r=n.getBoundingClientRect(),c=getComputedStyle(n),radius=parseFloat(c.borderRadius);
      if(c.position!=="absolute"||Math.abs(r.width-r.height)>1||r.width<glyph.width+5||r.width>glyph.width+24||
        Math.abs(r.left+r.width/2-cx)>2||Math.abs(r.top+r.height/2-cy)>2||!Number.isFinite(radius)||
        (c.borderRadius.endsWith("%")?radius<50:radius<r.width*.45))continue;
      const rgba=c.backgroundColor.match(/^rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*([\d.]+)\s*\)$/);
      const alpha=Number(rgba?.[1]);
      disks.push({size:(r.width+r.height)/2,background:alpha>=.03&&alpha<=.3?c.backgroundColor:""});
    }
    return disks.sort((a,b)=>Math.abs(a.size-glyph.width-16)-Math.abs(b.size-glyph.width-16))[0]||null;
  }
  function nativeSampleHoverDisk(control){
    if(!/share|bookmark|分享|书签/i.test([control.getAttribute("aria-label"),control.getAttribute("data-testid"),control.getAttribute("data-engagement-action")].join(" ")))return;
    const row=control.closest('div[role="group"]'),wrap=row?.querySelector(".eagle-bar-wrap"),disk=nativeReadHoverDisk(control);
    if(!wrap||!disk)return;
    const icon=parseFloat(wrap.style.getPropertyValue("--eagle-icon")),nativeIcon=control.querySelector("svg")?.getBoundingClientRect().width;
    if(!icon||!nativeIcon||Math.abs(icon-nativeIcon)>1)return;
    wrap.style.setProperty("--eagle-ring-size",disk.size+"px");
    if(disk.background)wrap.style.setProperty("--eagle-native-hover-bg",disk.background);
  }
  function readNativeButtonMetrics(shareRef, point) {
    const r=shareRef.getBoundingClientRect(),svg=shareRef.querySelector("svg"),ir=svg?.getBoundingClientRect();
    const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
    const icon=clamp(ir?.width||19,14,30);
    const cs=getComputedStyle(point.parent),gap=clamp(parseFloat(cs.columnGap)||0,0,16);
    const flex=/flex/.test(cs.display)&&!cs.flexDirection.startsWith("column");
    const anchor=point.anchor.getBoundingClientRect();
    const before=point.anchor.previousElementSibling;
    const prior=before?.matches("button,a")?before:before?.querySelector("button,a");
    const pr=prior?.querySelector("svg")?.getBoundingClientRect();
    const center=ir?.width?ir.left+ir.width/2:r.left+r.width/2;
    const nativePitch=pr?.width?Math.abs(center-(pr.left+pr.width/2)):0;
    // Preserve the previously calibrated tail pitch: the visual disk is
    // separate from layout. Prefer the actual native child; fallback only
    // to its measured +16px inset at the current glyph scale.
    const layoutRing=clamp(Math.max(icon+12,Math.min(r.width,r.height)),24,44);
    const disk=nativeReadHoverDisk(shareRef,svg);
    const ring=clamp(disk?.size||icon+16,24,52);
    // Adjacent icon-only controls form the same compact tail even when an
    // ancestor uses space-between. Widely distributed count groups do not.
    const adjacent=nativePitch>=24&&nativePitch<=Math.max(58,layoutRing+gap+12);
    const pitch=clamp(adjacent?nativePitch:Math.max(layoutRing,Math.min(anchor.width||r.width,44)+gap),24,54);
    const slotW=clamp(pitch-gap,24,54);
    const leading=clamp(pitch-gap-slotW/2-(anchor.right-center)-(parseFloat(getComputedStyle(point.anchor).marginRight)||0),-6,12);
    return {slotW,slotH:clamp(Math.max(icon+6,r.height),24,44),icon,ring,
      leading, gap:Math.max(0,pitch-slotW),flex,packed:true,hoverBg:disk?.background||"",fg:getComputedStyle(svg||shareRef).color};
  }
