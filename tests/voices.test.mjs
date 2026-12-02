// Due voci nello stesso pentagramma solo dove servono (nota tenuta col dito mentre il resto della mano si muove).
import test from 'node:test';
import assert from 'node:assert/strict';
import { rng, ideaOf, write, checkBars } from './helpers/score.mjs';

const B = 0.7;
const make = (build, pedal = []) => {
  const { rnd } = rng(5);
  const T = b => b * B + (rnd() - 0.5) * 0.02;
  const notes = build(T).sort((a, b) => a.on - b.on);
  const beats = []; for (let k = 0; k <= 20; k++) beats.push(k * B);
  return ideaOf({ notes, pedal, beats });
};

test('melodia tenuta sopra crome interne: due voci nella destra', () => {
  const idea = make(T => {
    const n = [];
    for (const [p, b, d] of [[76, 0, 2], [77, 2, 2], [79, 4, 3], [76, 7, 1], [74, 8, 4]]) n.push({ p, v: 80, on: T(b), off: T(b + d) - 0.04 });
    for (let b = 0; b < 12; b += 0.5) for (const p of [64, 67]) n.push({ p, v: 55, on: T(b), off: T(b + 0.45) });
    for (let b = 0; b < 12; b++) n.push({ p: 48 + (b % 2) * 7, v: 60, on: T(b), off: T(b + 0.9) });
    return n;
  });
  const { xml } = write(idea);
  const c = checkBars(xml);
  assert.equal(c.twoVoiceBars, c.bars);
  assert.ok(xml.includes('<voice>2</voice>') && xml.includes('<stem>up</stem>') && xml.includes('<stem>down</stem>'));
  assert.equal(c.bad, 0);
});

test('basso tenuto sotto un accompagnamento mosso: due voci nella sinistra', () => {
  const idea = make(T => {
    const n = [];
    for (let bar = 0; bar < 3; bar++) {
      n.push({ p: [36, 41, 43][bar], v: 70, on: T(bar * 4), off: T(bar * 4 + 4) - 0.05 });
      for (let k = 0; k < 8; k++) n.push({ p: [48, 52, 55, 52][k % 4] + [0, 5, 7][bar], v: 50, on: T(bar * 4 + k * 0.5), off: T(bar * 4 + k * 0.5 + 0.45) });
      for (let b = 0; b < 4; b++) n.push({ p: 72 + b, v: 75, on: T(bar * 4 + b), off: T(bar * 4 + b + 0.95) });
    }
    return n;
  });
  const { xml } = write(idea);
  const c = checkBars(xml);
  assert.equal(c.twoVoiceBars, 3);
  assert.ok(xml.includes('<voice>6</voice>'));
  assert.equal(c.bad, 0);
});

test('accordi legati: una voce sola', () => {
  const idea = make(T => {
    const n = [];
    for (let b = 0; b < 12; b++) for (const p of [60, 64, 67, 72]) n.push({ p: p + (b % 3), v: 70, on: T(b), off: T(b + 1) + 0.03 });
    for (let b = 0; b < 12; b += 2) n.push({ p: 43, v: 60, on: T(b), off: T(b + 1.9) });
    return n;
  });
  const c = checkBars(write(idea).xml);
  assert.equal(c.twoVoiceBars, 0);
  assert.equal(c.bad, 0);
});

test('melodia lunga col pedale ma tasti lasciati subito: una voce sola', () => {
  const idea = make(T => {
    const n = [];
    for (const [p, b] of [[76, 0], [77, 2], [79, 4], [76, 6]]) n.push({ p, v: 80, on: T(b), off: T(b) + 0.2 });
    for (let b = 0; b < 8; b += 0.5) for (const p of [64, 67]) n.push({ p, v: 55, on: T(b), off: T(b + 0.3) });
    return n;
  }, [{ t: 0.01, down: true }, { t: 8 * B, down: false }]);
  assert.equal(checkBars(write(idea).xml).twoVoiceBars, 0);
});

test('alterazioni scritte come in una partitura stampata (valgono per tutta la battuta)', async () => {
  const { buildMusicXML } = await import('../web/js/musicxml.js');
  const { quantizeIdea } = await import('../web/js/quantize.js');
  // sei crome nella stessa battuta: do, do♯, re, re♯, do♯, do
  const notes = [72, 73, 74, 75, 73, 72].map((p, k) => ({ p, v: 70, on: k * 0.5, off: k * 0.5 + 0.45 }));
  const idea = ideaOf({ notes, beats: [0, 1, 2, 3, 4, 5, 6] });
  const xml = buildMusicXML(idea, quantizeIdea(idea), { fifths: 0, mode: 'major', name: 'do magg.' });
  const acc = [...xml.matchAll(/<note>((?:(?!<\/note>)[\s\S])*?<pitch>(?:(?!<\/note>)[\s\S])*?)<\/note>/g)].map(m => (m[1].match(/<accidental>([\w-]+)</) || [0, '-'])[1]);
  // il diesis vale fino alla fine della battuta; il do naturale dopo il do♯ vuole il bequadro
  assert.deepEqual(acc, ['-', 'sharp', '-', 'sharp', '-', 'natural']);
});
