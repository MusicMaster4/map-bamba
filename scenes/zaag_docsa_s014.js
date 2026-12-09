// s014 - "...where it all started, we need to go back to Rotterdam in the early 90s."
// Europe -> the Netherlands (outline draws) -> Rotterdam (pin lands on the word "Rotterdam", t = 2.98 s).
// Land is lifted with a soft neutral fill so it reads clearly against the sea (user rule: maps not dark).
export const config = {
  duration: 4.8, fps: 60, lang: 'en', theme: 'ink', bg: '#151515', accent: '#4DB2EC',
  labels: { countries: true }, credit: false, globe: false, hillshade: 0.5, rail: false,
  post: { vignette: 0.26, grain: 0.02, bloom: 0.12 },
};

export default async (s) => {
  const rdam = [4.4792, 51.9225];
  const all = await s.countries();
  const [nl] = await s.countries('NL');
  const city = await s.place('Rotterdam, South Holland, Netherlands');
  s.area(all, { color: '#9A9A9A', fill: 0.17, stroke: false, glow: 0, in: 'fade', at: -1 });
  s.camera.set({ center: [8.5, 50.6], zoom: 3.75 });
  s.camera.to({ center: [5.3, 52.0], zoom: 6.2 }, { at: 0.05, dur: 1.55, ease: 'inOutSine' });
  s.camera.to({ center: rdam, zoom: 9.4, pitch: 18 }, { at: 1.6, dur: 1.5, ease: 'inOutSine' });
  s.camera.drift({ at: 3.1, dur: 1.7, zoom: '+0.18' });
  s.area(nl, { color: '#4DB2EC', fill: 0.22, strokeWidth: 2.4, glow: 0.5, at: 0.3, end: 2.6 });
  s.area(city.geojson, { color: '#4DB2EC', fill: 0.28, strokeWidth: 2.6, glow: 0.5, at: 2.05 });
  s.pin(rdam, 'Rotterdam', { at: 2.72, kind: 'pulse', textSize: 40 });
};
