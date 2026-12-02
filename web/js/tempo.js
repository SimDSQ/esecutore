// Mappa del tempo "elastica": la griglia segue l'esecuzione, non il contrario.
// Tutti i tempi sono in secondi dall'inizio dell'idea.

export const METERS = {
  '2/4': { beats: 2, unit: 4, perBar: 2, L: 48, compound: false },
  '3/4': { beats: 3, unit: 4, perBar: 3, L: 48, compound: false },
  '4/4': { beats: 4, unit: 4, perBar: 4, L: 48, compound: false },
  '5/4': { beats: 5, unit: 4, perBar: 5, L: 48, compound: false },
  '6/8': { beats: 6, unit: 8, perBar: 2, L: 72, compound: true },
  '9/8': { beats: 9, unit: 8, perBar: 3, L: 72, compound: true },
  '12/8': { beats: 12, unit: 8, perBar: 4, L: 72, compound: true },
  'libero': { beats: 4, unit: 4, perBar: 4, L: 48, compound: false, free: true },
};

/** Raggruppa le note che iniziano quasi insieme (accordi) */
export function clusterOnsets(notes, win = 0.035) {
  const sorted = notes.map((n, i) => ({ ...n, i })).sort((a, b) => a.on - b.on);
  const clusters = [];
  for (const n of sorted) {
    const last = clusters[clusters.length - 1];
    if (last && n.on - last.t0 <= win) last.notes.push(n);
    else clusters.push({ t0: n.on, notes: [n] });
  }
  for (const c of clusters) {
    // tempo dell'accordo = attacco della nota più forte (gli arpeggiati restano leggibili)
    let best = c.notes[0];
    for (const n of c.notes) if (n.v > best.v) best = n;
    c.t = Math.min(best.on, c.t0 + win / 2);
  }
  return clusters;
}

/** Quanto "pesa" un attacco come possibile battito */
function clusterStrength(c, pedal) {
  let s = 0;
  let low = 128, longest = 0;
  for (const n of c.notes) {
    s += 0.35 + (n.v / 127) ** 1.5;
    low = Math.min(low, n.p);
    longest = Math.max(longest, n.off - n.on);
  }
  s = Math.min(s, 3);
  if (low < 55) s += 0.6;                              // basso = appoggio armonico
  s += Math.min(0.8, Math.log1p(longest * 2) * 0.5);   // note lunghe = arrivi
  if (pedal && pedal.some(e => e.down && Math.abs(e.t - c.t) < 0.15)) s += 0.4; // cambio pedale = cambio armonia
  return s;
}

/** Stima del periodo (secondi per movimento) dagli intervalli tra attacchi */
export function estimatePeriod(clusters) {
  if (clusters.length < 3) return 0.75;
  let best = 0.75, bestScore = -Infinity;
  for (let k = 0; k <= 72; k++) {
    const p = 0.3 * 2 ** (k / 32); // 0.3 s .. ~1.4 s
    if (p > 1.5) break;
    let score = 0;
    for (let i = 0; i < clusters.length; i++) {
      for (let j = i + 1; j < clusters.length; j++) {
        const dt = clusters[j].t - clusters[i].t;
        if (dt > 3.2) break;
        if (dt < 0.12) continue;
        const x = dt / p, n = Math.round(x);
        if (n < 1 || n > 4) continue;
        const dev = (x - n) / (0.06 * Math.sqrt(n));
        score += clusters[i].s * clusters[j].s * Math.exp(-0.5 * dev * dev) / n;
      }
    }
    const prior = Math.exp(-0.5 * (Math.log2(p / 0.75) / 0.55) ** 2);
    score *= prior;
    if (score > bestScore) { bestScore = score; best = p; }
  }
  return best;
}

/**
 * Inseguimento dei battiti con tempo variabile (programmazione dinamica).
 * Stato = (istante, periodo). Il periodo può cambiare gradualmente da un battito all'altro.
 */
export function trackBeats(notes, pedal = []) {
  if (!notes.length) return [0, 0.75];
  const clusters = clusterOnsets(notes);
  for (const c of clusters) c.s = clusterStrength(c, pedal);
  const end = Math.max(...notes.map(n => n.off));
  const first = clusters[0].t, lastOn = clusters[clusters.length - 1].t;
  const p0 = estimatePeriod(clusters);
  if (clusters.length < 3 || lastOn - first < p0 * 1.5) return extendBeats([first, first + p0], end);

  const FR = 0.01;
  const N = Math.ceil((lastOn + 0.3) / FR) + 2;
  const env = new Float32Array(N);
  let meanS = 0;
  for (const c of clusters) {
    meanS += c.s;
    const f = c.t / FR;
    for (let d = -6; d <= 6; d++) {
      const i = Math.round(f) + d;
      if (i >= 0 && i < N) env[i] += c.s * Math.exp(-0.5 * ((i - f) / 2) ** 2);
    }
  }
  meanS /= clusters.length;
  const ALPHA = 0.12 * meanS;   // costo di un battito "vuoto"
  const LAMBDA = 40;            // rigidità del tempo tra battiti consecutivi
  const MU = 2.5;               // attrazione verso il tempo medio stimato

  const K = 29, MID = 14;
  const P = [], Pf = [], prior = [];
  for (let k = 0; k < K; k++) {
    const p = Math.min(2.2, Math.max(0.2, p0 * 2 ** ((k - MID) / 24)));
    P.push(p); Pf.push(Math.max(1, Math.round(p / FR)));
    prior.push(MU * Math.log(p / p0) ** 2);
  }
  const score = new Float32Array(N * K).fill(-1e9);
  const back = new Int32Array(N * K).fill(-1);
  const f0 = Math.round(first / FR);
  const fs = Math.max(0, f0 - 3);
  // il primo battito può cadere dopo le prime note (anacrusi), con un piccolo costo
  const startMax = Math.min(N - 1, f0 + Math.round(0.85 * p0 / FR));
  const START_COST = 0.35 * meanS;

  for (let f = fs; f < N; f++) {
    for (let k = 0; k < K; k++) {
      let best = -1e9, bi = -1;
      const fp = f - Pf[k];
      if (fp >= fs) {
        for (let kk = Math.max(0, k - 2); kk <= Math.min(K - 1, k + 2); kk++) {
          const s0 = score[fp * K + kk];
          if (s0 <= -1e8) continue;
          const r = Math.log(P[k] / P[kk]);
          const s = s0 - LAMBDA * r * r;
          if (s > best) { best = s; bi = fp * K + kk; }
        }
      }
      const here = env[f] - ALPHA - prior[k];
      const tr = bi >= 0 ? best + here : -1e9;
      const st = f <= startMax ? here - START_COST * Math.max(0, f - f0 - 3) * FR / p0 : -1e9;
      if (tr > st) { score[f * K + k] = tr; back[f * K + k] = bi; }
      else if (st > -1e8) { score[f * K + k] = st; back[f * K + k] = -1; }
    }
  }
  // fine: ultimo battito vicino all'ultimo attacco
  let bestEnd = -1, bestScore = -1e9;
  const fLast = Math.round(lastOn / FR);
  for (let f = Math.max(0, fLast - 60); f < N; f++)
    for (let k = 0; k < K; k++) {
      if (f + Pf[k] * 0.55 < fLast) continue;
      const s = score[f * K + k];
      if (s > bestScore) { bestScore = s; bestEnd = f * K + k; }
    }
  if (bestEnd < 0) return extendBeats([first, first + p0], end);
  const frames = [];
  for (let s = bestEnd; s >= 0; s = back[s]) frames.push(Math.floor(s / K));
  frames.reverse();
  // aggancia ogni battito all'attacco reale più vicino
  const beats = frames.map(f => {
    const t = f * FR;
    let near = null;
    for (const c of clusters) if (Math.abs(c.t - t) < 0.045 && (!near || Math.abs(c.t - t) < Math.abs(near.t - t))) near = c;
    return near ? near.t : t;
  });
  return extendBeats(dedupe(beats), end);
}

function dedupe(beats) {
  const out = [];
  for (const b of beats) if (!out.length || b - out[out.length - 1] > 0.08) out.push(b);
  return out;
}

/** Prolunga la griglia fino a coprire tutta l'idea (prima e dopo) */
export function extendBeats(beats, end, start = 0) {
  const b = beats.slice().sort((x, y) => x - y);
  if (b.length < 2) b.push((b[0] || 0) + 0.75);
  while (b[b.length - 1] < end - 0.02) {
    const n = b.length, d = b[n - 1] - b[n - 2];
    b.push(b[n - 1] + Math.max(0.15, d));
  }
  while (b[0] > start + 0.12) {
    const d = b[1] - b[0];
    b.unshift(b[0] - Math.max(0.15, d));
  }
  return b;
}

/** Battiti dai tap: ogni tap può agganciarsi all'attacco più vicino */
export function beatsFromTaps(taps, notes, { snap = true, snapWin = 0.09 } = {}) {
  const t = taps.slice().sort((a, b) => a - b);
  if (t.length < 2) return null;
  const clusters = clusterOnsets(notes);
  const snapped = t.map(x => {
    if (!snap) return x;
    let near = null;
    for (const c of clusters) if (Math.abs(c.t - x) < snapWin && (!near || Math.abs(c.t - x) < Math.abs(near.t - x))) near = c;
    return near ? near.t : x;
  });
  const end = notes.length ? Math.max(...notes.map(n => n.off)) : t[t.length - 1];
  const firstOn = clusters.length ? clusters[0].t : 0;
  return extendBeats(dedupe(snapped), end, Math.max(0, firstOn));
}

/** Raddoppia (aggiunge un battito a metà) */
export function doubleBeats(beats) {
  const out = [];
  for (let i = 0; i < beats.length; i++) {
    out.push(beats[i]);
    if (i < beats.length - 1) out.push((beats[i] + beats[i + 1]) / 2);
  }
  return out;
}

/** Dimezza (tiene un battito ogni due) */
export function halveBeats(beats, phase = 0) {
  const out = beats.filter((_, i) => i % 2 === phase);
  if (out.length < 2) return beats.slice();
  return out;
}

/** Conversione tempo <-> posizione in movimenti */
export function tempoMap(beats) {
  const b = beats;
  const n = b.length;
  return {
    toBeat(t) {
      if (t <= b[0]) return (t - b[0]) / (b[1] - b[0]);
      if (t >= b[n - 1]) return n - 1 + (t - b[n - 1]) / (b[n - 1] - b[n - 2]);
      let lo = 0, hi = n - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (b[m] <= t) lo = m; else hi = m; }
      return lo + (t - b[lo]) / (b[lo + 1] - b[lo]);
    },
    toTime(x) {
      if (x <= 0) return b[0] + x * (b[1] - b[0]);
      if (x >= n - 1) return b[n - 1] + (x - n + 1) * (b[n - 1] - b[n - 2]);
      const i = Math.floor(x);
      return b[i] + (x - i) * (b[i + 1] - b[i]);
    },
    /** BPM locale al movimento i (nell'unità di movimento del metro) */
    bpmAt(i) {
      const j = Math.max(0, Math.min(n - 2, i));
      return 60 / (b[j + 1] - b[j]);
    },
  };
}

export function averageBpm(beats, notes) {
  if (beats.length < 2) return 0;
  const end = notes.length ? Math.max(...notes.map(n => n.on)) : beats[beats.length - 1];
  const start = notes.length ? Math.min(...notes.map(n => n.on)) : beats[0];
  const used = beats.filter(x => x >= start - 0.05 && x <= end + 0.05);
  if (used.length < 2) return 60 / (beats[1] - beats[0]);
  return 60 * (used.length - 1) / (used[used.length - 1] - used[0]);
}

/**
 * Suggerisce metro e anacrusi: cerca dove cadono bassi, note lunghe e cambi di pedale.
 * È solo un suggerimento: lo cambi con un clic.
 */
export function guessMeter(notes, pedal, beats) {
  if (!beats || beats.length < 6) return { meter: '4/4', pickup: 0, confidence: 0 };
  const clusters = clusterOnsets(notes);
  const acc = beats.map(b => {
    let a = 0;
    for (const c of clusters) {
      if (Math.abs(c.t - b) > 0.07) continue;
      const low = Math.min(...c.notes.map(n => n.p));
      const longest = Math.max(...c.notes.map(n => n.off - n.on));
      a += Math.max(0, (60 - low) / 12) + Math.min(1.5, longest) + c.notes.length * 0.15;
    }
    if (pedal) for (const e of pedal) if (e.down && Math.abs(e.t - b) < 0.2) a += 1.2;
    return a;
  });
  const used = acc.length - 1;
  let best = { meter: '4/4', pickup: 0, score: -Infinity };
  for (const [meter, m, bias] of [['3/4', 3, 0], ['4/4', 4, 0.05], ['2/4', 2, -0.08]]) {
    for (let ph = 0; ph < m; ph++) {
      let on = 0, nOn = 0, off = 0, nOff = 0;
      for (let i = 0; i < used; i++) {
        if ((i - ph) % m === 0 && i >= ph) { on += acc[i]; nOn++; } else { off += acc[i]; nOff++; }
      }
      const mOn = on / Math.max(1, nOn), mOff = off / Math.max(1, nOff);
      const score = (mOn - mOff) / (mOn + mOff + 0.5) + bias - ph * 0.02;
      if (score > best.score) best = { meter, pickup: ph, score };
    }
  }
  return { meter: best.meter, pickup: best.pickup, confidence: best.score };
}


/**
 * Andatura: le note fuori dal battito cadono su metà e quarti (binaria) o su terzi (ternaria)?
 * Se è chiaramente ternaria, un copista scrive 6/8, 9/8 o 12/8 invece di terzine ovunque.
 */
export function detectFeel(notes, beats) {
  if (!beats || beats.length < 3) return { feel: 'binary', bin: 0, ter: 0 };
  const m = tempoMap(beats);
  const ons = notes.map(n => n.on).sort((a, b) => a - b);
  // attacchi distinti (un accordo = un attacco), raccolti movimento per movimento
  const per = new Map();
  let last = -1;
  for (const t of ons) {
    if (t - last < 0.04) continue;
    last = t;
    const b = m.toBeat(t), j = Math.floor(b + 0.06), r = b - j;
    if (Math.abs(r) <= 0.06) continue;                    // sul tempo: non dice nulla sull'andatura
    if (!per.has(j)) per.set(j, []);
    per.get(j).push(r);
  }
  // ogni movimento vota per la figura più semplice che spiega i suoi attacchi:
  // crome pari → binario, terzine e sestine → ternario (le sestine non sono semicrome storte)
  const fit = (rs, g) => rs.reduce((s, r) => s + Math.min(4, ((r - Math.round(r * g) / g) / 0.06) ** 2), 0);
  const BIN = [[2, 0], [4, 0.3], [8, 0.9]], TER = [[3, 0.1], [6, 0.6]];
  let bin = 0, ter = 0;
  for (const rs of per.values()) {
    const b = Math.min(...BIN.map(([g, c]) => fit(rs, g) + c));
    const t3 = Math.min(...TER.map(([g, c]) => fit(rs, g) + c));
    if (t3 < b - 0.5) ter++; else if (b < t3 - 0.5) bin++;
  }
  const feel = ter >= 4 && ter >= 0.6 * (ter + bin) ? 'ternary' : 'binary';
  return { feel, bin, ter };
}

export const COMPOUND_OF = { '2/4': '6/8', '3/4': '9/8', '4/4': '12/8' };
