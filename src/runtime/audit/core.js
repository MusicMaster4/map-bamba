// The original checks: on-screen text against the frame and against itself, pins that appear
// off-camera, lines drawn outside the shot, over-long text.
export default function core(ctx) {
  const { scene, D, W, H, note, name, inter, area, id, picture: P } = ctx;
  const pins = scene.domEls.filter((e) => e.lnglat && e.lab);
  for (const t of ctx.times(0.5)) {
    scene._applyCamera(t);
    const boxes = scene._screenBoxes(t);
    for (const { el, box } of boxes) {
      const over = Math.max(P[0] - box[0], P[1] - box[1], box[2] - P[2], box[3] - P[3]);
      if (over > 2) note('off:' + id(el), `${name(el)} runs ${Math.round(over)}px off the frame — shorten it, set width, or move it`, t, 'error');
    }
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      if (inter(boxes[i].box, boxes[j].box) > 0.05 * Math.min(area(boxes[i].box), area(boxes[j].box))) note(`ov:${id(boxes[i].el)}:${id(boxes[j].el)}`, `${name(boxes[i].el)} overlaps ${name(boxes[j].el)} — give one of them another pos or end time`, t);
    }
    for (const pin of pins) {
      if (t < pin.at + pin.dur || (pin.end !== null && t > pin.end)) continue;
      const c = scene.project(pin.lnglat, pin.o.alt || 0);
      if (!c.visible || c.x < 0 || c.y < 0 || c.x > W || c.y > H) continue;
      pin.update(t);
      const box = ctx.rect(pin.inner);
      if (!box) continue;
      for (const b of boxes) if (inter(box, b.box) > 0.3 * area(box)) note(`pin:${id(pin)}:${id(b.el)}`, `label "${pin.text}" sits under ${name(b.el)} — move that text to another corner`, t);
    }
  }
  for (const pin of scene.domEls.filter((e) => e.lnglat && e.constructor.name === 'PinEl')) {
    if (pin.at >= D || (pin.end !== null && pin.end <= pin.at)) continue; // never shows: reported by layout.js
    const t = Math.min(D - 0.01, pin.at + pin.dur);
    scene._applyCamera(t);
    const c = scene.project(pin.lnglat, pin.o.alt || 0);
    if (c.x < 0 || c.y < 0 || c.x > W || c.y > H) note('pinoff:' + id(pin), `${name(pin)} appears at ${pin.at.toFixed(1)}s outside the frame — the camera is elsewhere then`, t);
  }
  for (const line of scene.mapEls) {
    const d = line.drawSpan?.();
    if (!d || !line.headAt) continue;
    let out = 0, n = 0;
    for (let t = d.at + 0.2; t < d.at + d.dur; t += 0.4) { scene._applyCamera(t); const c = scene.project(line.headAt(t)); n++; if (c.x < 0 || c.y < 0 || c.x > W || c.y > H) out++; }
    if (n && out / n > 0.25) note('line:' + line.id, `a line draws outside the frame for ${Math.round((out / n) * 100)}% of its time (${d.at.toFixed(1)}–${(d.at + d.dur).toFixed(1)}s) — fit the camera to it or follow it`, d.at);
  }
  for (const el of scene.domEls) if (el.text && el.place && String(el.text).replace(/\n.*/s, '').length > 52) note('long:' + id(el), `${name(el)} is long (${String(el.text).length} chars) — on-screen text reads best under ~40`, el.at, 'hint');
}
