// Dalla performance libera a valori ritmici scrivibili, usando la mappa del tempo.
import { METERS, tempoMap, clusterOnsets } from './tempo.js';
import { detectOrnaments } from './ornaments.js';
import { decompose } from './musicxml.js';

/**
 * Divisione mani: segue la posizione di ciascuna mano nel tempo.
 * Restituisce un array (0 = mano destra / chiave di violino, 1 = sinistra / basso).
 */
export function splitHands(notes) {
  const hands = new Array(notes.length).fill(0);
  if (!notes.length) return hands;
  const clusters = clusterOnsets(notes, 0.05);
  let rh = 67, lh = 48;
  let lastL = 52, lastR = 67, tL = -9, tR = -9; // ultima nota (e quando) di ciascuna mano
  for (const c of clusters) {
    const ns = c.notes.slice().sort((a, b) => a.p - b.p);
    let bestK = 0, bestCost = Infinity;
    for (let k = 0; k <= ns.length; k++) {
      const L = ns.slice(0, k), R = ns.slice(k);
      let cost = 0;
      for (const n of L) cost += Math.abs(n.p - lh) * 0.4 + (n.p > 72 ? (n.p - 72) * 2 : 0);
      for (const n of R) cost += Math.abs(n.p - rh) * 0.4 + (n.p < 48 ? (48 - n.p) * 2 : 0);
      // continuità melodica: la nota più vicina a quella appena suonata da quella mano
      const recent = dt => Math.max(0.3, 1.2 - Math.max(0, dt));
      if (L.length) cost += Math.abs(L[L.length - 1].p - lastL) * 0.5 * recent(c.t - tL);
      if (R.length) cost += Math.abs(R[0].p - lastR) * 0.5 * recent(c.t - tR);
      // apertura della mano: fino all'ottava è comoda, fino alla decima possibile, oltre no
      const spanCost = sp => (sp > 16 ? 60 : sp > 12 ? (sp - 12) * 1.5 : 0);
      if (L.length) cost += spanCost(L[L.length - 1].p - L[0].p);
      if (R.length) cost += spanCost(R[R.length - 1].p - R[0].p);
      if (L.length > 5) cost += 40;
      if (R.length > 5) cost += 40;
      // leggera preferenza per il do centrale come confine
      for (const n of L) if (n.p >= 60) cost += 0.8;
      for (const n of R) if (n.p < 60) cost += 0.8;
      if (cost < bestCost) { bestCost = cost; bestK = k; }
    }
    ns.forEach((n, idx) => { hands[n.i] = idx < bestK ? 1 : 0; });
    const L = ns.slice(0, bestK), R = ns.slice(bestK);
    // "recente" conta fino al rilascio del tasto, non solo all'attacco
    if (L.length) { lastL = L[L.length - 1].p; tL = Math.max(...L.map(n => n.off)); }
    if (R.length) { lastR = R[0].p; tR = Math.max(...R.map(n => n.off)); }
    if (L.length) lh = lh * 0.6 + 0.4 * (L.reduce((s, n) => s + n.p, 0) / L.length);
    if (R.length) rh = rh * 0.6 + 0.4 * (R.reduce((s, n) => s + n.p, 0) / R.length);
    if (rh - lh < 7) { const m = (rh + lh) / 2; rh = m + 3.5; lh = m - 3.5; }
  }
  return hands;
}

// ---------- scelta delle figure di ogni movimento ----------
// "fedele": ogni movimento per conto suo, tolleranza stretta (la scrittura di prima)
const FAITHFUL = {
  sigma: 0.075,
  simple: [[1, 0], [2, 0.5], [4, 1.6], [3, 2.0], [6, 3.6], [8, 4.8], [16, 7]],
  compound: [[1, 0], [3, 0.5], [6, 1.8], [2, 1.6], [12, 4.5], [4, 2.8], [24, 7]],
};
// "copista": tollera il rubato, preferisce figure semplici e coerenti tra movimenti vicini.
// Biscrome e semibiscrome costano molto: compaiono solo dove i passaggi veloci ci sono davvero.
const RATIONAL = {
  sigma: 0.1,
  simple: [[1, 0], [2, 0.3], [4, 1.8], [3, 2.6], [6, 4.5], [8, 6.5], [16, 9.5]],
  compound: [[1, 0], [3, 0.3], [6, 1.8], [2, 1.6], [4, 2.8], [12, 5], [24, 8.5]],   // 2 e 4: duine e quartine, scritte puntate
};
const family = g => (g === 1 ? 0 : g % 3 === 0 ? 3 : 2);

/** I tempi deboli costano un poco di più (non nelle duine e quartine del movimento composto: sono regolari per natura) */
function weakCost(k, g, compound) {
  if (k === 0 || k === g || (compound && (g === 2 || g === 4))) return 0;
  const f = k / g;
  if (Math.abs(f - 0.5) < 1e-9) return 0;
  if (g % 3 === 0) return 0.35;
  return Math.abs(f * 4 - Math.round(f * 4)) < 1e-9 ? 0.3 : 0.6;
}

/**
 * Costo di scrivere gli attacchi di un movimento con la suddivisione g, e posizione di ciascuno.
 * items: attacchi (già raggruppati in accordi) in ordine di tempo: { r: posizione 0..1 nel movimento, seq: continua un passaggio veloce }.
 * Le note restano nell'ordine in cui sono state suonate: due attacchi nella stessa posizione diventano
 * un accordo solo pagando, e dentro un passaggio veloce quasi mai.
 */
function emission(items, g, prior, sigma, compound) {
  const n = items.length;
  if (!n) return { cost: 0, slots: [] };
  const S = g;
  const err = (r, k) => Math.min(9, ((r - k / g) / sigma) ** 2);
  let prev = new Array(S);
  for (let k = 0; k < S; k++) prev[k] = err(items[0].r, k) + weakCost(k, g, compound);
  const back = [];
  for (let i = 1; i < n; i++) {
    const it = items[i], cur = new Array(S), bk = new Array(S);
    let best = Infinity, bi = -1;                       // il migliore con l'attacco precedente in una posizione prima di k
    for (let k = 0; k < S; k++) {
      const advance = best + err(it.r, k) + weakCost(k, g, compound);
      const merge = prev[k] + 3 + (it.seq ? 12 : 0) + err(it.r, k);
      if (advance <= merge) { cur[k] = advance; bk[k] = bi; } else { cur[k] = merge; bk[k] = k; }
      if (prev[k] < best) { best = prev[k]; bi = k; }
    }
    back.push(bk);
    prev = cur;
  }
  let k = 0;
  for (let x = 1; x < S; x++) if (prev[x] < prev[k]) k = x;
  let cost = prev[k] + prior;
  const slots = new Array(n);
  slots[n - 1] = k;
  for (let i = n - 1; i > 0; i--) { k = back[i - 1][k]; slots[i - 1] = k; }
  // note suonate a distanze uguali restano uguali sulla carta (il contrario, pareggiare il rubato, è sempre permesso)
  for (let i = 2; i < n; i++) {
    const p1 = items[i - 1].r - items[i - 2].r, p2 = items[i].r - items[i - 1].r;
    const w1 = slots[i - 1] - slots[i - 2], w2 = slots[i] - slots[i - 1];
    if (w1 > 0 && w2 > 0 && p1 / p2 > 0.8 && p1 / p2 < 1.25 && (w1 / w2 >= 1.5 || w1 / w2 <= 0.67)) cost += 1.5;
  }
  return { cost, slots };
}

function chooseGridsIndependent(perBeat, table, compound, maxGrid) {
  const cand = (compound ? table.compound : table.simple).filter(([g]) => g <= maxGrid);
  const grids = new Map();
  for (const [j, items] of perBeat) {
    let best = cand[0][0], bestCost = Infinity;
    for (const [g, c] of cand) { const { cost } = emission(items, g, c, table.sigma, compound); if (cost < bestCost) { bestCost = cost; best = g; } }
    grids.set(j, best);
  }
  return grids;
}

/** Copista: sceglie le figure di tutta la frase insieme (Viterbi), premiando la coerenza tra movimenti */
function chooseGridsDP(perBeat, table, compound, maxGrid, priorScale) {
  const grids = new Map();
  if (!perBeat.size) return grids;
  const cand = (compound ? table.compound : table.simple).filter(([g]) => g <= maxGrid);
  const K = cand.length;
  const keys = [...perBeat.keys()];
  const j0 = Math.min(...keys), j1 = Math.max(...keys);
  let prev = new Array(K).fill(0);
  const back = [];
  for (let j = j0; j <= j1; j++) {
    const items = perBeat.get(j) || [];
    const cur = new Array(K), arg = new Array(K);
    for (let k = 0; k < K; k++) {
      const [g, c] = cand[k];
      let best = Infinity, bi = 0;
      for (let p = 0; p < K; p++) {
        const gp = cand[p][0], fa = family(g), fb = family(gp);
        const change = g === gp ? 0 : fa && fb && fa !== fb ? 0.7 : 0.25; // binario ↔ ternario costa di più
        const v = prev[p] + (items.length ? change : 0);                     // un movimento vuoto non spinge a cambiare
        if (v < best) { best = v; bi = p; }
      }
      cur[k] = best + emission(items, g, c * priorScale, table.sigma, compound).cost;
      arg[k] = bi;
    }
    back.push(arg);
    prev = cur;
  }
  let k = prev.indexOf(Math.min(...prev));
  for (let j = j1; j >= j0; j--) {
    if (perBeat.has(j)) grids.set(j, cand[k][0]);
    k = back[j - j0][k];
  }
  return grids;
}

/**
 * Passaggi veloci: una nota singola che segue la precedente (scala, figura), anche quasi attaccata,
 * non va fusa con lei in un accordo. ns: note di una mano in ordine di attacco.
 * Segue se la precedente viene lasciata quando arriva lei (legato), oppure se continua una scala per gradi.
 */
function markRuns(ns, onT) {
  const seq = new Array(ns.length).fill(false);
  const single = ns.map((n, x) => (x === 0 || onT(n.i) - onT(ns[x - 1].i) > 0.012) && (x === ns.length - 1 || onT(ns[x + 1].i) - onT(n.i) > 0.012));
  for (let x = 1; x < ns.length; x++) {
    const a = ns[x - 1], b = ns[x];
    const dt = onT(b.i) - onT(a.i), dp = b.p - a.p;
    if (b.bOn - a.bOn > 0.25 || dp === 0 || Math.abs(dp) > 7) continue;
    // una scala per gradi continua anche se due note sono uscite quasi insieme, purché la scala prosegua dopo
    const z = x >= 2 ? ns[x - 2] : null, c = ns[x + 1];
    const step = (u, v) => Math.abs(v.p - u.p) >= 1 && Math.abs(v.p - u.p) <= 2 && Math.sign(v.p - u.p) === Math.sign(dp);
    const scale = Math.abs(dp) <= 2 && seq[x - 1] && z && step(z, a)
      && (dt > 0.012 || (c && step(b, c) && onT(c.i) - onT(b.i) > 0.012 && c.bOn - b.bOn <= 0.25));
    if (scale) { seq[x] = true; continue; }
    if (!single[x] || !single[x - 1]) continue;
    seq[x] = a.off - onT(b.i) <= Math.max(0.06, dt);   // legato: la precedente viene lasciata quando arriva questa
  }
  return seq;
}

/**
 * Copista: niente legature a valori minuscoli. Se la nota allungata fino alla successiva si scrive
 * solo con una legatura a un valore più breve della croma, finisce prima e il poco che resta diventa pausa.
 */
function cleanEnd(s, e, playedEnd, ctx) {
  if (e - s <= 6) return e;
  const [b0, b1] = ctx.barOf(s);
  const pieces = decompose(s, Math.min(e, b1), b0, ctx.q);
  if (pieces.length <= 1 && e <= b1) return e;
  const firstEnd = pieces[0].start + pieces[0].dur;
  if (e - firstEnd < 24) return firstEnd;                              // il poco che resta diventa pausa
  if (pieces[0].dur < 24 && playedEnd <= firstEnd + 3) return firstEnd; // una nota suonata corta non si lega a una lunga
  return e;
}

/**
 * Copista: la melodia che arriva un attimo dopo (o prima) del basso è espressione, non ritmo.
 * Gli attacchi delle due mani entro 0,2 movimenti (e 160 ms) si scrivono insieme, sul tempo più forte.
 */
function alignHands(bOn, notes, hands, skip) {
  const groups = [[], []];
  const order = notes.map((_, i) => i).filter(i => !skip(i)).sort((a, b) => bOn[a] - bOn[b]);
  for (const i of order) {
    const gs = groups[hands[i]] || groups[0];
    const g = gs[gs.length - 1];
    if (g && bOn[i] - g.b < 0.06) g.ids.push(i); else gs.push({ b: bOn[i], t: notes[i].on, ids: [i] });
  }
  const weak = b => { const f = ((b % 1) + 1) % 1; return Math.min(f, 1 - f, Math.abs(f - 0.5) + 0.12); };
  const busy = (gs, a, b, at) => gs.some(g => g !== a && g !== b && Math.abs(g.b - at) < 0.3);
  const taken = new Set();
  for (const r of groups[0]) {
    let best = null;
    for (const l of groups[1]) {
      if (taken.has(l)) continue;
      const db = Math.abs(l.b - r.b);
      if (db <= 0.2 && Math.abs(l.t - r.t) <= 0.16 && (!best || db < Math.abs(best.b - r.b))) best = l;
    }
    if (!best || Math.abs(best.b - r.b) < 0.03) continue;
    if (busy(groups[0], r, best, r.b) || busy(groups[1], r, best, best.b)) continue; // dentro un passaggio veloce: è ritmo vero
    const target = weak(best.b) <= weak(r.b) ? best.b : r.b;
    for (const i of [...r.ids, ...best.ids]) bOn[i] = target;
    taken.add(best);
  }
}

/**
 * Quantizza un'idea. Posizioni in "divisioni" (48 per semiminima; il movimento vale m.L divisioni).
 * opts: { style: 'rational' (copista, predefinito) | 'faithful', legato (solo fedele), ornaments, maxGrid }
 */
export function quantizeIdea(idea, opts = {}) {
  const meter = METERS[idea.settings?.meter || '4/4'] || METERS['4/4'];
  const L = meter.L;
  const rational = opts.style !== 'faithful';
  const table = rational ? RATIONAL : FAITHFUL;
  const legato = opts.legato !== false;
  const maxGrid = opts.maxGrid || (meter.compound ? 24 : 16);
  const notes = idea.notes;
  const map = tempoMap(idea.beats);
  const hands = idea.hands && idea.hands.length === notes.length ? idea.hands : splitHands(notes);
  const pedal = (idea.pedal || []).slice().sort((a, b) => a.t - b.t);

  // arpeggiati e acciaccature (si possono spegnere): onset "musicale" e note di abbellimento a parte
  const orn = opts.ornaments === false ? null : detectOrnaments(notes, pedal);
  const onT = i => (orn ? orn.aOn[i] : notes[i].on);
  const isGrace = i => !!orn && orn.grace[i] >= 0;
  const bOnAll = notes.map((_, i) => map.toBeat(onT(i)));
  if (rational) alignHands(bOnAll, notes, hands, isGrace);

  // finestra degli accordi: quanto sgrani di solito le note di un accordo (misurato su questa esecuzione)
  const chordWin = orn && orn.calib ? Math.max(0.03, Math.min(0.06, orn.calib.p95 + 0.012)) : 0.04;

  // 1. per ogni mano: attacchi raggruppati in accordi (le note di un passaggio veloce restano separate), movimento di ciascuno
  const H = [0, 1].map(h => {
    const ns = notes.map((n, i) => ({ ...n, i, h: hands[i], bOn: bOnAll[i], bOff: map.toBeat(Math.max(n.off, onT(i) + 0.02)) }))
      .filter(n => n.h === h && !isGrace(n.i))
      .sort((a, b) => a.bOn - b.bOn || a.p - b.p);
    const seq = markRuns(ns, onT);
    const groups = [];
    ns.forEach((n, x) => {
      const g = groups[groups.length - 1];
      const close = g && (n.bOn - g.b < 0.06 || onT(n.i) - g.t < chordWin);
      if (close && !seq[x]) g.items.push(n); else groups.push({ b: n.bOn, t: onT(n.i), items: [n], seq: seq[x] });
    });
    for (const g of groups) { g.j = Math.floor(g.b + 1e-9); g.r = g.b - g.j; }
    // l'ultimo attacco appena prima del tempo, se è più vicino al tempo del primo attacco che segue,
    // è il tempo suonato in anticipo (per esempio la prima nota di una scala velocissima)
    groups.forEach((g, x) => {
      const nx = groups[x + 1];
      if (g.r < 0.88 || (nx && nx.j === g.j)) return;
      const first = nx && nx.j === g.j + 1 ? nx : null;
      if (!first || 1 - g.r < first.r) { g.j += 1; g.r -= 1; }
    });
    const perBeat = new Map();
    for (const g of groups) {
      if (!perBeat.has(g.j)) perBeat.set(g.j, []);
      perBeat.get(g.j).push(g);
    }
    return { ns, perBeat };
  });

  // 2. figure di ogni movimento, mano per mano
  const scaleOf = h => (rational && h === 1 ? 1.3 : 1);       // la sinistra accompagna: ancora più semplice
  const G = H.map(({ perBeat }, h) => (rational
    ? chooseGridsDP(perBeat, table, meter.compound, maxGrid, scaleOf(h))
    : chooseGridsIndependent(perBeat, table, meter.compound, maxGrid)));
  // le due mani che attaccano insieme dentro il movimento usano la stessa divisione (le poliritmie restano libere)
  const priorOf = new Map((meter.compound ? table.compound : table.simple).map(([g, c]) => [g, c]));
  for (const [j, rg] of H[0].perBeat) {
    const lg = H[1].perBeat.get(j), gR = G[0].get(j), gL = G[1].get(j);
    if (!lg || gR === gL) continue;
    if (!rg.some(a => Math.abs(a.r) > 0.06 && lg.some(c => Math.abs(a.b - c.b) < 0.03))) continue;
    let best = gR, bestCost = Infinity;
    for (const g of [gR, gL]) {
      const cost = emission(rg, g, priorOf.get(g) * scaleOf(0), table.sigma, meter.compound).cost
        + emission(lg, g, priorOf.get(g) * scaleOf(1), table.sigma, meter.compound).cost;
      if (cost < bestCost) { bestCost = cost; best = g; }
    }
    G[0].set(j, best); G[1].set(j, best);
  }

  // 3. posizioni, accordi e durate di ogni pentagramma
  const staves = [0, 1].map(h => {
    const { ns, perBeat } = H[h];
    const grids = G[h];
    const gridAt = j => grids.get(j) ?? (meter.compound ? 3 : 2);
    const posOf = new Map();
    for (const [j, gs] of perBeat) {
      const g = gridAt(j);
      const { slots } = emission(gs, g, 0, table.sigma, meter.compound);
      gs.forEach((grp, x) => {
        const pos = Math.max(0, Math.round((j + slots[x] / g) * L));
        for (const n of grp.items) posOf.set(n.i, pos);
      });
    }
    const qOff = (b, onDiv) => {
      const j = Math.floor(b + 1 / 24);
      const g = rational ? Math.min(gridAt(j), meter.compound ? 3 : 2) : gridAt(j); // il copista chiude le note alla croma
      let d = Math.round((j + Math.round((b - j) * g) / g) * L);
      const minStep = L / gridAt(Math.floor(onDiv / L));
      if (d < onDiv + minStep) d = onDiv + minStep;
      return d;
    };
    const pk = Math.max(0, Math.min(meter.perBar - 1, idea.settings?.pickup || 0)) * L, barLen = meter.perBar * L;
    const endCtx = {
      q: { L, meter, staffGridAt: gridAt },
      barOf: s => { if (s < pk) return [0, pk]; const b0 = pk + Math.floor((s - pk) / barLen) * barLen; return [b0, b0 + barLen]; },
    };
    // 2. accordi (stesso attacco quantizzato); ogni nota ricorda quando hai lasciato il tasto
    const byStart = new Map();
    for (const n of ns) {
      const s = posOf.get(n.i);
      const e = Math.max(s + 1, qOff(n.bOff, s));
      if (!byStart.has(s)) byStart.set(s, { start: s, recs: [] });
      byStart.get(s).recs.push({ p: n.p, end: e, v: n.v, off: n.off, i: n.i });
    }
    const attacks = [...byStart.values()].sort((x, y) => x.start - y.start);
    const chordOf = (start, recs) => {
      const c = {
        start,
        end: Math.max(...recs.map(r => r.end)),
        pitches: [...new Set(recs.map(r => r.p))].sort((x, y) => x - y),
        vel: recs.reduce((t, r) => t + r.v, 0) / recs.length,
        tOff: Math.max(...recs.map(r => r.off)),
        ids: recs.map(r => r.i),
      };
      if (orn) {
        const g = c.ids.map(i => orn.arp[i]).find(x => x >= 0);
        if (g !== undefined) { c.arp = orn.arpDir[g]; c.arpNum = g + 1; }
      }
      return c;
    };
    // 3. voci: dove tieni una nota esterna (la melodia in alto, il basso in fondo) mentre il resto della mano
    //    si muove, il copista scrive due voci; altrove una voce sola, ad accordi
    const twoBars = voiceBars(attacks, h, endCtx.barOf);
    const upper = [], lower = [];              // voce di sopra (gambi in su) e di sotto (gambi in giù)
    let outerUntil = -Infinity;
    for (const c of attacks) {
      if (!twoBars.has(endCtx.barOf(c.start)[0])) { upper.push(chordOf(c.start, c.recs)); continue; }
      const ps = c.recs.map(r => r.p), op = h === 0 ? Math.max(...ps) : Math.min(...ps);
      const outer = c.start >= outerUntil ? c.recs.filter(r => r.p === op) : [];
      const inner = c.recs.filter(r => !outer.includes(r));
      if (outer.length) outerUntil = Math.max(...outer.map(r => r.end));
      const [outerList, innerList] = h === 0 ? [upper, lower] : [lower, upper];
      if (outer.length) outerList.push(chordOf(c.start, outer));
      if (inner.length) innerList.push(chordOf(c.start, inner));
    }
    // fine della zona a due voci che contiene una posizione (la voce di sotto non va oltre)
    const zoneEnd = pos => { let b1 = endCtx.barOf(pos)[1]; while (twoBars.has(b1)) b1 = endCtx.barOf(b1)[1]; return b1; };
    // 4. durate: in ogni voce un accordo dura al massimo fino al successivo
    const finish = (list, capped) => {
      for (let i = 0; i < list.length; i++) {
        const c = list[i], next = list[i + 1];
        const pedalDown = pedalIsDown(pedal, c.tOff);
        if (rational) {
          // copista: niente pausette né frammenti; la nota dura fino alla successiva se c'è pedale o il silenzio è breve
          if (next) {
            const gap = next.start - c.end;
            if (gap > 0 && (pedalDown || gap <= L)) c.end = next.start;
          } else {
            c.end = Math.max(c.end, Math.ceil(c.end / L) * L);
            if (pedalDown) { const up = pedal.find(e => !e.down && e.t > c.tOff); if (up) c.end = Math.max(c.end, Math.ceil(map.toBeat(up.t)) * L); }
          }
        } else if (legato) {
          if (next) {
            const gap = next.start - c.end;
            if (gap > 0 && (gap <= L / 2 || pedalDown)) c.end = next.start;
          } else if (pedalDown) {
            const up = pedal.find(e => !e.down && e.t > c.tOff);
            if (up) c.end = Math.max(c.end, Math.ceil(map.toBeat(up.t)) * L);
          }
        }
        if (next && c.end > next.start) c.end = next.start;
        if (capped) c.end = Math.min(c.end, zoneEnd(c.start));
        if (c.end <= c.start) c.end = c.start + L / 4;
        if (rational) c.end = cleanEnd(c.start, c.end, map.toBeat(c.tOff) * L, endCtx);
      }
      return list;
    };
    const chords = finish(upper, false);
    finish(lower, true);
    return { chords, lower, grids, gridAt };
  });

  // acciaccature: davanti all'accordo che contiene la loro nota principale
  if (orn) {
    const gi = notes.map((_, i) => i).filter(isGrace).sort((a, b) => notes[a].on - notes[b].on);
    for (const i of gi) {
      const main = orn.grace[i];
      const st = staves[hands[main]] || staves[0];
      const chord = st.chords.find(c => c.ids.includes(main)) || st.lower.find(c => c.ids.includes(main));
      if (chord) (chord.graces = chord.graces || []).push(notes[i].p);
    }
  }

  // pedale quantizzato a mezzo movimento (o terzo nei composti)
  const pq = meter.compound ? 3 : 2;
  const pedalQ = pedal.map(e => ({ div: Math.max(0, Math.round(map.toBeat(e.t) * pq) / pq * L), down: e.down }));
  // quanto è usato il pedale (frazione della durata): al copista basta "con Ped." se è usato spesso
  let pedalTime = 0, downAt = null;
  for (const e of pedal) { if (e.down && downAt == null) downAt = e.t; else if (!e.down && downAt != null) { pedalTime += e.t - downAt; downAt = null; } }
  if (downAt != null) pedalTime += Math.max(0, (idea.duration || 0) - downAt);
  const pedalShare = idea.duration ? pedalTime / idea.duration : 0;

  const lastEnd = Math.max(L, ...staves.flatMap(s => s.chords.concat(s.lower).map(c => c.end)));
  return { meter, L, staves, pedal: pedalQ, pedalShare, totalDiv: lastEnd, map, hands, rational };
}

/**
 * Battute a due voci: c'è una nota esterna (la più alta a destra, la più bassa a sinistra) tenuta col dito
 * almeno una croma oltre l'attacco seguente, mentre sotto (o sopra) la mano suona altre note, tutte dalla parte interna.
 * Restituisce l'inizio (in divisioni) di ogni battuta interessata, comprese quelle che la nota tenuta attraversa.
 */
function voiceBars(attacks, h, barOf) {
  const bars = new Set();
  attacks.forEach((c, x) => {
    const ps = c.recs.map(r => r.p), o = h === 0 ? Math.max(...ps) : Math.min(...ps);
    const end = Math.max(...c.recs.filter(r => r.p === o).map(r => r.end));
    const under = [];
    for (let y = x + 1; y < attacks.length && attacks[y].start < end - 6; y++) under.push(attacks[y]);
    if (!under.length || end < under[0].start + 24) return;
    if (!under.every(d => d.recs.every(r => (h === 0 ? r.p < o : r.p > o)))) return;
    for (let b = barOf(c.start)[0]; b < end; b = barOf(b)[1]) bars.add(b);
  });
  return bars;
}

function pedalIsDown(pedal, t) {
  let down = false;
  for (const e of pedal) { if (e.t > t + 0.02) break; down = e.down; }
  return down;
}
