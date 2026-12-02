// Arpeggiati e acciaccature: riconosciuti solo quando ci sono davvero.
import test from 'node:test';
import assert from 'node:assert/strict';
import { detectOrnaments } from '../web/js/ornaments.js';
import { rng } from './helpers/score.mjs';

const { rnd } = rng(11);
const count = o => ({ arp: new Set(o.arp.filter(x => x >= 0)).size, grace: o.grace.filter(x => x >= 0).length });
const chord = (t, ps, dur = 0.8, j = 0.03) => ps.map(p => ({ p, v: 70, on: t + rnd() * j, off: t + dur }));
const line = (t, ps, ioi, dur) => ps.map((p, k) => ({ p, v: 70, on: t + k * ioi, off: t + k * ioi + dur }));
const ped = [{ t: 0, down: true }, { t: 30, down: false }];
const lateMelody = [0, 1, 2, 3, 4, 5].flatMap(k => [...chord(k, [48, 52, 55], 0.1, 0.02), { p: 76, v: 80, on: k + 0.09, off: k + 0.2 }]);

const cases = [
  ['accordo + melodia che arriva un attimo dopo', lateMelody, ped, { arp: 0, grace: 0 }],
  ['accordi "sporchi" (fino a 35 ms)', [0, 1, 2, 3, 4, 5].flatMap(k => chord(k, [48, 55, 64, 67], 0.8, 0.035)), [], { arp: 0, grace: 0 }],
  ["melodia che anticipa l'accompagnamento", [0, 1, 2, 3].flatMap(k => [{ p: 76, v: 80, on: k, off: k + 0.9 }, ...chord(k + 0.028, [48, 55, 60], 0.9, 0.01)]), [], { arp: 0, grace: 0 }],
  ['scala veloce che finisce su nota lunga', [...line(0, [60, 62, 64, 65, 67, 69, 71], 0.09, 0.08), { p: 72, v: 80, on: 0.63, off: 1.6 }], [], { arp: 0, grace: 0 }],
  ['trillo', [...line(0, [72, 74, 72, 74, 72, 74, 72, 74, 72, 74], 0.07, 0.06), { p: 72, v: 80, on: 0.75, off: 1.8 }], [], { arp: 0, grace: 0 }],
  ['basso albertino veloce col pedale', line(0, [48, 55, 52, 55, 48, 55, 52, 55, 48, 55, 52, 55], 0.11, 0.1), ped, { arp: 0, grace: 0 }],
  ['arpeggio ascendente veloce che continua', line(0, [48, 52, 55, 60, 64, 67, 72, 76, 79, 84], 0.06, 0.4), ped, { arp: 0, grace: 0 }],
  ['3 accordi arpeggiati veri (tenuti)', [0, 1.5, 3].flatMap(t => line(t, [48, 55, 64, 67, 72], 0.045, 1.0).map(n => ({ ...n, off: t + 1.0 }))), [], { arp: 3, grace: 0 }],
  ['arpeggiato discendente', line(0, [84, 79, 76, 72], 0.05, 1).map(n => ({ ...n, off: 1.2 })), [], { arp: 1, grace: 0 }],
  ["arpeggiato da una mano all'altra col pedale", line(0, [36, 48, 55, 64, 67, 72], 0.04, 0.1), ped, { arp: 1, grace: 0 }],
  ['acciaccature su melodia lenta', [0, 1, 2, 3].flatMap(k => [{ p: 74, v: 55, on: k + 0.92, off: k + 0.97 }, { p: 72, v: 80, on: k + 1, off: k + 1.8 }]), [], { arp: 0, grace: 4 }],
  ['acciaccatura prima di un accordo', [{ p: 71, v: 50, on: 0.93, off: 0.99 }, ...chord(1, [60, 64, 72], 1, 0.01)], [], { arp: 0, grace: 1 }],
  ['acciaccatura di terza (non lo è)', [0, 1, 2].flatMap(k => [{ p: 76, v: 55, on: k + 0.93, off: k + 0.98 }, { p: 72, v: 80, on: k + 1, off: k + 1.8 }]), [], { arp: 0, grace: 0 }],
];

for (const [name, notes, pedal, expected] of cases) {
  test(name, () => assert.deepEqual(count(detectOrnaments(notes.sort((a, b) => a.on - b.on), pedal)), expected));
}
