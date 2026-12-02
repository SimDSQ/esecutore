// Un'idea di esempio suonata "con emozione": 3/4, re minore, accelerando e poi ritardando.
export function demoIdea() {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const chords = [[38, 'm'], [34, 'M'], [41, 'M'], [36, 'M'], [38, 'm'], [43, 'm'], [33, 'M'], [38, 'm']];
  const melody = [
    [[69, 2], [65, 1]],
    [[74, 1.5], [72, 0.5], [70, 1]],
    [[69, 2], [72, 1]],
    [[67, 3]],
    [[69, 1], [74, 1], [77, 1]],
    [[74, 1.5], [70, 0.5], [67, 1]],
    [[76, 1], [73, 1], [69, 1 / 3], [67, 1 / 3], [64, 1 / 3]],
    [[74, 3]],
  ];
  const score = [];
  chords.forEach(([root, q], bar) => {
    const third = q === 'm' ? 3 : 4;
    const pat = bar === 7 ? [0] : [0, 7, 12, 12 + third, 19, 12];
    pat.forEach((iv, k) => score.push({ b: bar * 3 + k * 0.5, d: bar === 7 ? 3 : 0.5, p: root + iv, v: k === 0 ? 70 : 52, lh: true }));
    let b = bar * 3;
    melody[bar].forEach(([p, d], k) => { score.push({ b, d, p, v: 66 + (k === 0 ? 10 : 0) + (bar === 4 || bar === 5 ? 12 : 0), lh: false }); b += d; });
  });
  // curva di tempo: bpm locale per movimento
  const bpm = b => (b < 16 ? 70 + 12 * Math.sin(Math.PI * b / 16) : 70 - (b - 16) * 2.6);
  const timeOf = b => { let t = 0; const step = 0.05; for (let x = 0; x < b; x += step) t += Math.min(step, b - x) * 60 / bpm(x); return t; };
  const notes = score.map(n => {
    const on = timeOf(n.b) + rnd() * 0.022 + (n.lh ? 0 : 0.012);
    const nominalOff = timeOf(n.b + n.d);
    const off = n.lh ? on + (nominalOff - on) * 0.55 : nominalOff + 0.02; // la sinistra lascia presto: c'è il pedale
    return { p: n.p, v: Math.round(Math.max(20, Math.min(120, n.v + rnd() * 8))), on: +on.toFixed(4), off: +Math.max(on + 0.08, off).toFixed(4) };
  });
  const pedal = [];
  for (let bar = 0; bar < 8; bar++) {
    const t = timeOf(bar * 3);
    if (bar > 0) pedal.push({ t: +(t - 0.03).toFixed(4), down: false });
    pedal.push({ t: +(t + 0.06).toFixed(4), down: true });
  }
  const end = Math.max(...notes.map(n => n.off));
  pedal.push({ t: +(end + 0.4).toFixed(4), down: false });
  notes.sort((a, b) => a.on - b.on);
  return { notes, pedal, duration: end + 0.5 };
}
