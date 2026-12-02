// Genera MusicXML (pianoforte, due pentagrammi) dalla quantizzazione. Si apre in Dorico, MuseScore, Sibelius.
import { spellingTable, spell, dynamicFor } from './analysis.js';

const TYPES = [
  [288, 'whole', 1], [192, 'whole', 0], [144, 'half', 1], [96, 'half', 0], [72, 'quarter', 1], [48, 'quarter', 0],
  [36, 'eighth', 1], [24, 'eighth', 0], [18, '16th', 1], [12, '16th', 0], [9, '32nd', 1], [6, '32nd', 0], [3, '64th', 0],
];
const typeOf = d => { const t = TYPES.find(x => x[0] === d); return t ? { type: t[1], dots: t[2] } : null; };

// alterazioni in chiave e nomi MusicXML delle alterazioni
const SHARPS = ['F', 'C', 'G', 'D', 'A', 'E', 'B'], FLATS = ['B', 'E', 'A', 'D', 'G', 'C', 'F'];
function keyAlterOf(fifths) {
  const m = {};
  if (fifths > 0) SHARPS.slice(0, fifths).forEach(st => { m[st] = 1; });
  if (fifths < 0) FLATS.slice(0, -fifths).forEach(st => { m[st] = -1; });
  return step => m[step] || 0;
}
const ACC_NAME = { '-2': 'flat-flat', '-1': 'flat', 0: 'natural', 1: 'sharp', 2: 'double-sharp' };

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Scompone un segmento [s,e) di una battuta in valori scrivibili */
export function decompose(s, e, barStart, q) {
  const { L, meter, staffGridAt } = q;
  const pieces = [];
  let pos = s;
  let guard = 0;
  while (pos < e && guard++ < 500) {
    const beatIdx = Math.floor(pos / L);
    const beatStart = beatIdx * L, beatEnd = beatStart + L;
    const g = staffGridAt(beatIdx);
    const tupletBeat = !meter.compound && (g === 3 || g === 6);
    const dupletBeat = meter.compound && (g === 2 || g === 4);   // 2 o 4 dentro il movimento composto: valori puntati
    if (pos === beatStart && e - pos >= L) {
      const r = Math.round((pos - barStart) / L);
      const multi = meter.compound ? [288, 144, 72] : [192, 144, 96, 72, 48];
      let chosen = null;
      for (const v of multi) {
        const k = v / L;
        if (v > e - pos) continue;
        if (v % L) { // semiminima puntata: finisce a metà del movimento seguente, che non deve essere a terzine
          const g2 = staffGridAt(beatIdx + Math.floor(k));
          if (g2 === 3 || g2 === 6 || barStart + meter.perBar * L < pos + v) continue;
        }
        // non attraversare la metà della battuta nei metri pari (4/4, 12/8) se non si parte dall'inizio
        const half = meter.perBar === 4 ? 2 : meter.perBar === 5 ? 3 : null;
        if (half && r !== 0 && r < half && r + k > half) continue;
        chosen = v; break;
      }
      if (chosen) { pieces.push({ start: pos, dur: chosen, ...typeOf(chosen), tuplet: false, beatIdx }); pos += chosen; continue; }
    }
    const end = Math.min(e, beatEnd);
    const rem = end - pos;
    let values;
    if (tupletBeat) values = [32, 16, 8];
    else if (dupletBeat) values = [36, 18, 9];
    else if (meter.compound) {
      // nel 6/8 · 9/8 · 12/8 si vedono le crome: una nota che parte tra due crome arriva alla croma seguente
      // (la seconda metà del movimento può essere una croma puntata: è la duina senza parentesi)
      const toEighth = pos - beatStart === 36 && rem === 36 ? 36 : (pos - beatStart) % 24 ? 24 - (pos - beatStart) % 24 : Infinity;
      values = [72, 48, 36, 24, 18, 12, 9, 6, 3].filter(x => x <= toEighth);
    } else values = [48, 36, 24, 18, 12, 9, 6, 3];
    let v = values.find(x => x <= rem);
    if (!v) { // resto non rappresentabile: lo si scrive come il valore più vicino
      pieces.push({ start: pos, dur: rem, type: '32nd', dots: 0, tuplet: false, beatIdx });
      pos = end; continue;
    }
    if (tupletBeat) pieces.push({ start: pos, dur: v, ...typeOf(v * 3 / 2), tuplet: g, beatIdx }); // terzina (3) o sestina (6)
    else pieces.push({ start: pos, dur: v, ...typeOf(v), tuplet: false, beatIdx });
    pos += v;
  }
  return pieces;
}

function pedalTimeline(pedal, L, total) {
  const ev = pedal.filter(e => e.div <= total).sort((a, b) => a.div - b.div);
  const out = [];
  let down = false;
  for (let i = 0; i < ev.length; i++) {
    const e = ev[i];
    if (e.down && !down) {
      const prev = out[out.length - 1];
      if (prev && prev.type === 'stop' && e.div - prev.div <= L / 2) prev.type = 'change';
      else out.push({ div: e.div, type: 'start' });
      down = true;
    } else if (!e.down && down) {
      out.push({ div: e.div, type: 'stop' });
      down = false;
    }
  }
  if (down) out.push({ div: total, type: 'stop' });
  return out;
}

export function buildMusicXML(idea, q, key) {
  const { L, meter, staves, map } = q;
  const table = spellingTable(key);
  const keyAlter = keyAlterOf(key ? key.fifths : 0);
  const pickup = Math.max(0, Math.min(meter.perBar - 1, idea.settings?.pickup || 0));
  const barLen = meter.perBar * L;
  const total = q.totalDiv;
  const bars = [];
  if (pickup > 0) bars.push({ start: 0, end: pickup * L, number: 0, implicit: true });
  let s = pickup * L, num = 1;
  while (s < total || bars.length === 0) { bars.push({ start: s, end: s + barLen, number: num++ }); s += barLen; }

  // segmenti continui (note + pause) per ogni voce di ogni pentagramma: [voce di sopra, voce di sotto o null]
  const endAll = bars[bars.length - 1].end;
  const segsOf = chords => {
    const out = [];
    let pos = 0;
    for (const c of chords) {
      if (c.start > pos) out.push({ start: pos, end: c.start, pitches: null });
      out.push({ start: c.start, end: c.end, pitches: c.pitches, vel: c.vel, graces: c.graces, arp: c.arp, arpNum: c.arpNum });
      pos = c.end;
    }
    if (pos < endAll) out.push({ start: pos, end: endAll, pitches: null });
    return out;
  };
  const segs = staves.map(st => [segsOf(st.chords), st.lower && st.lower.length ? segsOf(st.lower) : null]);

  /** Valori, legature, gruppi irregolari e travature di una voce in una battuta */
  const piecesOf = (inBar, bar, qq) => {
    const pieces = [];
    for (const sg of inBar) {
      const a = Math.max(sg.start, bar.start), b = Math.min(sg.end, bar.end);
      const ps = decompose(a, b, bar.start, qq);
      ps.forEach((p, k) => {
        p.pitches = sg.pitches;
        const first = k === 0 && a === sg.start; // ornamenti solo sul primo pezzo della nota
        p.graces = first ? sg.graces : null;
        p.arp = first ? sg.arp : null;
        p.arpNum = sg.arpNum;
        if (sg.pitches) {
          p.tieStop = k > 0 || a > sg.start;
          p.tieStart = k < ps.length - 1 || b < sg.end;
        }
      });
      pieces.push(...ps);
    }
    // parentesi delle terzine, per movimento
    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i];
      if (!p.tuplet) continue;
      const prev = pieces[i - 1], next = pieces[i + 1];
      if (!prev || !prev.tuplet || prev.beatIdx !== p.beatIdx) p.tupStart = true;
      if (!next || !next.tuplet || next.beatIdx !== p.beatIdx) p.tupStop = true;
    }
    // travature: crome e valori più brevi dello stesso movimento sotto la stessa trave
    const LEVELS = { eighth: 1, '16th': 2, '32nd': 3, '64th': 4 };
    const lv = p => (p.pitches && LEVELS[p.type]) || 0;
    const beatOf = p => Math.floor((p.start - bar.start) / L);
    for (let i = 0; i < pieces.length;) {
      if (!lv(pieces[i])) { i++; continue; }
      let j = i;
      while (j + 1 < pieces.length && lv(pieces[j + 1]) && beatOf(pieces[j + 1]) === beatOf(pieces[i])) j++;
      if (j > i) {
        for (let k = i; k <= j; k++) {
          pieces[k].beams = [k === i ? 'begin' : k === j ? 'end' : 'continue'];
          for (let l = 2; l <= lv(pieces[k]); l++) {
            const prev = k > i && lv(pieces[k - 1]) >= l, next = k < j && lv(pieces[k + 1]) >= l;
            pieces[k].beams.push(prev && next ? 'continue' : prev ? 'end' : next ? 'begin' : k === i ? 'forward hook' : 'backward hook');
          }
        }
      }
      i = j + 1;
    }
    return pieces;
  };

  /** Alterazioni: valgono per la battuta, l'ottava e tutte le voci del pentagramma, in ordine di tempo */
  const assignAccidentals = layers => {
    const items = [];
    layers.forEach((pieces, v) => pieces.forEach(p => {
      if (!p.pitches) return;
      (p.graces || []).forEach((m, k) => items.push({ t: p.start - 1 + k / 100, v, p, g: k, m }));
      p.pitches.forEach((m, k) => items.push({ t: p.start, v, p, k, m }));
    }));
    items.sort((x, y) => x.t - y.t || x.v - y.v);
    const state = new Map();
    for (const it of items) {
      const sp = spell(it.m, table);
      let out = '';
      if (it.g !== undefined || !it.p.tieStop) {
        const key = sp.step + sp.octave, a = sp.alter || 0;
        const cur = state.has(key) ? state.get(key) : keyAlter(sp.step);
        if (a !== cur) { state.set(key, a); out = `<accidental>${ACC_NAME[a]}</accidental>`; }
      }
      if (it.g !== undefined) (it.p.graceAcc = it.p.graceAcc || [])[it.g] = out;
      else (it.p.acc = it.p.acc || [])[it.k] = out;
    }
  };

  const rational = !!q.rational;
  // copista: niente pedale battuta per battuta, basta "con Ped." se il pedale è usato spesso
  const pedalEv = rational ? [] : pedalTimeline(q.pedal, L, total);
  const xml = [];
  xml.push('<?xml version="1.0" encoding="UTF-8" standalone="no"?>');
  xml.push('<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">');
  xml.push('<score-partwise version="4.0">');
  xml.push(`<work><work-title>${esc(idea.name || 'Idea')}</work-title></work>`);
  xml.push('<identification><encoding><software>Esecutore</software></encoding></identification>');
  xml.push('<part-list><score-part id="P1"><part-name print-object="no">Pianoforte</part-name><part-abbreviation print-object="no">Pf.</part-abbreviation></score-part></part-list>');
  xml.push('<part id="P1">');

  // tempo medio di ogni battuta -> indicazioni di tempo leggibili
  const barBpm = bars.map(bar => {
    const b0 = Math.round(bar.start / L), b1 = Math.round(bar.end / L);
    let sum = 0, cnt = 0;
    for (let b = b0; b < b1; b++) { sum += map.bpmAt(b); cnt++; }
    return sum / Math.max(1, cnt);
  });
  const marks = rational ? copyistTempo(bars, barBpm) : tempoMarks(bars, barBpm);
  const dynMarks = rational ? copyistDynamics(bars, staves) : null;
  let lastDyn = null;
  bars.forEach((bar, bi) => {
    xml.push(`<measure number="${bar.number}"${bar.implicit ? ' implicit="yes"' : ''}>`);
    if (bi === 0) {
      xml.push('<attributes><divisions>48</divisions>');
      xml.push(`<key><fifths>${key ? key.fifths : 0}</fifths><mode>${key ? key.mode : 'major'}</mode></key>`);
      xml.push(`<time${meter.free ? ' print-object="no"' : ''}><beats>${meter.beats}</beats><beat-type>${meter.unit}</beat-type></time>`);
      xml.push('<staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes>');
    }
    for (const mk of marks.get(bi) || []) xml.push(mk.kind === 'metronome' ? metronomeXml(mk.bpm, meter) : wordsXml(mk.text));
    if (rational && bi === 0 && q.pedalShare > 0.25) {
      xml.push('<direction placement="below"><direction-type><words font-style="italic">con Ped.</words></direction-type><staff>2</staff></direction>');
    }
    // dinamica: della frase (copista) o di ogni battuta (fedele)
    const vels = rational ? [] : staves.flatMap(st => st.chords.filter(c => c.start >= bar.start && c.start < bar.end).map(c => c.vel));
    if (rational && dynMarks.get(bi)) {
      xml.push(`<direction placement="below"><direction-type><dynamics><${dynMarks.get(bi)}/></dynamics></direction-type><staff>1</staff></direction>`);
    }
    if (vels.length) {
      const dyn = dynamicFor(vels.reduce((a, b) => a + b, 0) / vels.length);
      if (dyn !== lastDyn) {
        xml.push(`<direction placement="below"><direction-type><dynamics><${dyn}/></dynamics></direction-type><staff>1</staff></direction>`);
        lastDyn = dyn;
      }
    }

    staves.forEach((st, si) => {
      const staffNo = si + 1, barDur = bar.end - bar.start;
      if (si === 1) xml.push(`<backup><duration>${barDur}</duration></backup>`);
      const qq = { L, meter, staffGridAt: st.gridAt };
      const pedHere = si === 1 ? pedalEv.filter(p => p.div >= bar.start && p.div < bar.end) : [];
      const here = sgs => sgs.filter(sg => sg.end > bar.start && sg.start < bar.end);
      const top = here(segs[si][0]);
      const low = segs[si][1] ? here(segs[si][1]) : [];
      const two = low.some(sg => sg.pitches);
      if (!two && top.length === 1 && !top[0].pitches) {
        for (const p of pedHere) xml.push(pedalXml(p, p.div - bar.start));
        xml.push(`<note><rest measure="yes"/><duration>${barDur}</duration><voice>${si === 0 ? 1 : 5}</voice><staff>${staffNo}</staff></note>`);
        return;
      }
      const layers = [piecesOf(top, bar, qq)].concat(two ? [piecesOf(low, bar, qq)] : []);
      assignAccidentals(layers);
      layers.forEach((pieces, v) => {
        const voice = (si === 0 ? 1 : 5) + v;
        const stem = two ? (v === 0 ? 'up' : 'down') : null;
        if (v === 1) xml.push(`<backup><duration>${barDur}</duration></backup>`);
        let gap = 0;                                   // nella voce di sotto le pause non si vedono
        const flush = () => { if (gap) xml.push(`<forward><duration>${gap}</duration><voice>${voice}</voice><staff>${staffNo}</staff></forward>`); gap = 0; };
        for (const p of pieces) {
          if (v === 0) for (const pe of pedHere) if (pe.div >= p.start && pe.div < p.start + p.dur) xml.push(pedalXml(pe, pe.div - p.start));
          if (v === 1 && !p.pitches) { gap += p.dur; continue; }
          flush();
          if (p.graces && p.graces.length) xml.push(graceXml(p, voice, staffNo, table));
          xml.push(noteXml(p, voice, staffNo, table, stem));
        }
        flush();
      });
    });
    if (bi === bars.length - 1) xml.push('<barline location="right"><bar-style>light-heavy</bar-style></barline>');
    else if (meter.free) xml.push('<barline location="right"><bar-style>dashed</bar-style></barline>');
    xml.push('</measure>');
  });
  xml.push('</part></score-partwise>');
  return xml.join('\n');
}

/**
 * Il rubato non diventa una pioggia di metronomi: un tempo iniziale, poi "accel." / "rit."
 * quando il tempo cambia davvero, e un nuovo metronomo (o "a tempo") quando si stabilizza.
 */
const MAELZEL = [40, 42, 44, 46, 48, 50, 52, 54, 56, 58, 60, 63, 66, 69, 72, 76, 80, 84, 88, 92, 96, 100, 104, 108, 112, 116, 120, 126, 132, 138, 144, 152, 160, 168, 176, 184, 192, 200, 208];

/** Copista: un solo tempo, il valore da metronomo più vicino all'andamento tipico. Il rubato lo fa chi suona. */
export function copyistTempo(bars, bpm) {
  const vals = bars.map((b, i) => (b.implicit ? null : bpm[i])).filter(v => Number.isFinite(v)).sort((a, b) => a - b);
  const typical = vals.length ? vals[Math.floor(vals.length / 2)] : bpm[0] || 80;
  const nice = MAELZEL.reduce((best, x) => (Math.abs(x - typical) < Math.abs(best - typical) ? x : best), MAELZEL[0]);
  return new Map([[0, [{ kind: 'metronome', bpm: nice }]]]);
}

/** Copista: dinamiche della frase, non della battuta (media mobile; si segna solo un cambio che dura) */
export function copyistDynamics(bars, staves) {
  const raw = bars.map(bar => {
    const v = staves.flatMap(st => st.chords.filter(c => c.start >= bar.start && c.start < bar.end).map(c => c.vel));
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
  });
  const smooth = raw.map((_, i) => {
    const w = raw.slice(Math.max(0, i - 2), i + 3).filter(x => x != null);
    return w.length ? w.reduce((a, b) => a + b, 0) / w.length : null;
  });
  const level = smooth.map(v => (v == null ? null : dynamicFor(v)));
  const marks = new Map();
  let last = null, lastAt = -99;
  level.forEach((lv, i) => {
    if (!lv) return;
    if (last === null) { marks.set(i, lv); last = lv; lastAt = i; return; }
    const holds = level.slice(i, i + 3).every(x => x === lv || x == null);
    if (lv !== last && i - lastAt >= 4 && holds) { marks.set(i, lv); last = lv; lastAt = i; }
  });
  return marks;
}

export function tempoMarks(bars, bpm) {
  const marks = new Map();
  const add = (i, m) => { if (!marks.has(i)) marks.set(i, []); marks.get(i).push(m); };
  const n = bars.length;
  const first = n > 1 && bars[0].implicit ? 1 : 0;
  let ref = bpm[first];
  if (n - first >= 2 && Math.abs(bpm[first + 1] / bpm[first] - 1) < 0.05) ref = (bpm[first] + bpm[first + 1]) / 2;
  const base = ref;
  add(0, { kind: 'metronome', bpm: Math.round(ref) });
  let state = 'steady';
  const mark = (i, v) => {
    const here = (marks.get(i) || []).filter(m => m.kind !== 'words'); // un metronomo sostituisce accel./rit. nella stessa battuta
    marks.set(i, here);
    if (Math.abs(v / base - 1) < 0.05 && Math.abs(ref / base - 1) >= 0.05) { add(i, { kind: 'words', text: 'a tempo' }); ref = base; }
    else { add(i, { kind: 'metronome', bpm: Math.round(v) }); ref = v; }
    state = 'steady';
  };
  for (let i = first + 1; i < n; i++) {
    const nx = i + 1 < n ? bpm[i + 1] / bpm[i] : null;
    if (state === 'steady') {
      const r = bpm[i] / ref;
      if (Math.abs(r - 1) < 0.07) continue;           // rubato normale
      const up = r > 1;
      if (nx === null) { if (!up) { add(i, { kind: 'words', text: 'rit.' }); state = 'rit'; } continue; }
      if (up ? nx > 1.03 : nx < 0.97) { add(i, { kind: 'words', text: up ? 'accel.' : 'rit.' }); state = up ? 'accel' : 'rit'; }
      else if (Math.abs(nx - 1) < 0.05) mark(i, bpm[i]); // nuovo tempo che si mantiene
      // altrimenti: una battuta isolata più lenta o più mossa, è rubato
    } else {
      if (state === 'rit' && i >= n - 2) continue;      // ritardando finale: lo si lascia arrivare
      const step = bpm[i] / bpm[i - 1];
      if (state === 'accel' ? step < 0.97 : step > 1.03) { mark(i - 1, bpm[i - 1]); i--; continue; } // inversione: si fissa il punto di arrivo
      if (nx !== null && Math.abs(nx - 1) < 0.04) mark(i, bpm[i]);
    }
  }
  return marks;
}

function metronomeXml(bpm, meter) {
  const dot = meter.compound ? '<beat-unit-dot/>' : '';
  const qbpm = Math.round(meter.compound ? bpm * 1.5 : bpm);
  return `<direction placement="above"><direction-type><metronome parentheses="no"><beat-unit>quarter</beat-unit>${dot}<per-minute>${bpm}</per-minute></metronome></direction-type><staff>1</staff><sound tempo="${qbpm}"/></direction>`;
}

function wordsXml(text) {
  return `<direction placement="above"><direction-type><words font-style="italic">${esc(text)}</words></direction-type><staff>1</staff></direction>`;
}

/** Acciaccature: una sola = croma barrata; più di una = semicrome */
function graceXml(p, voice, staff, table) {
  const graces = p.graces, single = graces.length === 1;
  return graces.map((m, k) => {
    const sp = spell(m, table);
    const alter = sp.alter ? `<alter>${sp.alter}</alter>` : '';
    return `<note><grace${single ? ' slash="yes"' : ''}/><pitch><step>${sp.step}</step>${alter}<octave>${sp.octave}</octave></pitch><voice>${voice}</voice><type>${single ? 'eighth' : '16th'}</type>${(p.graceAcc && p.graceAcc[k]) || ''}<staff>${staff}</staff></note>`;
  }).join('');
}

function pedalXml(p, offset) {
  const off = offset ? `<offset>${offset}</offset>` : '';
  return `<direction placement="below"><direction-type><pedal type="${p.type}" line="yes" sign="yes"/></direction-type>${off}<staff>2</staff></direction>`;
}

function noteXml(p, voice, staff, table, stem) {
  const tm = !p.tuplet ? '' : p.tuplet === 6
    ? '<time-modification><actual-notes>6</actual-notes><normal-notes>4</normal-notes><normal-type>16th</normal-type></time-modification>'
    : '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>';
  const dots = '<dot/>'.repeat(p.dots || 0);
  const tupN = (p.tupStart ? '<tuplet type="start" bracket="yes"/>' : '') + (p.tupStop ? '<tuplet type="stop"/>' : '');
  if (!p.pitches) {
    const nt = tupN ? `<notations>${tupN}</notations>` : '';
    return `<note><rest/><duration>${p.dur}</duration><voice>${voice}</voice><type>${p.type}</type>${dots}${tm}<staff>${staff}</staff>${nt}</note>`;
  }
  return p.pitches.map((m, i) => {
    const sp = spell(m, table);
    const alter = sp.alter ? `<alter>${sp.alter}</alter>` : '';
    const ties = (p.tieStop ? '<tie type="stop"/>' : '') + (p.tieStart ? '<tie type="start"/>' : '');
    const tied = (p.tieStop ? '<tied type="stop"/>' : '') + (p.tieStart ? '<tied type="start"/>' : '');
    const arp = p.arp ? `<arpeggiate number="${p.arpNum || 1}"${p.arp === 'down' ? ' direction="down"' : ''}/>` : '';
    const notations = tied + (i === 0 ? tupN : '') + arp;
    const beams = i === 0 && p.beams ? p.beams.map((b, l) => `<beam number="${l + 1}">${b}</beam>`).join('') : '';
    return `<note>${i > 0 ? '<chord/>' : ''}<pitch><step>${sp.step}</step>${alter}<octave>${sp.octave}</octave></pitch><duration>${p.dur}</duration>${ties}<voice>${voice}</voice><type>${p.type}</type>${dots}${(p.acc && p.acc[i]) || ''}${tm}${stem ? `<stem>${stem}</stem>` : ''}<staff>${staff}</staff>${beams}${notations ? `<notations>${notations}</notations>` : ''}</note>`;
  }).join('');
}
