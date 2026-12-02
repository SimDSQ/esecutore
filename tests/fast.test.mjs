// Passaggi veloci: semicrome, biscrome e semibiscrome al loro posto, mai fuse in accordi (anche in 12/8).
import test from 'node:test';
import assert from 'node:assert/strict';
import { rng, ideaOf, write, accuracy, countType, checkBars } from './helpers/score.mjs';

function perf(meter, beatSec, plan, { jitter = 0.008, accel = 0.12, pedal = true, seed = 11 } = {}) {
  const { gauss } = rng(seed);
  const notes = [], intended = [], hands = [];
  const timeOf = b => b * beatSec * (1 + 0.03 * Math.sin(b / 2));
  let p = 72, dir = 1;
  plan.forEach((n, j) => {
    for (const q of [48, 55]) { const t = timeOf(j) + gauss() * 0.006; notes.push({ p: q, v: 60, on: t, off: t + beatSec * 0.9 }); intended.push(j); hands.push(1); }
    for (let k = 0; k < n; k++) {
      const f = k / n, fw = f - accel * f * (1 - f);                  // il gesto corre verso la fine
      const t = timeOf(j + fw) + gauss() * jitter;
      p += dir * [2, 2, 1, 2, 2, 2, 1][((p % 12) + 7) % 7]; if (p > 90) dir = -1; if (p < 66) dir = 1;
      notes.push({ p, v: 70, on: t, off: t + (n === 1 ? beatSec * 0.9 : beatSec / n * 1.05) }); intended.push(j + k / n); hands.push(0);
    }
  });
  const order = notes.map((_, i) => i).sort((a, b) => notes[a].on - notes[b].on);
  const beats = []; for (let k = 0; k <= plan.length + 1; k++) beats.push(timeOf(k));
  return { notes: order.map(i => notes[i]), intended: order.map(i => intended[i]), hands: order.map(i => hands[i]),
    pedal: pedal ? [{ t: 0.01, down: true }, { t: timeOf(plan.length) + 0.3, down: false }] : [], beats, meter };
}

const plan4 = [1, 4, 4, 1, 8, 1, 16, 1, 4, 8, 16, 1];
const plan12 = [1, 6, 6, 3, 12, 1, 24, 1, 6, 12, 3, 1];
const cases = [
  ['4/4 ♩=60', perf('4/4', 1.0, plan4), { '16th': 12, '32nd': 16, '64th': 32 }],
  ['4/4 ♩=72, senza pedale, accelerando forte', perf('4/4', 0.83, plan4, { jitter: 0.012, accel: 0.2, pedal: false }), { '16th': 12, '32nd': 16, '64th': 32 }],
  ['4/4 ♩=90', perf('4/4', 0.667, [1, 4, 8, 4, 1, 8, 8, 1]), { '16th': 8, '32nd': 24, '64th': 0 }],
  ['12/8 ♩.=50', perf('12/8', 1.2, plan12), { '16th': 18, '32nd': 24, '64th': 24 }],
  ['12/8 ♩.=66, più rubato', perf('12/8', 0.9, plan12, { jitter: 0.01, accel: 0.18 }), { '16th': 18, '32nd': 24, '64th': 24 }],
];
for (const style of ['rational', 'faithful']) {
  for (const [name, x, counts] of cases) {
    test(`${name} (${style === 'rational' ? 'copista' : 'fedele'})`, () => {
      const { where, xml, q } = write(ideaOf(x), style);
      assert.equal(accuracy(where, x.intended), 100);
      assert.equal(q.staves[0].chords.filter(c => c.ids.length > 1).length, 0, 'nessuna nota fusa in un accordo');
      for (const [type, n] of Object.entries(counts)) assert.equal(countType(xml, type), n, type);
      assert.equal(checkBars(xml).bad, 0);
    });
  }
}
