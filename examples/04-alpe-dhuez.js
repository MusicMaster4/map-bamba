// Relevo 2.5D: a subida do Alpe d'Huez e suas 21 curvas, sobre terreno real.
// The camera cranes down into the valley, then keeps the growing climb framed while it swings round the
// mountain; an elevation profile (real DEM heights from Open-Meteo, sampled along the route) fills in step.
export const config = { duration: 20, terrain: 1.4, hillshade: 0.6, labels: { cities: true }, lang: 'pt', locale: 'pt-BR', credit: 'Altitude: Copernicus DEM via Open-Meteo' };

export default async (s) => {
  const route = await s.route([[6.0403, 45.057], [6.0711, 45.0925]]);
  const [base, top] = route.stops;

  // 60 points evenly spaced along the road → one elevation request (cached after the first run)
  const c = route.geometry.coordinates, cum = [0];
  for (let i = 1; i < c.length; i++) cum.push(cum[i - 1] + s.geo.haversine(c[i - 1], c[i]));
  const kms = Array.from({ length: 60 }, (_, i) => (i / 59) * cum.at(-1));
  const at = (km) => { const i = Math.max(1, cum.findIndex((d) => d >= km)); const f = (km - cum[i - 1]) / (cum[i] - cum[i - 1] || 1); return [c[i - 1][0] + (c[i][0] - c[i - 1][0]) * f, c[i - 1][1] + (c[i][1] - c[i - 1][1]) * f]; };
  const pts = kms.map(at), f5 = (v) => v.toFixed(5);
  const { elevation } = await s.load(`https://api.open-meteo.com/v1/elevation?latitude=${pts.map((p) => f5(p[1])).join(',')}&longitude=${pts.map((p) => f5(p[0])).join(',')}`);
  const fmt = (m) => `${Math.round(m).toLocaleString('pt-BR')} m`;

  const line = s.line(route, { color: s.c.amber, width: 5, glow: 0.45 });

  s.camera.set({ center: [6.05, 45.072], zoom: 11.4, pitch: 0, bearing: 0 });
  s.camera.crane({ center: [6.047, 45.07], zoom: 13.6, pitch: 64, bearing: 44 }, { at: 0.4, dur: 4.8 });
  line.draw({ at: 4.4, dur: 11.6 });
  s.camera.track(line, { pitch: 64, maxZoom: 13.9, padding: { top: 230, bottom: 300, left: 360, right: 360 } });
  s.camera.orbit({ at: 4.4, dur: 15.6, by: -58, ease: 'inOutSine' });

  s.mover(line, { icon: 'dot', size: 26, color: s.c.paper });
  s.pin(base, "Le Bourg-d'Oisans", { at: 2.6, sub: fmt(elevation[0]), kind: 'stem', color: s.c.amber });
  s.pin(top, "Alpe d'Huez", { at: 15.6, sub: fmt(elevation.at(-1)), kind: 'stem', color: s.c.amber });

  s.caption("Alpe d'Huez", { at: 0.6, end: 3.7, sub: '21 curvas' });
  s.profile(line, kms.map((km, i) => [km, elevation[i]]), { at: 4.4, pos: 'bl', unit: 'm', label: 'Altitude', height: 96, color: s.c.amber });
  s.counter({ follow: line, to: route.km, unit: 'km', decimals: 1, at: 4.4, pos: 'br', label: 'de subida' });
};
