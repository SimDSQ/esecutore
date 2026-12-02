// File MIDI standard con la mappa del tempo dentro: suona identico a come hai suonato,
// ma ogni battito cade esattamente sulla griglia. Ideale per l'import in Dorico.
import { METERS } from './tempo.js';

const PPQ = 480;

function vlq(n) {
  const bytes = [n & 0x7f];
  while ((n >>= 7)) bytes.unshift((n & 0x7f) | 0x80);
  return bytes;
}

export function buildMidi(idea, key) {
  const meter = METERS[idea.settings?.meter || '4/4'] || METERS['4/4'];
  const beatQ = meter.compound ? 1.5 : 1;           // movimento in semiminime
  const TPB = PPQ * beatQ;
  const beats = idea.beats;
  const pickup = Math.max(0, Math.min(meter.perBar - 1, idea.settings?.pickup || 0));
  const lead = pickup > 0 ? meter.perBar - pickup : 0; // movimenti vuoti per allineare l'anacrusi
  const n = beats.length;

  const toBeat = t => {
    if (t <= beats[0]) return (t - beats[0]) / (beats[1] - beats[0]);
    if (t >= beats[n - 1]) return n - 1 + (t - beats[n - 1]) / (beats[n - 1] - beats[n - 2]);
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (beats[m] <= t) lo = m; else hi = m; }
    return lo + (t - beats[lo]) / (beats[lo + 1] - beats[lo]);
  };
  const tick = t => Math.max(0, Math.round((toBeat(t) + lead) * TPB));

  const ev = [];
  const meta = (t, type, data) => ev.push({ t, o: 0, bytes: [0xff, type, ...vlq(data.length), ...data] });
  // metro: 6/8 -> denominatore 2^3
  const den = Math.log2(meter.unit);
  meta(0, 0x58, [meter.beats, den, meter.compound ? 36 : 24, 8]);
  if (key) meta(0, 0x59, [(key.fifths + 256) % 256, key.mode === 'minor' ? 1 : 0]);
  meta(0, 0x03, utf8(idea.name || 'Idea'));
  // un cambio di tempo per ogni movimento
  const usAt = i => {
    const j = Math.max(0, Math.min(n - 2, i));
    return Math.round((beats[j + 1] - beats[j]) * 1e6 / beatQ);
  };
  meta(0, 0x51, toBytes3(usAt(0)));
  for (let i = 0; i < n - 1; i++) meta(Math.round((i + lead) * TPB), 0x51, toBytes3(usAt(i)));

  for (const nt of idea.notes) {
    const a = tick(nt.on), b = Math.max(a + 1, tick(nt.off));
    ev.push({ t: a, o: 2, bytes: [0x90, nt.p, Math.max(1, Math.min(127, Math.round(nt.v)))] });
    ev.push({ t: b, o: 1, bytes: [0x80, nt.p, 0] });
  }
  for (const pe of idea.pedal || []) ev.push({ t: tick(pe.t), o: 1, bytes: [0xb0, 64, pe.down ? 127 : 0] });
  ev.sort((x, y) => x.t - y.t || x.o - y.o);

  const track = [];
  let last = 0;
  for (const e of ev) { track.push(...vlq(e.t - last), ...e.bytes); last = e.t; }
  track.push(0, 0xff, 0x2f, 0);
  const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, (PPQ >> 8) & 0xff, PPQ & 0xff];
  const len = track.length;
  const th = [0x4d, 0x54, 0x72, 0x6b, (len >>> 24) & 0xff, (len >>> 16) & 0xff, (len >>> 8) & 0xff, len & 0xff];
  return new Uint8Array([...header, ...th, ...track]);
}

function toBytes3(us) { return [(us >> 16) & 0xff, (us >> 8) & 0xff, us & 0xff]; }

/** UTF-8 senza TextEncoder (così gira anche dentro l'app per Mac) */
function utf8(str) {
  const out = [];
  for (const ch of str) {
    const c = ch.codePointAt(0);
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return out;
}
