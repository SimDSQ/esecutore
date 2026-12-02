// Funzioni condivise tra la finestra e l'app nella barra dei menu.
// L'app per Mac esegue questo stesso codice con JavaScriptCore, anche a finestra chiusa.
import { METERS, trackBeats, averageBpm, guessMeter, extendBeats, detectFeel, COMPOUND_OF } from './tempo.js';
import { splitHands, quantizeIdea } from './quantize.js';
import { detectKey } from './analysis.js';
import { buildMusicXML } from './musicxml.js';
import { buildMidi } from './midifile.js';
import { detectOrnaments } from './ornaments.js';

const MONTHS = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
const pad2 = n => String(n).padStart(2, '0');
const round4 = x => Math.round(x * 10000) / 10000;

/** Identificativo leggibile, usato anche come nome del file */
export function makeId(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}-${Math.random().toString(36).slice(2, 6)}`;
}

export function defaultName(idea) {
  const d = new Date(idea.createdAt);
  const k = idea.analysis ? idea.analysis.key.name.replace(' magg.', ' maggiore').replace(' min.', ' minore') : '';
  return `${k ? 'Idea in ' + k : 'Idea'} · ${d.getDate()} ${MONTHS[d.getMonth()]} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** Analisi completa: mani, tonalità, battiti, metro suggerito */
export function analyseIdea(idea, { keepBeats = false } = {}) {
  idea.settings = idea.settings || { meter: null, pickup: 0, tempoSource: 'automatico' };
  // arpeggiati contati come un solo accordo, acciaccature escluse dal calcolo dei battiti
  const { aNotes, forBeats } = ornamentAware(idea);
  idea.hands = splitHands(aNotes);
  const key = detectKey(idea.notes);
  if (!keepBeats || !idea.beats || idea.beats.length < 2) idea.beats = trackBeats(forBeats, idea.pedal);
  if (!idea.settings.meter) chooseMeter(idea, forBeats);
  idea.settings.brain = BRAIN;
  idea.analysis = { key, bpm: Math.round(averageBpm(idea.beats, forBeats)) };
  idea.updatedAt = Date.now();
  return idea;
}

function ornamentAware(idea) {
  const orn = detectOrnaments(idea.notes, idea.pedal);
  const aNotes = idea.notes.map((n, i) => ({ ...n, on: orn.aOn[i] }));
  return { aNotes, forBeats: aNotes.filter((_, i) => orn.grace[i] < 0) };
}

/** Metro e anacrusi; se l'andatura è chiaramente ternaria, 6/8 · 9/8 · 12/8 invece di terzine ovunque */
function chooseMeter(idea, forBeats) {
  const g = guessMeter(forBeats, idea.pedal, idea.beats);
  const feel = detectFeel(forBeats, idea.beats);
  idea.settings.meter = feel.feel === 'ternary' && COMPOUND_OF[g.meter] ? COMPOUND_OF[g.meter] : g.meter;
  idea.settings.pickup = g.pickup;
}

/** Versione del "cervello": le idee registrate prima vengono rilette con quello nuovo */
export const BRAIN = 2;

/**
 * Idea registrata con un cervello più vecchio: se battiti e metro li aveva scelti lui (non tu),
 * li rilegge con quello attuale (per esempio un 12/8 che prima diventava 4/4 pieno di terzine).
 * Restituisce vero se l'idea è cambiata e va salvata.
 */
export function upgradeIdea(idea) {
  const s = idea.settings || (idea.settings = {});
  if ((s.brain || 1) >= BRAIN) return false;
  s.brain = BRAIN;
  if (s.tempoSource === 'automatico' && s.meterSource !== 'manuale' && idea.beats && idea.beats.length >= 3) {
    chooseMeter(idea, ornamentAware(idea).forBeats);
  }
  return true;
}

/** "Automatico": il cervello ricalcola battiti, metro e anacrusi */
export function regridIdea(idea) {
  const { forBeats } = ornamentAware(idea);
  idea.beats = trackBeats(forBeats, idea.pedal);
  chooseMeter(idea, forBeats);
  delete idea.settings.meterSource;
  idea.settings.brain = BRAIN;
  idea.settings.tempoSource = 'automatico';
  idea.analysis.bpm = Math.round(averageBpm(idea.beats, forBeats));
  return idea;
}

/** Battiti calcolati di nuovo, tenendo conto di arpeggiati e acciaccature */
export function beatsFor(idea) {
  return trackBeats(ornamentAware(idea).forBeats, idea.pedal);
}

/** Da una registrazione grezza a un'idea pronta */
export function ideaFromTake(take, prefs = {}) {
  const createdAt = take.startedAt || Date.now();
  const idea = analyseIdea({
    id: makeId(createdAt), createdAt, name: '', tags: [], favorite: false, text: '',
    notes: take.notes.map(n => ({ p: n.p, v: n.v, on: round4(n.on), off: round4(n.off) })),
    pedal: (take.pedal || []).map(e => ({ t: round4(e.t), down: !!e.down })),
    duration: round4(take.duration),
    settings: { meter: !prefs.defMeter || prefs.defMeter === 'auto' ? null : prefs.defMeter, pickup: 0, tempoSource: 'automatico' },
  });
  idea.name = defaultName(idea);
  return idea;
}

/**
 * Divide un'idea in due nel punto t (secondi). La griglia del tempo già sistemata viene conservata.
 * La prima parte mantiene l'identificativo originale.
 */
export function splitIdea(idea, t) {
  const a = idea.notes.filter(n => n.on < t), b = idea.notes.filter(n => n.on >= t);
  if (a.length < 2 || b.length < 2) return null;
  const meter = METERS[idea.settings.meter] || METERS['4/4'];
  const per = meter.perBar, pk = idea.settings.pickup || 0;
  const pedal = (idea.pedal || []).slice().sort((x, y) => x.t - y.t);
  const downAt = time => { let d = false; for (const e of pedal) { if (e.t > time) break; d = e.down; } return d; };
  const aEnd = Math.max(...a.map(n => n.off));
  const startB = Math.min(...b.map(n => n.on));

  const pedalA = pedal.filter(e => e.t < startB);
  if (downAt(startB - 0.001)) pedalA.push({ t: round4(Math.min(aEnd + 0.3, startB)), down: false });
  let beatsA = idea.beats.filter(x => x <= aEnd + 0.05);
  if (beatsA.length < 2) beatsA = idea.beats.slice(0, 2);
  const partA = {
    ...idea,
    name: idea.name + ' · parte 1',
    notes: a, pedal: pedalA, duration: round4(aEnd + 0.3),
    beats: extendBeats(beatsA, aEnd),
    settings: { ...idea.settings },
  };

  let j0 = 0;
  idea.beats.forEach((x, j) => { if (x <= startB + 0.08) j0 = j; });
  const shift = x => round4(x - startB);
  const notesB = b.map(n => ({ ...n, on: shift(n.on), off: shift(n.off) }));
  const endB = Math.max(...notesB.map(n => n.off));
  const pedalB = pedal.filter(e => e.t >= startB).map(e => ({ t: shift(e.t), down: e.down }));
  if (downAt(startB)) pedalB.unshift({ t: 0, down: true });
  const createdB = idea.createdAt + Math.round(startB * 1000);
  const partB = {
    id: makeId(createdB), createdAt: createdB,
    name: idea.name + ' · parte 2',
    tags: idea.tags.slice(), favorite: idea.favorite, text: '',
    notes: notesB, pedal: pedalB, duration: round4(endB + 0.3),
    beats: extendBeats(idea.beats.slice(j0).map(shift), endB),
    settings: { meter: idea.settings.meter, pickup: ((pk - j0) % per + per) % per, tempoSource: idea.settings.tempoSource },
  };
  return [analyseIdea(partA, { keepBeats: true }), analyseIdea(partB, { keepBeats: true })];
}

/** Spartito: scrittura da copista (predefinita) o fedele a ogni sfumatura dell'esecuzione */
export function exportMusicXML(idea, legato = true, ornaments = true, faithful = false) {
  return buildMusicXML(idea, quantizeIdea(idea, { legato, ornaments, style: faithful ? 'faithful' : 'rational' }), idea.analysis.key);
}

export function exportMidi(idea) {
  return buildMidi(idea, idea.analysis.key);
}
