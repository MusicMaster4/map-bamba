// O som mais alto da história: a explosão do Krakatoa (27/08/1883, 10h02) e até onde ela foi ouvida.
// Fonte: Royal Society, "The Eruption of Krakatoa and Subsequent Phenomena" (Symons, 1888), tabela dos
// lugares onde as explosões foram ouvidas, distâncias em milhas inglesas (transcrita em
// universalcompendium.com/tables/science/krak.htm). Hora da explosão: Wikipedia, "1883 eruption of Krakatoa".
// Posições: OpenStreetMap (s.geocode).
export const config = {
  duration: 20, globe: true, labels: 'none', roads: false,
  lang: 'pt', locale: 'pt-BR', credit: 'Dados: Royal Society (1888)',
};

// [nome na tela, busca, milhas até o Krakatoa segundo a Royal Society]
const HEARD = [
  ['Batávia', 'Jakarta, Indonesia', 94],
  ['Palembang', 'Palembang, Indonesia', 228],
  ['Semarang', 'Semarang, Indonesia', 346],
  ['Pontianak', 'Pontianak, Indonesia', 493],
  ['Surabaya', 'Surabaya, Indonesia', 507],
  ['Padang', 'Padang, Indonesia', 512],
  ['Singapura', 'Singapore', 522],
  ['Banjarmasin', 'Banjarmasin, Indonesia', 666],
  ['Lombok', 'Mataram, Nusa Tenggara Barat', 790],
  ['Penang', 'George Town, Penang', 868],
  ['Makassar', 'Makassar, Indonesia', 969],
  ['Labuan', 'Labuan, Malaysia', 1037],
  ['Saigon', 'Ho Chi Minh City, Vietnam', 1164],
  ['Elopura', 'Sandakan, Sabah', 1210],
  ['Cossack', 'Cossack, Western Australia', 1286],
  ['Mergui', 'Myeik, Myanmar', 1366],
  ['Bangkok', 'Bangkok, Thailand', 1413],
  ['Manado', 'Manado, Indonesia', 1435],
  ['Tavoy', 'Dawei, Myanmar', 1478],
  ['Port Blair', 'Port Blair, Andaman and Nicobar Islands', 1500],
  ['Geraldton', 'Geraldton, Western Australia', 1675],
  ['Manila', 'Manila, Philippines', 1804],
  ['Batticaloa', 'Batticaloa, Sri Lanka', 1888],
  ['Perth', 'Perth, Western Australia', 1902],
  ['Galle', 'Galle, Sri Lanka', 1932],
  ['Dorey', 'Manokwari, Indonesia', 2014],
  ['Daly Waters', 'Daly Waters, Northern Territory', 2023],
  ['Mannar', 'Mannar, Sri Lanka', 2047],
  ['Alice Springs', 'Alice Springs, Northern Territory', 2233],
  ['Diego Garcia', 'Diego Garcia', 2267],
  ['Rodrigues', 'Port Mathurin, Rodrigues', 2968],
];
const NAMED = ['Singapura', 'Manila', 'Perth', 'Alice Springs', 'Rodrigues'];
const MI = 1.609344;

export default async (s) => {
  const K = await s.geocode('Krakatau, Lampung, Indonesia');
  const places = [];
  for (const [name, q, mi] of HEARD) {
    const p = await s.geocode(q);
    // km: from the drawn position (so the dot lights exactly as the wave passes it); source: the 1888 figure
    places.push({ name, lng: p[0], lat: p[1], km: s.geo.haversine(K, p), source: Math.round(mi * MI) });
  }
  const far = places.at(-1); // Rodrigues: the farthest place where it was heard

  // The sound: waves out past Rodrigues (they fade as they go), a ring every 1.000 km lights as the first passes.
  const BANG = 2.2, WAVE = 20;
  const ripple = s.ripple(K, { at: BANG, dur: WAVE, radius: 5300, count: 3, every: 0.7, rings: [1000, 2000, 3000, 4000], fill: false });
  // the moment the first wave reaches a distance: ripple.radiusAt(t) inverted by bisection
  const reach = (km) => {
    let lo = BANG, hi = BANG + WAVE;
    for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (ripple.radiusAt(m) < km) lo = m; else hi = m; }
    return hi;
  };

  // camera: close on the Sunda Strait, then pulls back with the front (half a second ahead of it),
  // so the wave always sits inside the frame; the pull-back lands as the front reaches Rodrigues
  const Z0 = 6.4, LEAD = 0.5, T0 = BANG - LEAD, T1 = reach(far.km);
  const fit = (km) => Math.log2(40000 / Math.max(km, 1)); // zoom at which a radius of `km` fills ~40 % of the height
  const Z1 = fit(far.km), zoomAt = (t) => Math.min(Z0, fit(ripple.radiusAt(t + LEAD)));
  s.camera.set({ center: K, zoom: Z0, pitch: 38, bearing: -12 });
  s.camera.drift({ at: 0, dur: T0, zoom: '+0.1' });
  s.camera.to({ zoom: Z1, pitch: 0, bearing: 0 }, { at: T0, dur: T1 - T0, ease: (p) => (Z0 - zoomAt(T0 + p * (T1 - T0))) / (Z0 - Z1) });
  // the held globe keeps turning and breathing
  s.camera.to({ zoom: '-0.08', bearing: '+5' }, { at: T1, dur: 20 - T1, ease: 'linear' });
  s.camera.breathe({ at: T1 - 1, dur: 21 - T1 });

  // the eruption
  s.spotlight(K, { at: 0.2, end: BANG + 0.4, radius: 200 });
  s.ping(K, { at: BANG - 0.35, count: 4, every: 0.4, size: 220 });
  s.pin(K, 'Krakatoa', { kind: 'dot', at: 0.7, side: 'right' });

  // every place on the Royal Society list lights up the moment the first wave reaches it
  s.points(places, { at: (d) => reach(d.km), size: 5, pulse: 1.2, glow: 0.8, decay: { dur: 3, to: 0.7 } });
  for (const d of places.filter((d) => NAMED.includes(d.name))) {
    s.pin([d.lng, d.lat], d.name, { kind: 'none', at: reach(d.km) + 0.1, style: 'city', sub: d === far ? '“como canhões ao longe”' : undefined });
  }
  // ring labels, on the empty ocean south of Java (bearing 195°)
  const along = (km, deg) => s.geo.circle(K, km, 360).geometry.coordinates[0][deg];
  for (const km of [1000, 2000, 3000, 4000]) s.label(along(km, 195), `${km.toLocaleString('pt-BR')} km`, { style: 'tag', at: reach(km) + 0.2 });

  // Rodrigues, then the audible limit traced round from it: a true geodesic circle of 4.777 km
  const end = reach(far.km), FAR = [far.lng, far.lat];
  s.spotlight(FAR, { at: end - 0.8, end: end + 1.2, radius: 150 });
  const ring = s.geo.circle(K, far.km, 240).geometry.coordinates[0], k = Math.round((s.geo.bearing(K, FAR) / 360) * 240);
  s.line([...ring.slice(k), ...ring.slice(1, k + 1)], { width: 2.2, glow: 0.7 }).draw({ at: end + 0.3, dur: 3.2 });

  s.caption('Krakatoa, 1883', { at: 0.5, sub: '27 de agosto, 10h02' });
  // the front's radius, stopping at the Royal Society's figure for Rodrigues (2.968 mi = 4.777 km)
  s.counter({ value: (t) => Math.min(ripple.radiusAt(t), far.source), at: BANG, roll: true, unit: 'km', label: 'até onde o som foi ouvido', pos: 'br' });
  s.scalebar({ pos: 'tr', at: 0.5 });

};
