// recipe: zoom — one continuous move from the whole Earth down to a place.
export const about = 'Continuous zoom from space down to a place (stadium, square, street, city); the place outline traces itself on arrival.';
export const params = {
  to: 'REQUIRED. "place" or [lng, lat]',
  title: 'caption at the end (default: the place name)', sub: 'second line under the title',
  steps: 'captions shown on the way down, e.g. ["Terra", "Brasil", "Rio de Janeiro"]; each appears as the camera reaches that scale',
  zoom: 'final zoom (default: fits the place, or 16.3 for a point)',
};
export const example = { recipe: 'zoom', to: 'Estádio do Maracanã, Rio de Janeiro', steps: ['Terra', 'América do Sul', 'Brasil', 'Rio de Janeiro'], title: 'Estádio do Maracanã', lang: 'pt' };

export default async (s, P) => {
  const D = P.duration ?? 20;
  s.brief(P, { globe: true, buildings: '3d', hillshade: true });
  const isPoint = Array.isArray(P.to);
  const place = isPoint ? { center: P.to, name: '' } : await s.place(P.to).catch(async () => { const c = await s.geocode(P.to); return { center: c, name: c.name }; });
  const c = place.center;
  const t0 = D * 0.05, t1 = D * 0.8;
  const W = s.width, H = s.height;
  // zoom at which a [w, s, e, n] box fills a (w × h) px frame (Mercator, 512 px tiles)
  const my = (lat) => Math.log(Math.tan(Math.PI / 4 + (Math.max(-85, Math.min(85, lat)) * Math.PI) / 360)) / (2 * Math.PI);
  const fitZoom = (b, w, h) => Math.min(Math.log2(w / (512 * Math.max(1e-9, (b[2] - b[0]) / 360))), Math.log2(h / (512 * Math.max(1e-9, my(b[3]) - my(b[1])))));

  const z0 = 2.7, outline = place.geojson && /Polygon/.test(place.geojson.geometry?.type || '');
  s.camera.set({ center: [c[0] + 9, Math.max(-60, Math.min(60, c[1] * 0.35 + 6))], zoom: z0 });
  const target = P.zoom || !place.geojson ? { center: c, zoom: P.zoom ?? 16.3 } : { fit: place, padding: 330, maxZoom: 16.6 };
  const zEnd = target.zoom ?? Math.min(16.6, fitZoom(s.geo.bbox(place.geojson), W - 660, H - 660));
  const descent = 'inOutSine';
  s.camera.to({ ...target, pitch: 58, bearing: 24 }, { at: t0, dur: t1 - t0, curve: 1, ease: descent });
  // the orbit starts while the descent is still landing, so the camera never comes to rest
  s.camera.orbit({ at: t1 - 1.4, dur: D - t1 + 1.4, by: 34, ease: 'linear' });

  // step captions: each one comes in as the camera reaches the scale of that place (its outline fills the frame).
  // A step that cannot be looked up (or does not contain the destination) is placed between its neighbours.
  const steps = P.steps || [];
  const level = await Promise.all(steps.map(async (q, i) => {
    if (i === 0) return z0;
    try {
      const b = (await s.geocode(q)).bbox;
      if (!b || b[2] - b[0] > 200 || c[0] < b[0] - 0.5 || c[0] > b[2] + 0.5 || c[1] < b[1] - 0.5 || c[1] > b[3] + 0.5) return NaN;
      return Math.max(z0, fitZoom(b, W, H) - 0.4);
    } catch { return NaN; }
  }));
  const zLast = zEnd - 3.5;
  for (let i = 1; i < level.length; i++) {
    if (Number.isFinite(level[i]) && level[i] > level[i - 1] && level[i] < zEnd - 1) continue;
    let j = i + 1; while (j < level.length && !Number.isFinite(level[j])) j++;
    const hi = j < level.length && level[j] > level[i - 1] ? level[j] : zLast;
    level[i] = level[i - 1] + (hi - level[i - 1]) / (j - i + 1);
  }
  // the descent moves the zoom ≈ linearly along its (eased) path: invert that to find when each level is crossed
  const inv = (e) => Math.acos(1 - 2 * Math.max(0, Math.min(1, e))) / Math.PI;
  const titleAt = t1 - 1.6;
  const when = level.map((z, i) => (i === 0 ? 0.6 : t0 + inv((z - z0) / (zEnd - z0)) * (t1 - t0)));
  // keep ≥ 1.8 s per step (neighbouring scales can be crossed within a second) and finish before the place is named
  for (let i = 1; i < when.length; i++) when[i] = Math.max(when[i], when[i - 1] + 1.8);
  for (let i = when.length - 1; i > 0; i--) when[i] = Math.min(when[i], titleAt - 1.6 - (when.length - 1 - i) * 1.4);
  steps.forEach((text, i) => {
    const end = Math.min(i < steps.length - 1 ? when[i + 1] - 0.7 : titleAt - 0.8, titleAt - 0.8);
    s.note(text, { at: when[i], end, outDur: 0.6, pos: 'bl', size: 34, in: 'blur', out: 'blur' });
  });

  // arrival: the light closes in on the place; a park / district / city traces its outline on the ground,
  // a building-sized place or a point gets sonar rings instead (an outline would hide under the 3D building)
  const bb = outline ? s.geo.bbox(place.geojson) : null;
  const ground = outline && s.geo.haversine([bb[0], bb[1]], [bb[2], bb[3]]) > 1.2;
  if (ground) s.area(place, { color: s.c.accent, fill: 0.14, strokeWidth: 2.2, slot: 'mid', at: t1 - 2.4, dur: 2 });
  else s.ping(outline ? s.geo.centroid(place.geojson) : c, { at: t1 - 2.2, count: 3, size: 190 });
  s.spotlight(outline ? place.geojson : c, { at: t1 - 1.8, dur: 1.6, dim: 0.5 });
  s.caption(P.title || place.name, { at: titleAt, sub: P.sub });
  return { place };
};
