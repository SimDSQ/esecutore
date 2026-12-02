// Strumenti comuni dei test: generatore ripetibile, quantizzazione, controllo delle battute nel MusicXML.
import { quantizeIdea } from '../../web/js/quantize.js';
import { buildMusicXML } from '../../web/js/musicxml.js';

/** Generatore pseudo-casuale ripetibile (i test danno sempre lo stesso risultato) */
export function rng(seed) {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const gauss = () => { let t = 0; for (let k = 0; k < 6; k++) t += rnd(); return (t - 3) / 1.2; };
  return { rnd, gauss };
}

/** Idea minima per il quantizzatore */
export function ideaOf({ notes, hands = null, pedal = [], beats, meter = '4/4', pickup = 0 }) {
  return { notes, hands, pedal, beats, duration: Math.max(...notes.map(n => n.off)) + 0.3, settings: { meter, pickup } };
}

/** Quantizza e scrive: restituisce anche dove è finita ogni nota (in movimenti) */
export function write(idea, style = 'rational') {
  const q = quantizeIdea(idea, { style });
  const where = new Map();
  for (const st of q.staves) for (const c of st.chords.concat(st.lower || [])) for (const i of c.ids) where.set(i, c.start / q.L);
  return { q, where, xml: buildMusicXML(idea, q, null) };
}

/** Percentuale di note scritte esattamente dove le si intendeva */
export function accuracy(where, intended) {
  let ok = 0;
  intended.forEach((b, i) => { if (Math.abs((where.get(i) ?? -99) - b) < 1e-6) ok++; });
  return Math.round(100 * ok / intended.length);
}

/** Note (non accordi, non abbellimenti) di un certo valore nel MusicXML */
export function countType(xml, type) {
  return [...xml.matchAll(/<note>([\s\S]*?)<\/note>/g)].map(m => m[1])
    .filter(n => !/<chord\/>|<grace|<rest/.test(n) && n.includes(`<type>${type}</type>`)).length;
}

/** Ogni voce di ogni battuta deve durare quanto la battuta (note + pause + spazi invisibili) */
export function checkBars(xml) {
  let bad = 0, bars = 0, twoVoiceBars = 0, tuplets = 0;
  const time = xml.match(/<beats>(\d+)<\/beats><beat-type>(\d+)<\/beat-type>/);
  const full = time ? (+time[1] * 48 * 4) / +time[2] : 192;
  for (const m of xml.matchAll(/<measure number="(-?\d+)"([^>]*)>([\s\S]*?)<\/measure>/g)) {
    bars++;
    const sums = new Map();
    for (const el of m[3].matchAll(/<(note|forward)>([\s\S]*?)<\/\1>/g)) {
      const x = el[2];
      if (/<chord\/>|<grace/.test(x)) continue;
      const v = +(x.match(/<voice>(\d+)<\/voice>/) || [0, 0])[1];
      sums.set(v, (sums.get(v) || 0) + +(x.match(/<duration>(\d+)<\/duration>/) || [0, 0])[1]);
      if (/<time-modification>/.test(x)) tuplets++;
    }
    const len = Math.max(...sums.values());
    const expect = /implicit="yes"/.test(m[2]) ? len : full;
    if ([...sums.values()].some(d => d !== expect)) bad++;
    if ([...sums.keys()].some(v => v === 2 || v === 6)) twoVoiceBars++;
  }
  return { bad, bars, twoVoiceBars, tuplets };
}
