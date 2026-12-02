// Tonalità, grafia delle note e ricerca melodica

const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const IT_NAMES_SHARP = ['do', 'do♯', 're', 're♯', 'mi', 'fa', 'fa♯', 'sol', 'sol♯', 'la', 'la♯', 'si'];
const IT_NAMES_FLAT = ['do', 're♭', 're', 'mi♭', 'mi', 'fa', 'sol♭', 'sol', 'la♭', 'la', 'si♭', 'si'];
// quinte della tonalità maggiore con tonica pc
const MAJOR_FIFTHS = { 0: 0, 7: 1, 2: 2, 9: 3, 4: 4, 11: 5, 6: 6, 5: -1, 10: -2, 3: -3, 8: -4, 1: -5 };

function corr(a, b) {
  const ma = a.reduce((s, x) => s + x, 0) / 12, mb = b.reduce((s, x) => s + x, 0) / 12;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < 12; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

/** Krumhansl-Schmuckler, pesato per durata e velocità */
export function detectKey(notes) {
  const h = new Array(12).fill(0);
  for (const n of notes) h[n.p % 12] += Math.min(2, n.off - n.on + 0.1) * (0.5 + n.v / 127);
  let best = { tonic: 0, mode: 'major', r: -2 };
  for (let t = 0; t < 12; t++) {
    const rot = i => h[(i + t) % 12];
    const hr = Array.from({ length: 12 }, (_, i) => rot(i));
    const rM = corr(hr, MAJOR), rm = corr(hr, MINOR);
    if (rM > best.r) best = { tonic: t, mode: 'major', r: rM };
    if (rm > best.r) best = { tonic: t, mode: 'minor', r: rm };
  }
  const relMajor = best.mode === 'major' ? best.tonic : (best.tonic + 3) % 12;
  const fifths = MAJOR_FIFTHS[relMajor];
  return { tonic: best.tonic, mode: best.mode, fifths, confidence: best.r, name: keyName(best.tonic, best.mode, fifths) };
}

export function keyName(tonic, mode, fifths) {
  const names = fifths < 0 ? IT_NAMES_FLAT : IT_NAMES_SHARP;
  return `${names[tonic]} ${mode === 'major' ? 'magg.' : 'min.'}`;
}

const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const LETTER_PC = [0, 2, 4, 5, 7, 9, 11];
const SHARP_ORDER = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];

/** Tabella di grafia (pc -> {step, alter}) per una tonalità */
export function spellingTable(key) {
  const fifths = key ? key.fifths : 0;
  const table = new Array(12);
  // alterazioni in chiave
  const alterOf = {};
  for (const L of LETTERS) alterOf[L] = 0;
  if (fifths > 0) for (let i = 0; i < fifths; i++) alterOf[SHARP_ORDER[i]] = 1;
  if (fifths < 0) for (let i = 0; i < -fifths; i++) alterOf[SHARP_ORDER[6 - i]] = -1;
  for (let i = 0; i < 7; i++) {
    const pc = (LETTER_PC[i] + alterOf[LETTERS[i]] + 12) % 12;
    table[pc] = { step: LETTERS[i], alter: alterOf[LETTERS[i]] };
  }
  // sensibile in minore: settimo grado alzato
  if (key && key.mode === 'minor') {
    const lt = (key.tonic + 11) % 12;
    if (!table[lt] || table[lt].alter === undefined || true) {
      const sev = (key.tonic + 10) % 12;
      const s = table[sev];
      if (s) table[lt] = { step: s.step, alter: s.alter + 1 };
    }
  }
  const sharps = [['C', 0], ['C', 1], ['D', 0], ['D', 1], ['E', 0], ['F', 0], ['F', 1], ['G', 0], ['G', 1], ['A', 0], ['A', 1], ['B', 0]];
  const flats = [['C', 0], ['D', -1], ['D', 0], ['E', -1], ['E', 0], ['F', 0], ['G', -1], ['G', 0], ['A', -1], ['A', 0], ['B', -1], ['B', 0]];
  const common = [['C', 0], ['C', 1], ['D', 0], ['E', -1], ['E', 0], ['F', 0], ['F', 1], ['G', 0], ['A', -1], ['A', 0], ['B', -1], ['B', 0]];
  const fallback = !key ? common : fifths >= 0 ? sharps : flats;
  for (let pc = 0; pc < 12; pc++) if (!table[pc]) table[pc] = { step: fallback[pc][0], alter: fallback[pc][1] };
  return table;
}

/** Grafia di una nota MIDI */
export function spell(p, table) {
  const s = table[p % 12];
  // l'ottava segue la lettera (es. si# / do♭ cambiano ottava)
  const octave = Math.floor((p - s.alter) / 12) - 1;
  const letterIdx = LETTERS.indexOf(s.step);
  return { step: s.step, alter: s.alter, octave, dn: octave * 7 + letterIdx };
}

// ---------- ricerca melodica ----------

/** Linea superiore (mano destra) come sequenza di altezze */
export function topLine(notes, hands) {
  const rh = notes.map((n, i) => ({ ...n, h: hands ? hands[i] : (n.p >= 60 ? 0 : 1) })).filter(n => n.h === 0).sort((a, b) => a.on - b.on);
  const src = rh.length >= 3 ? rh : notes.slice().sort((a, b) => a.on - b.on);
  const line = [];
  let cur = null;
  for (const n of src) {
    if (cur && n.on - cur.on < 0.05) { if (n.p > cur.p) cur.p = n.p; }
    else { cur = { on: n.on, p: n.p }; line.push(cur); }
  }
  return line.map(x => x.p);
}

const intervals = seq => seq.slice(1).map((p, i) => p - seq[i]);

/** Allineamento locale: quanto il frammento somiglia a un punto della melodia (0 = identico) */
export function melodyDistance(query, target) {
  const q = intervals(query), t = intervals(target);
  if (q.length < 2 || t.length < 1) return Infinity;
  const m = q.length, n = t.length;
  const sub = (a, b) => Math.min(2, Math.abs(a - b) * 0.5) + (Math.sign(a) !== Math.sign(b) ? 0.5 : 0);
  const GAP = 1.2;
  let prev = new Array(n + 1).fill(0); // inizio libero nel brano
  for (let i = 1; i <= m; i++) {
    const cur = new Array(n + 1);
    cur[0] = i * GAP;
    for (let j = 1; j <= n; j++)
      cur[j] = Math.min(prev[j - 1] + sub(q[i - 1], t[j - 1]), prev[j] + GAP, cur[j - 1] + GAP);
    prev = cur;
  }
  return Math.min(...prev) / m; // fine libera
}

/** Velocità media -> dinamica */
export function dynamicFor(vel) {
  if (vel < 38) return 'pp';
  if (vel < 55) return 'p';
  if (vel < 70) return 'mp';
  if (vel < 85) return 'mf';
  if (vel < 102) return 'f';
  return 'ff';
}
