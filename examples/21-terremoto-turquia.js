// O terremoto de 6 de fevereiro de 2023 na Turquia: o golpe, a ruptura correndo pela falha até Antakya.
// Fonte: USGS, evento us6000jllz — M 7,8, 01h17min34 UTC (04h17 locais), epicentro 37,226° N 37,014° E,
// 10 km de profundidade (earthquake.usgs.gov/earthquakes/eventpage/us6000jllz). A ruptura correu pela
// Falha da Anatólia Oriental nos dois sentidos; o traçado aqui é aproximado, pelas cidades que a falha
// atravessa (posições: OpenStreetMap, s.geocode). Relevo: Copernicus DEM.
//
// Câmera: o quadro leva o golpe uma vez (shake), segue a ruptura para o sudoeste inclinando nas curvas da
// falha (follow com bank), corta seco para Antakya e fecha a lente sobre a cidade (dolly zoom): Antakya fica do
// mesmo tamanho enquanto as montanhas atrás dela se aproximam.
export const config = {
  duration: 18, terrain: 1.5, hillshade: 0.7, labels: 'none',
  lang: 'pt', locale: 'pt-BR', credit: 'Dados: USGS',
};

const EPI = [37.014, 37.226];
// a falha de nordeste a sudoeste, pelas cidades que ela atravessa
const NE = ['Çelikhan, Adıyaman', 'Gölbaşı, Adıyaman', 'Pazarcık, Kahramanmaraş'];
const SW = ['Türkoğlu, Kahramanmaraş', 'Nurdağı, Gaziantep', 'İslahiye, Gaziantep', 'Hassa, Hatay', 'Kırıkhan, Hatay', 'Antakya, Hatay'];

export default async (s) => {
  const ne = [], sw = [];
  for (const q of NE) ne.push(await s.geocode(q));
  for (const q of SW) sw.push(await s.geocode(q));
  const antakya = sw.at(-1), junction = sw[0];
  const km = Math.round(s.geo.haversine(EPI, antakya));

  // the rupture: from the epicentre onto the fault, then both ways along it
  const northeast = s.line([EPI, junction, ...ne.slice().reverse()], { width: 3.2, glow: 0.7 });
  const southwest = s.line([EPI, ...sw], { width: 3.2, glow: 0.7 });
  northeast.draw({ at: 2.5, dur: 3.4, ease: 'outSine' });
  southwest.draw({ at: 2.5, dur: 7.4, ease: 'inOutSine' });

  // 1 · the night of the quake: a held regional view that takes the hit
  s.camera.set({ center: EPI, zoom: 7.7, pitch: 48, bearing: 215 });
  s.camera.drift({ at: 0, dur: 2.6, zoom: '+0.12' });
  s.camera.shake({ at: 2.0, dur: 1.4, strength: 1.7, seed: 3 });
  s.ping(EPI, { at: 1.95, count: 3, every: 0.45, size: 200 });
  s.pin(EPI, 'Epicentro', { kind: 'dot', side: 'left', at: 2.3, end: 5.3, sub: 'M 7,8 · 10 km de profundidade' }); // leaves before the follow carries it under the caption

  // 2 · ride the rupture south-west, banking with the bends of the fault
  s.camera.follow(southwest, { at: 4.2, dur: 5.7, blend: 1.6, zoom: 9.1, pitch: 60, bearing: 'auto', bank: 0.8, lag: 0.7, settle: 2.2 });

  // 3 · cut to the city, already moving: the lens closes, the mountains close in
  const CUT = 10.6;
  s.camera.cut({ center: antakya, zoom: 13.3, pitch: 66, bearing: 228, fov: 58, offset: [0, 0.04] }, { at: CUT });
  s.camera.dolly({ at: CUT, dur: 6.2, fov: 15, ease: 'inOutSine' });
  s.camera.breathe({ at: CUT, amount: 0.6 });

  s.pin(antakya, 'Antakya', { kind: 'dot', at: CUT + 0.6, sub: `Hatay · a ${km} km do epicentro` });
  s.caption('6 de fevereiro de 2023, 04h17', { at: 0.5, end: 4.2, sub: 'Kahramanmaraş, Turquia' });
  s.caption('A ruptura corre pela Falha da Anatólia Oriental', { at: 4.8, end: CUT - 1.1 });
};
