// Arpeggiati (accordi "rotti") e acciaccature, riconosciuti con criteri severi:
// meglio perderne uno che vederli comparire dappertutto.
import { clusterOnsets, estimatePeriod } from './tempo.js';

const SIMULTANEOUS = 0.012; // note entro 12 ms: suonate insieme

/**
 * Restituisce, per ogni nota (stesso ordine di `notes`):
 *   aOn[i]   istante "musicale" (per un arpeggiato: l'inizio del gesto; per un'acciaccatura: la nota principale)
 *   arp[i]   numero del gruppo arpeggiato, o -1
 *   grace[i] indice della nota principale se è un'acciaccatura, o -1
 * arpDir[g]  'up' o 'down'
 */
export function detectOrnaments(notes, pedal = []) {
  const n = notes.length;
  const aOn = notes.map(x => x.on);
  const arp = new Array(n).fill(-1);
  const grace = new Array(n).fill(-1);
  const arpDir = [];
  if (n < 3) return { aOn, arp, grace, arpDir, calib: null };

  const ped = (pedal || []).slice().sort((a, b) => a.t - b.t);
  const pedalDown = t => { let d = false; for (const e of ped) { if (e.t > t) break; d = e.down; } return d; };
  const clusters = clusterOnsets(notes);
  for (const c of clusters) c.s = 1;
  // periodo indicativo, solo per i limiti relativi (con pochi attacchi la stima non è affidabile)
  const beat = clusters.length >= 8 ? estimatePeriod(clusters) : 0.75;

  // ---- calibrazione su questa esecuzione: quanto sgrani gli accordi, quanto sono veloci le tue note più rapide ----
  const order = notes.map((_, i) => i).sort((a, b) => notes[a].on - notes[b].on);
  const pct = (arr, q, fallback) => (arr.length ? arr.slice().sort((a, b) => a - b)[Math.min(arr.length - 1, Math.floor(q * arr.length))] : fallback);
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  const spreads = [];
  {
    let g = null;
    for (const i of order) {
      const nt = notes[i];
      if (g && nt.on - g.t0 <= 0.06 && nt.on < g.minOff) { g.last = nt.on; g.count++; g.minOff = Math.min(g.minOff, nt.off); }
      else { if (g && g.count >= 2) spreads.push(g.last - g.t0); g = { t0: nt.on, last: nt.on, count: 1, minOff: nt.off }; }
    }
    if (g && g.count >= 2) spreads.push(g.last - g.t0);
  }
  // con pochi accordi la misura non è affidabile: valori prudenti di riferimento
  const enough = spreads.length >= 8;
  const p75 = enough ? pct(spreads, 0.75, 0.025) : 0.025, p95 = enough ? pct(spreads, 0.95, 0.04) : 0.04;
  const minArpSpread = clamp(Math.max(2.2 * p75, p95 + 0.025), 0.07, 0.12);
  const minGraceGap = clamp(p95 + 0.012, 0.035, 0.07);

  // "passi": gruppi di note quasi simultanee, in ordine di tempo
  const steps = [];
  for (const i of order) {
    const last = steps[steps.length - 1];
    if (last && notes[i].on - last.t <= SIMULTANEOUS) last.ids.push(i);
    else steps.push({ t: notes[i].on, ids: [i] });
  }
  for (const s of steps) {
    s.pitch = s.ids.reduce((a, i) => a + notes[i].p, 0) / s.ids.length;
    s.end = Math.max(...s.ids.map(i => notes[i].off));
  }
  const iois = steps.slice(1).map((st, k) => st.t - steps[k].t).filter(x => x >= 0.1 && x <= 2);
  const fastest = pct(iois, 0.15, 0.3);                       // le tue note "veloci" normali
  const maxGraceGap = clamp(0.65 * fastest, 0.06, 0.11);
  const maxArpStep = Math.min(0.11, 0.8 * fastest);
  const graceOK = maxGraceGap >= minGraceGap + 0.015;          // se suoni velocissimo, niente acciaccature
  const calib = { p75, p95, minArpSpread, minGraceGap, maxGraceGap, fastest };

  const gapBefore = k => (k > 0 ? steps[k].t - steps[k - 1].t : Infinity);
  const gapAfter = k => (k < steps.length - 1 ? steps[k + 1].t - steps[k].t : Infinity);

  // ---- arpeggiati ----
  let groups = 0;
  for (let k = 0; k < steps.length; k++) {
    if (gapBefore(k) < 0.12) continue; // deve iniziare un gesto nuovo
    let dir = 0, j = k;
    while (j + 1 < steps.length) {
      const g = steps[j + 1].t - steps[j].t;
      const d = Math.sign(steps[j + 1].pitch - steps[j].pitch);
      if (g < SIMULTANEOUS || g > maxArpStep || d === 0 || (dir && d !== dir)) break;
      // un'arpeggiata scorre tra note vicine dell'accordo: un salto di oltre un'ottava (la melodia lontana) la interrompe
      if (Math.abs(steps[j + 1].pitch - steps[j].pitch) > 12) break;
      dir = d;
      j++;
    }
    const count = j - k + 1;
    if (count < 3) continue;
    // un'arpeggiata vera ha passi regolari; accordo + melodia in ritardo ha un passo minuscolo e poi un salto
    const stepGaps = [];
    for (let x = k; x < j; x++) stepGaps.push(steps[x + 1].t - steps[x].t);
    if (Math.max(...stepGaps) > 2.5 * Math.min(...stepGaps)) continue;
    const spread = steps[j].t - steps[k].t;
    if (spread < minArpSpread || spread > Math.min(0.32, 0.5 * beat)) continue;
    if (gapAfter(j) < Math.max(0.15, 2 * spread / (count - 1))) continue; // non è un passaggio veloce che continua
    // tutte le note restano tenute (tasto o pedale) quando arriva l'ultima: è un accordo, non una scala
    const lastT = steps[j].t;
    let held = true;
    for (let x = k; x < j && held; x++) {
      for (const i of steps[x].ids) if (notes[i].off < lastT + 0.03 && !pedalDown(lastT + 0.01)) held = false;
    }
    if (!held) continue;
    for (let x = k; x <= j; x++) for (const i of steps[x].ids) { arp[i] = groups; aOn[i] = steps[k].t; }
    arpDir[groups] = dir > 0 ? 'up' : 'down';
    groups++;
    k = j;
  }

  // ---- acciaccature ----
  const graceList = [];
  for (let k = 0; graceOK && k < steps.length - 1; k++) {
    if (gapBefore(k) < 0.15) continue;                       // isolata da ciò che precede (niente trilli o scale)
    for (let m = k + 1; m <= Math.min(k + 3, steps.length - 1); m++) {
      const graces = steps.slice(k, m);
      const main = steps[m];
      if (graces.some(s => s.ids.length !== 1 || arp[s.ids[0]] >= 0)) break;
      const durs = graces.map(s => notes[s.ids[0]].off - notes[s.ids[0]].on);
      const span = main.t - graces[0].t;
      const okGaps = graces.every((s, x) => {
        const g = (x + 1 < graces.length ? graces[x + 1].t : main.t) - s.t;
        return x + 1 < graces.length ? g >= 0.02 && g <= maxGraceGap : g >= minGraceGap && g <= maxGraceGap; // l'ultima: oltre la tua sgranatura
      });
      if (!okGaps || durs.some(d => d > 0.11) || span > Math.min(0.25, 0.3 * beat)) continue;
      if (graces.some(s => notes[s.ids[0]].off > main.t + 0.03)) continue; // rilasciate quando arriva la principale
      // di grado (seconda minore o maggiore) e la nota principale è la più vicina nell'accordo che segue
      let stepwise = true;
      for (let x = 0; x + 1 < graces.length; x++) if (Math.abs(notes[graces[x + 1].ids[0]].p - notes[graces[x].ids[0]].p) > 2) stepwise = false;
      const lastP = notes[graces[graces.length - 1].ids[0]].p;
      let mainIdx = main.ids[0];
      for (const i of main.ids) if (Math.abs(notes[i].p - lastP) < Math.abs(notes[mainIdx].p - lastP)) mainIdx = i;
      if (!stepwise || Math.abs(notes[mainIdx].p - lastP) > 2 || notes[mainIdx].p === lastP) continue;
      // la nota principale è lunga e ha spazio dopo di sé
      const mainDur = notes[mainIdx].off - notes[mainIdx].on;
      const meanGrace = durs.reduce((a, b) => a + b, 0) / durs.length;
      const sustained = mainDur >= Math.max(0.18, 3 * meanGrace) || (pedalDown(main.t + 0.05) && gapAfter(m) >= 0.25);
      if (!sustained || gapAfter(m) < 0.15) continue;
      graceList.push({ ids: graces.map(s => s.ids[0]), main: mainIdx, t: main.t });
      k = m - 1;
      break;
    }
  }
  // rete di sicurezza: se le "acciaccature" sono tante, è un modo di suonare, non un ornamento
  const graceNotes = graceList.reduce((a, g) => a + g.ids.length, 0);
  if (graceNotes <= Math.max(4, 0.15 * n)) {
    for (const g of graceList) for (const i of g.ids) { grace[i] = g.main; aOn[i] = aOn[g.main]; }
  }
  return { aOn, arp, grace, arpDir, calib };
}
