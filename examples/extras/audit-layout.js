// Test fixture for the layout checks (src/runtime/audit/layout.js): a deliberately broken scene.
// Every line below provokes one finding of `bamba check` (named in its comment). Not a video.
// Sides are given explicitly so the automatic label placement cannot repair what is broken on purpose.
export const config = { duration: 10, labels: 'none', roads: false, lang: 'pt', locale: 'pt-BR' };

export default async (s) => {
  const C = [-9.15, 38.72];
  s.camera.set({ center: C, zoom: 12 });
  s.camera.to({ center: [-9.0, 38.9], zoom: 12 }, { at: 8, dur: 1 }); // a late, quick move away (for "brief" below)
  // stage px (1920×1080, static camera) → [lng, lat], so the layout below reads as screen positions
  const P = (x, y) => [C[0] + (x - 960) * 0.000172, C[1] - (y - 540) * 0.000134];

  s.pin(P(400, 300), 'Alfama', { side: 'right', at: 0.5 });                         // error: labels overlap (one hides the other)
  s.pin(P(404, 304), 'Alfama velha', { kind: 'none', side: 'right', at: 0.7 });       //   ↑ (its partner)
  s.pin(P(400, 480), 'Graça', { side: 'right', at: 0.5 });                           // warn: labels overlap
  s.pin(P(470, 498), 'Mouraria', { kind: 'none', side: 'left', at: 0.7 });           //   ↑ (its partner)
  s.pin(P(400, 700), 'Baixa', { side: 'right', at: 0.5 });                           // warn: label covers the dot of another pin
  s.pin(P(445, 700), null, { at: 0.5 });                                             //   ↑ (the covered dot)
  s.pin(P(1300, 300), null, { at: 0.5, kind: 'ring' });                              // warn: two dots on top of each other
  s.pin(P(1303, 302), null, { at: 0.5 });                                            //   ↑ (its twin)
  s.pin(P(1855, 520), 'Parque das Nações', { side: 'right', at: 0.5 });              // error: label cut by the frame edge
  s.pin(P(1500, 72), 'Olivais', { side: 'top', at: 0.5 });                           // hint: label inside the safe margin
  s.text('Lisboa · 2025', { pos: 'br', offset: [0, 58], at: 0.3, end: 3 });          // warn: screen text over the credit line
  s.pin(P(1885, 1042), 'Belém', { side: 'left', at: 4 });                            // warn: label on the credit line
  s.pin(P(960, 540), 'Depois do fim', { at: 10.5 });                                 // error: starts after the end
  s.pin(P(960, 620), 'Nunca', { at: 3, end: 2 });                                    // error: ends before it starts
  s.pin([-46.63, -23.55], 'São Paulo', { side: 'right', at: 0.5 });                  // error: never inside the frame
  s.pin(P(1100, 820), 'Cais do Sodré', { side: 'right', at: 7 });                    // warn: on screen too briefly (camera leaves at 8 s)
  const road = s.line([P(700, 920), P(5000, 920)], { at: 0.5 });                     // (shown whole: only the mover matters)
  s.mover(road, { at: 1, dur: 6, icon: 'car' });                                     // warn: mover outside the frame most of its trip
  s.pin(P(700, 400), 'Rossio', { side: 'right', at: 0.5, kind: 'ring' });            // hint: a line draws its head under a label
  s.line([P(718, 400), P(790, 400)]).draw({ at: 1.5, dur: 3, ease: 'linear' });      //   ↑ (the line, drawing slowly)
};
