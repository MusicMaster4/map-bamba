// Voo contínuo em 3D pela Avenida Paulista, do Paraíso à Consolação, passando por cinco marcos reais.
// Dados: OpenStreetMap (prédios 3D com alturas reais; marcos via s.geocode/Nominatim; o eixo da avenida é a
// rota de bicicleta real do OSRM entre as duas praças das pontas, que segue o canteiro central).
export const config = { duration: 20, buildings: '3d', labels: { streets: true }, lang: 'pt', locale: 'pt-BR' };

const LANDMARKS = [ // de leste a oeste, na ordem do voo
  { q: 'Casa das Rosas, Avenida Paulista, São Paulo', name: 'Casa das Rosas' },
  { q: 'Fundação Cásper Líbero, Avenida Paulista, São Paulo', name: 'Fundação Cásper Líbero' },
  { q: 'Edifício Fiesp, Avenida Paulista, São Paulo', name: 'Fiesp' },
  { q: 'Museu de Arte de São Paulo, Avenida Paulista', name: 'MASP' },
  { q: 'Conjunto Nacional, Avenida Paulista, São Paulo', name: 'Conjunto Nacional' },
];

export default async (s) => {
  // the avenue end to end: one continuous path, so it can draw and then flow
  const avenue = await s.route(['Praça Oswaldo Cruz, São Paulo', 'Praça do Ciclista, São Paulo'], { profile: 'bike' });
  const marks = [];
  for (const m of LANDMARKS) marks.push({ ...m, p: await s.geocode(m.q) });

  const [A, B] = avenue.stops, H = s.geo.bearing(A, B); // heading along the avenue, flying west (≈ -48°)
  // each landmark is framed on the third of the side of the avenue it stands on
  const side = (p) => Math.sign(Math.sin(((s.geo.bearing(A, p) - H) * Math.PI) / 180)); // -1 left, +1 right
  const view = (m, i) => ({ center: m.p, zoom: 16.7, pitch: 62, bearing: H + (i % 2 ? 8 : -8), offset: [side(m.p) * 0.17, 0.06] });
  const [w, so, e, n] = s.geo.bbox(avenue), mid = [(w + e) / 2, (so + n) / 2];
  const wide = { center: [mid[0] * 0.7 + A[0] * 0.3, mid[1] * 0.7 + A[1] * 0.3], zoom: 15.55, pitch: 58, bearing: H + 62, offset: [0, 0.06] };

  // crane down onto the first landmark, then one unbroken flight past the others that opens into a wide shot
  s.camera.set({ center: mid, zoom: 14.6, pitch: 0, bearing: H - 40 });
  s.camera.crane(view(marks[0], 0), { at: 0, dur: 4.6 });
  s.camera.path([...marks.slice(1).map((m, i) => view(m, i + 1)), wide], { at: 4.2, dur: 13.6, linger: 0.3, curve: 0.8 });
  s.camera.orbit({ at: 17.4, dur: 3.1, by: 4, ease: 'outSine' });
  s.buildingsRise({ at: 0.2, dur: 2.8 });

  // the line runs just ahead of the camera; each numbered pin lands as its head gets there
  const line = s.line(avenue, { width: 5, glow: 0.8 });
  line.draw({ at: 3.6, dur: 10.4, ease: 'linear' });
  line.flow({ at: 14.2, count: 5, dur: 4 });
  for (const m of marks) s.pin(m.p, m.name, { kind: 'num', at: line.timeAt(m.p) });

  const km = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }).format(avenue.km);
  s.caption('Avenida Paulista', { at: 0.8, end: 4, sub: 'São Paulo' });
  s.caption(`${km} km do Paraíso à Consolação`, { at: 16.4 });
};
