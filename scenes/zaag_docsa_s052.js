// s052 - "In early 2023, he was building a name in Australia, and two weeks before Rebelion's big show in the Netherlands,"
// Globe: Australia (Sydney, TOZA's home base) -> great-circle arc -> Amsterdam (X-Qlusive Rebelion, AFAS Live, 28 Jan 2023).
// Australia lights up on "Australia" (t 2.62 s); the arc draws on "two weeks before ... big show"; NL lands on "Netherlands" (t 5.77 s).
export const config = {
  duration: 6.367, fps: 60, lang: 'en', theme: 'ink', bg: '#151515', accent: '#4DB2EC',
  labels: { countries: true }, credit: false, globe: true, hillshade: 0.5, roads: false, rail: false,
  post: { vignette: 0.26, grain: 0.02, bloom: 0.15 },
};

export default async (s) => {
  const syd = [151.2093, -33.8688];
  const ams = [4.9041, 52.3676];
  const all = await s.countries();
  const [au] = await s.countries('AU');
  const [nl] = await s.countries('NL');
  s.area(all, { color: '#9A9A9A', fill: 0.17, stroke: false, glow: 0, in: 'fade', at: -1 });
  s.camera.set({ center: [139, -29], zoom: 3.15 });
  s.camera.drift({ at: 0, dur: 3.3, zoom: '+0.12' });
  s.area(au, { color: '#4DB2EC', fill: 0.2, strokeWidth: 2.2, glow: 0.5, at: 2.25 });
  s.pin(syd, 'Sydney', { at: 2.55, kind: 'pulse', textSize: 34 });
  const arc = s.line(s.arc(syd, ams), { color: '#EDEDED', width: 4, glow: 0.6 });
  arc.draw({ at: 3.35, dur: 2.25, ease: 'inOutSine' });
  s.camera.to({ center: [70, 22], zoom: 2.3 }, { at: 3.3, dur: 1.2, ease: 'inOutSine' });
  s.camera.to({ center: [8, 50.5], zoom: 3.9 }, { at: 4.5, dur: 1.4, ease: 'inOutSine' });
  s.area(nl, { color: '#4DB2EC', fill: 0.3, strokeWidth: 2.2, glow: 0.5, at: 5.45 });
  s.pin(ams, 'Amsterdam', { at: 5.6, kind: 'pulse', textSize: 34 });
};
