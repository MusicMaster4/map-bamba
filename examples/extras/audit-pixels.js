// Fixture for `bamba check --deep`: a deliberately bad scene in which each pixel check fires once.
//   node bin/bamba.js check examples/extras/audit-pixels.js --deep
// Not a film: every problem below is on purpose (the line that provokes each finding says which).
export const config = { duration: 16, labels: 'none', lang: 'pt', locale: 'pt-BR' };

export default async (s) => {
  const rio = [-43.2, -22.92], niteroi = [-43.1, -22.9];

  // px:frozen — 0–4.5 s: the camera is set and nothing moves (no drift, no breathe) once the text is in
  s.camera.set({ center: rio, zoom: 10.5 });

  // px:leg — dark grey text on the dark theme: contrast ~1.3:1
  s.caption('Baía de Guanabara', { at: 0.3, end: 4.6, pos: 'tl', color: '#2b2b2b' });

  // px:pop — no entrance: in 'none' with dur 0, it is simply there from one frame to the next
  s.text('agora', { at: 2.0, dur: 0, in: 'none', end: 4.6, pos: 'tr' });

  // px:over — a label set right on top of a bright drawn line
  const line = s.line([[-43.32, -22.95], [-43.02, -22.95]], { width: 9, color: s.c.amber, glow: 0 });
  line.draw({ at: 4.8, dur: 0.8 });
  s.pin([-43.25, -22.95], 'Linha', { at: 5.8, end: 8.6, kind: 'none', side: 'center', style: 'city' });
  s.camera.to({ center: niteroi, zoom: 10.8 }, { at: 4.6, dur: 4 });

  // px:empty — a hard cut to open water, held at a high zoom for several seconds
  s.camera.to({ center: [-30, -20], zoom: 9 }, { at: 9, dur: 0 });
  s.camera.drift({ at: 9, dur: 3, zoom: '+0.2' });

  // px:bright — back on land with a huge, opaque, white fill over most of the frame (dark theme)
  s.camera.to({ center: rio, zoom: 8 }, { at: 12, dur: 0 });
  s.camera.drift({ at: 12, dur: 4, zoom: '+0.15' });
  s.area({ type: 'Polygon', coordinates: [[[-46, -25], [-40, -25], [-40, -20.5], [-46, -20.5], [-46, -25]]] }, { color: '#f4f4f4', fill: 0.95, stroke: false, at: 12.2, dur: 0.6 });
};
