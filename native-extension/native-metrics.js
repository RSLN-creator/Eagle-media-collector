  // X measurements: the live feed has an approximately 31.5px native tail
  // pitch at its current CSS scale. Detail is a distributed 48px row with
  // separate 22.5px Share glyph and 4px gap, so its added controls need room
  // for the native hover ring instead of the former minimum 24px slot.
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
    const ring=clamp(Math.max(icon+12,Math.min(r.width,r.height)),24,44);
    // Adjacent icon-only controls form the same compact tail even when an
    // ancestor uses space-between. Widely distributed count groups do not.
    const adjacent=nativePitch>=24&&nativePitch<=Math.max(58,ring+gap+12);
    const pitch=clamp(adjacent?nativePitch:Math.max(ring,Math.min(anchor.width||r.width,44)+gap),24,54);
    const slotW=clamp(pitch-gap,24,54);
    const leading=clamp(pitch-gap-slotW/2-(anchor.right-center)-(parseFloat(getComputedStyle(point.anchor).marginRight)||0),-6,12);
    return {slotW,slotH:clamp(Math.max(icon+6,r.height),24,44),icon,ring,
      leading, gap:Math.max(0,pitch-slotW),flex,packed:true,fg:getComputedStyle(svg||shareRef).color};
  }
