// O prédio mais alto do Brasil, ontem e hoje: o Mirante do Vale (São Paulo, 170 m, 1960), recordista
// por 54 anos, e a One Tower (Balneário Camboriú, 290 m, 2022). Um filme de cidade 2.5D com o acabamento
// de config.post: tilt-shift que acompanha a inclinação da câmera, grade discreto, letterbox 2.39 e um
// dip sobre o corte entre as duas cidades.
// Dados: alturas e anos — Wikipédia ("Edifício Mirante do Vale"; "One Tower"; "Lista de arranha-céus do
// Brasil") e CTBUH Skyscraper Center; o Mirante do Vale perdeu o posto em 2014 para o Millennium Palace
// (177 m, Balneário Camboriú). Prédios e alturas no mapa: OpenStreetMap; locais via s.place (Nominatim).
export const config = {
  duration: 18, buildings: '3d', lang: 'pt', locale: 'pt-BR',
  post: { tiltShift: 0.7, grade: 'warm', letterbox: 2.39 },
};

export default async (s) => {
  const mirante = await s.place('Edifício Mirante do Vale, São Paulo');
  const one = await s.place('One Tower, Balneário Camboriú');
  const sp = mirante.center, bc = one.center;

  // São Paulo: crane down onto the Vale do Anhangabaú and lean around the old record holder
  s.camera.set({ center: sp, zoom: 14.6, pitch: 0, bearing: -30 });
  s.camera.crane({ center: sp, zoom: 16.1, pitch: 62, bearing: 18, offset: [0.12, 0.1] }, { at: 0, dur: 5 });
  s.camera.orbit({ at: 4.6, dur: 3.6, by: 10, ease: 'inOutSine' });
  s.buildingsRise({ at: 0.3, dur: 2.6 });
  s.extrude(mirante, { height: 170, color: s.c.accent, at: 3, dur: 1.6 });
  s.pin(sp, 'Mirante do Vale', { kind: 'stem', stem: 54, alt: 170, altGrow: true, color: s.c.paper, sub: '170 m · 1960', at: 3, dur: 1.6, end: 7.4 });
  s.caption('São Paulo', { at: 0.9, end: 6.9, sub: 'O prédio mais alto do Brasil de 1960 a 2014' });

  // the cut, hidden in a dip to the background
  s.transition({ at: 8.2, dur: 1.1, kind: 'dip' });
  s.camera.to({ center: bc, zoom: 16.3, pitch: 64, bearing: 8, offset: [-0.12, 0.2] }, { at: 8.2, dur: 0 });
  s.camera.to({ zoom: '+0.15', bearing: '+24' }, { at: 8.2, dur: 9.8, ease: 'outSine' });
  s.extrude(one, { height: 290, color: s.c.accent, at: 9.6, dur: 1.8 });
  s.pin(bc, 'One Tower', { kind: 'stem', stem: 54, alt: 290, altGrow: true, color: s.c.paper, sub: '290 m · 2022', at: 9.6, dur: 1.8 });
  s.caption('Balneário Camboriú', { at: 9.1, end: 13.6, sub: 'Recorde atual, desde 2022' });
  s.caption('120 m acima do recorde de 1960', { at: 14.2 });
};
