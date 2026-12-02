// Il copista: rubato e rubato della melodia non diventano ritmi strani; l'andatura ternaria diventa 6/8 · 9/8 · 12/8.
import test from 'node:test';
import assert from 'node:assert/strict';
import { trackBeats, detectFeel } from '../web/js/tempo.js';
import { rng, ideaOf, write, accuracy, countType, checkBars } from './helpers/score.mjs';

/** Valzer romantico suonato con rubato: sinistra basso + 2 accordi, destra melodia da un vocabolario di ritmi */
function waltz(bars = 24) {
  const { rnd, gauss } = rng(3);
  const vocab = [[[0, 1], [1, 1], [2, 1]], [[0, 1], [1, 0.5], [1.5, 0.5], [2, 1]], [[0, 2], [2, 1]], [[0, 1.5], [1.5, 0.5], [2, 1]],
    [[0, 0.5], [0.5, 0.5], [1, 0.5], [1.5, 0.5], [2, 1]], [[0, 3]], [[0, 1], [1, 1.5], [2.5, 0.5]], [[0, 0.75], [0.75, 0.25], [1, 1], [2, 1]]];
  const notes = [], intended = [], hands = [];
  const bpmAt = b => 88 * (1 + 0.1 * Math.sin(b / 7) + 0.05 * Math.sin(b / 2.3));
  const timeOf = b => { let t = 0; for (let x = 0; x < b; x += 0.01) t += Math.min(0.01, b - x) * 60 / bpmAt(x); return t; };
  const scale = [60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79];
  let mel = 7;
  for (let bar = 0; bar < bars; bar++) {
    const b0 = bar * 3, root = [48, 43, 45, 41, 48, 43, 50, 43][bar % 8];
    for (const [k, ps] of [[0, [root - 12]], [1, [root, root + 4, root + 7]], [2, [root, root + 4, root + 7]]]) for (const p of ps) {
      const t = timeOf(b0 + k) + gauss() * 0.012;
      notes.push({ p, v: 60 + Math.round(rnd() * 15), on: t, off: t + 0.08 + rnd() * 0.06 }); intended.push(b0 + k); hands.push(1);
    }
    for (const [pos] of vocab[Math.floor(rnd() * vocab.length)]) {
      mel = Math.max(0, Math.min(scale.length - 1, mel + Math.round(gauss() * 1.5)));
      let dev = gauss() * 0.03;
      if (pos % 1 === 0.5 && rnd() < 0.7) dev -= 0.08;                 // crome in levare anticipate
      if (pos % 1 === 0 && rnd() < 0.6) dev += 0.10 + rnd() * 0.07;    // la melodia arriva dopo il basso
      const t = timeOf(b0 + pos + dev);
      notes.push({ p: scale[mel] + 12, v: 70 + Math.round(rnd() * 20), on: t, off: t + 0.1 + rnd() * 0.12 }); intended.push(b0 + pos); hands.push(0);
    }
  }
  const order = notes.map((_, i) => i).sort((a, b) => notes[a].on - notes[b].on);
  const pedal = [];
  for (let bar = 0; bar < bars; bar++) { const t = timeOf(bar * 3); if (bar) pedal.push({ t: t - 0.03, down: false }); pedal.push({ t: t + 0.05, down: true }); }
  pedal.push({ t: timeOf(bars * 3) + 0.5, down: false });
  const beats = []; for (let k = 0; k <= bars * 3 + 2; k++) beats.push(timeOf(k));
  return { notes: order.map(i => notes[i]), intended: order.map(i => intended[i]), hands: order.map(i => hands[i]), pedal, beats };
}

/** Andatura ternaria: sinistra sul movimento, destra su terzi */
function ternary(bars = 8) {
  const { rnd, gauss } = rng(7);
  const notes = [], intended = [], hands = [];
  const timeOf = b => b * 0.75 * (1 + 0.04 * Math.sin(b / 3));
  for (let bar = 0; bar < bars; bar++) for (let k = 0; k < 4; k++) {
    const b = bar * 4 + k, t = timeOf(b);
    notes.push({ p: 43 + (k % 2) * 7, v: 64, on: t, off: t + 0.12 }); intended.push(b); hands.push(1);
    for (const f of [0, 1 / 3, 2 / 3]) { const tt = timeOf(b + f + gauss() * 0.03); notes.push({ p: 72 + Math.round(rnd() * 7), v: 70, on: tt, off: tt + 0.12 }); intended.push(b + f); hands.push(0); }
  }
  const order = notes.map((_, i) => i).sort((a, b) => notes[a].on - notes[b].on);
  const beats = []; for (let k = 0; k <= bars * 4 + 2; k++) beats.push(timeOf(k));
  return { notes: order.map(i => notes[i]), intended: order.map(i => intended[i]), hands: order.map(i => hands[i]), pedal: [], beats };
}

/** Sei note per movimento nella destra (figura che gira) e "lunga-corta" nella sinistra: è un 12/8 */
function sextuplets(beatsN = 16) {
  const { gauss } = rng(5);
  const notes = [], timeOf = b => b * 0.8;
  const fig = [69, 73, 71, 74, 73, 76];
  for (let b = 0; b < beatsN; b++) {
    fig.forEach((p, k) => { const t = timeOf(b + k / 6) + gauss() * 0.012; notes.push({ p, v: 80, on: t, off: t + 0.1 }); });
    for (const [f, ps] of [[0, [52, 56, 62]], [2 / 3, [52, 56, 62]]]) for (const p of ps) { const t = timeOf(b + f) + gauss() * 0.01; notes.push({ p, v: 70, on: t, off: t + 0.15 }); }
  }
  const beats = []; for (let k = 0; k <= beatsN + 1; k++) beats.push(timeOf(k));
  return { notes: notes.sort((a, b) => a.on - b.on), beats };
}

test('valzer con rubato: il copista mette ogni nota al suo posto', () => {
  const w = waltz();
  const r = write(ideaOf({ ...w, meter: '3/4' }));
  assert.equal(accuracy(r.where, w.intended), 100);
  const f = write(ideaOf({ ...w, meter: '3/4' }), 'faithful');
  assert.ok(accuracy(f.where, w.intended) >= 95);
});

test('valzer con i battiti trovati da Esecutore', () => {
  const w = waltz();
  const r = write(ideaOf({ ...w, beats: trackBeats(w.notes, w.pedal), meter: '3/4' }));
  assert.ok(accuracy(r.where, w.intended) >= 98);
});

test('valzer: carta pulita (pochi segni, un solo tempo, "con Ped." una volta)', () => {
  const w = waltz();
  const { xml } = write(ideaOf({ ...w, meter: '3/4' }));
  assert.ok(countType(xml, '16th') <= 4, 'semicrome');
  assert.equal(checkBars(xml).tuplets, 0, 'terzine');
  assert.ok((xml.match(/<tie type="start"/g) || []).length <= 6, 'legature');
  assert.equal((xml.match(/<metronome/g) || []).length, 1, 'un solo tempo');
  assert.equal((xml.match(/con Ped\./g) || []).length, 1);
  assert.equal((xml.match(/<pedal /g) || []).length, 0);
  assert.equal(checkBars(xml).bad, 0);
});

test('andatura ternaria: riconosciuta e scritta in 12/8 senza terzine', () => {
  const t = ternary();
  assert.equal(detectFeel(t.notes, t.beats).feel, 'ternary');
  const r = write(ideaOf({ ...t, meter: '12/8' }));
  assert.equal(accuracy(r.where, t.intended), 100);
  assert.equal(checkBars(r.xml).tuplets, 0);
  assert.equal(checkBars(r.xml).bad, 0);
});

test('sei note per movimento + basso lunga-corta = 12/8 (le sestine non sono semicrome storte)', () => {
  const s = sextuplets();
  assert.equal(detectFeel(s.notes, s.beats).feel, 'ternary');
  const { xml } = write(ideaOf({ ...s, meter: '12/8' }));
  assert.equal(checkBars(xml).tuplets, 0);
  assert.ok(countType(xml, '16th') >= 90, 'semicrome vere');
  assert.equal(checkBars(xml).bad, 0);
});

test('crome pari restano binarie', () => {
  const notes = [];
  for (let b = 0; b < 16; b++) for (const f of [0, 0.5]) for (const p of [60, 64, 67]) notes.push({ p, v: 70, on: (b + f) * 0.7 + (p - 60) * 0.001, off: (b + f) * 0.7 + 0.2 });
  const beats = []; for (let k = 0; k <= 17; k++) beats.push(k * 0.7);
  assert.equal(detectFeel(notes, beats).feel, 'binary');
});
