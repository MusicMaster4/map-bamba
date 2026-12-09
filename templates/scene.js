// A map-bamba scene. Check it with:  node bin/bamba.js check scenes/<this file>   (sheet = the same, with pictures)
// API by topic: node bin/bamba.js help camera | line | area | points | pins | text      Guide: AGENTS.md
export const config = { duration: 20, buildings: '3d', lang: 'en', locale: 'en-US' };

export default async (s) => {
  // 1 · real data (cached on disk after the first run)
  const route = await s.route(['Trafalgar Square, London', 'Tower Bridge, London']);
  const [from, to] = route.stops;
  const line = s.line(route, { width: 6, glow: 0.7 });
  line.draw({ at: 2.5, dur: 11 });

  // 2 · camera: establish the whole trip, then a shot that grows with the line. Never a frozen frame.
  s.camera.set({ fit: route, padding: 230 });
  s.camera.breathe();                                    // tiny hand-held life under every hold
  s.camera.track(line, { pitch: 30, bearing: -10, padding: 200 });   // close on the start, pulls back as the line grows

  // 3 · things on the map: graphic devices say "here" and "done" without words
  s.mover(line, { icon: 'arrow', size: 34 });
  s.pin(from, 'Trafalgar Square', { at: 0.8, kind: 'ring' });
  s.pin(to, 'Tower Bridge', { at: line.timeAt(to) - 0.6 });
  s.ping(to, { at: line.timeAt(to) });                   // sonar rings on arrival
  line.flow({ at: 15, count: 3, dur: 2.5, dim: 0.7 });   // light keeps travelling the finished route

  // 4 · words and numbers: small, in a corner, real
  s.caption('Trafalgar Square to Tower Bridge', { at: 0.6, end: 6, sub: 'Along the north bank of the Thames' });
  s.counter({ follow: line, to: route.km, unit: 'km', decimals: 1, pos: 'br', roll: true });
};
