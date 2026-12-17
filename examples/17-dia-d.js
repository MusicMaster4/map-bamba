// Dia D, 6 de junho de 1944: as cinco forças navais saem da área de reunião ao sul da ilha de Wight
// ("Area Z", apelidada de Piccadilly Circus) e seguem pelos canais varridos até as cinco praias da Normandia.
// Fontes: Wikipedia, "Normandy landings" (divisões por praia, horários: Utah e Omaha a partir de 06h30,
// Gold 07h25, Sword 07h30, Juno atrasada pelo mar; total desembarcado 156.115); posição da Area Z:
// ~13 milhas a sudeste da ilha de Wight (HistoryNet, "D-Day's Mighty Host"; J. Balkoski, "Beyond the
// Beachhead": um círculo de 10 milhas onde todas as rotas se encontravam). Praias: setores do OpenStreetMap.
// As setas são esquemáticas (rumo geral de cada força, não a derrota exata de cada navio).
export const config = {
  duration: 18, labels: 'places', roads: false, rail: false, hillshade: 0.35,
  lang: 'pt', locale: 'pt-BR', credit: 'Fontes: Wikipedia, HistoryNet',
};

const Z = [-1.07, 50.43]; // Area Z, ~13 mi a SE de St Catherine's Point
// [praia, sub, ponto na praia, saída da Area Z (cada força no seu par de canais), dobra no meio]
// [praia, sub, ponto na praia, saída da Area Z (cada força no seu par de canais), dobra no meio, hora do 1º desembarque]
const BEACHES = [
  ['Utah', 'EUA · 6h30', [-1.175, 49.415], [-1.22, 50.36], [-1.32, 49.85], '06:30'],
  ['Omaha', 'EUA · 6h30', [-0.88, 49.37], [-1.13, 50.34], [-1.02, 49.85], '06:30'],
  ['Gold', 'Reino Unido · 7h25', [-0.56, 49.345], [-1.04, 50.34], [-0.74, 49.86], '07:25'],
  ['Juno', 'Canadá · 7h49', [-0.40, 49.335], [-0.95, 50.35], [-0.5, 49.88], '07:49'],
  ['Sword', 'Reino Unido · 7h30', [-0.27, 49.295], [-0.86, 50.37], [-0.31, 49.88], '07:30'],
];

export default async (s) => {
  s.camera.set({ center: [-0.8, 49.95], zoom: 8.45, pitch: 0, bearing: 0 });
  s.camera.to({ center: [-0.76, 49.8], zoom: 8.4, pitch: 26 }, { at: 1, dur: 8 });
  s.camera.to({ center: [-0.72, 49.55], zoom: 9.2, pitch: 36 }, { at: 9.4, dur: 7.6 });
  s.camera.breathe({ at: 0 });

  // the meeting circle the whole fleet passed through
  s.ripple(Z, { at: 0.6, dur: 2.2, radius: 8, count: 1, rings: [8], fill: false, width: 1.2 });
  s.label(Z, 'Area Z', { at: 0.9, sub: '5 de junho, noite' });

  // each arrow lands in the order of its beach's first landing (1 h of the morning ≈ 1.8 s of film)
  const DUR = 4.6;
  const arrows = BEACHES.map(([name, sub, beach, from, mid, hhmm], i) => {
    const [h, m] = hhmm.split(':').map(Number);
    const lands = 6.6 + ((h * 60 + m - 390) / 60) * 1.8 + i * 0.12;
    const arrow = s.thrust([from, mid, beach], { at: lands - DUR, dur: DUR, width: 7.5 });
    s.pin(beach, name, { at: arrow.timeAt(0.97), sub });
    return arrow;
  });

  s.caption('6 de junho de 1944', { at: 1.2, pos: 'tl' });
  s.counter({ at: 9, to: 156115, unit: 'soldados desembarcados no Dia D', pos: 'bl', dur: 3.5 });
  return arrows;
};
