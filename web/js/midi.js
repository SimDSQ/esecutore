// Ingresso MIDI: note, pedale, tasti di trasporto della KeyLab (porta DAW), e cattura automatica delle idee.

export class MidiInput {
  constructor(handlers) {
    this.h = handlers; // { noteOn(p,v,t), noteOff(p,t), pedal(down,t), transport(name), devices(list) }
    this.access = null;
    this.enabled = new Set();
  }
  async init() {
    if (!navigator.requestMIDIAccess) return { ok: false, reason: 'Questo browser non supporta il MIDI. Usa Chrome o Edge.' };
    try {
      this.access = await navigator.requestMIDIAccess({ sysex: false });
    } catch (e) {
      return { ok: false, reason: 'Permesso MIDI negato.' };
    }
    this.access.onstatechange = () => this.bind();
    this.bind();
    return { ok: true };
  }
  bind() {
    const list = [];
    for (const input of this.access.inputs.values()) {
      const isDaw = /\b(DAW|MCU|HUI|ALV)\b/i.test(input.name);
      list.push({ id: input.id, name: input.name, daw: isDaw, state: input.state });
      input.onmidimessage = e => this.onMessage(e, isDaw);
    }
    this.h.devices?.(list);
  }
  onMessage(e, isDaw) {
    const [st, d1, d2] = e.data;
    const type = st & 0xf0, ch = st & 0x0f;
    const t = e.timeStamp || performance.now();
    if (isDaw) { // KeyLab in modalità DAW (Mackie): tasti di trasporto
      if (type === 0x90 && d2 > 0) {
        const map = { 94: 'play', 93: 'stop', 95: 'record', 91: 'rewind', 92: 'forward', 86: 'loop' };
        if (map[d1]) this.h.transport?.(map[d1]);
      }
      return;
    }
    if (type === 0x90 && d2 > 0) this.h.noteOn?.(d1, d2, t, ch);
    else if (type === 0x80 || (type === 0x90 && d2 === 0)) this.h.noteOff?.(d1, t, ch);
    else if (type === 0xb0 && d1 === 64) this.h.pedal?.(d2 >= 64, t);
    else if (type === 0xb0 && (d1 === 0x75 || d1 === 0x76)) {} // ignorati
  }
}

/** Tastiera del computer come piccolo pianoforte (per provare senza KeyLab) */
export class ComputerKeyboard {
  constructor(handlers) {
    this.h = handlers;
    this.octave = 4;
    this.down = new Map();
    this.enabled = false;
    const KEYS = 'awsedftgyhujkolp';
    window.addEventListener('keydown', e => {
      if (!this.enabled || e.repeat || e.metaKey || e.ctrlKey || isTyping(e)) return;
      const k = e.key.toLowerCase();
      if (k === 'z') { this.octave = Math.max(1, this.octave - 1); return; }
      if (k === 'x') { this.octave = Math.min(7, this.octave + 1); return; }
      if (k === 'shift') { this.h.pedal?.(true, performance.now()); return; }
      const i = KEYS.indexOf(k);
      if (i < 0) return;
      const p = 12 * (this.octave + 1) + i;
      this.down.set(k, p);
      this.h.noteOn?.(p, 80, performance.now(), 0);
    });
    window.addEventListener('keyup', e => {
      if (!this.enabled) return;
      const k = e.key.toLowerCase();
      if (k === 'shift') { this.h.pedal?.(false, performance.now()); return; }
      if (this.down.has(k)) { this.h.noteOff?.(this.down.get(k), performance.now(), 0); this.down.delete(k); }
    });
  }
}

export const isTyping = e => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName) || e.target?.isContentEditable;

/**
 * Registra sempre. Un'idea inizia alla prima nota e si chiude da sola dopo qualche secondo di silenzio
 * (tasti rilasciati e pedale alzato), oppure con "Salva adesso".
 */
export class Capture {
  constructor({ silence = 4, minNotes = 3, onStart, onUpdate, onFinish }) {
    Object.assign(this, { silence, minNotes, onStart, onUpdate, onFinish });
    this.take = null;
    this.active = new Map();
    this.pedalDown = false;
    this.paused = false;
    this.timer = null;
  }
  now() { return performance.now(); }
  rel(t) { return (t - this.take.t0) / 1000; }
  noteOn(p, v, t) {
    if (this.paused) return;
    if (!this.take) {
      this.take = { t0: t, notes: [], pedal: this.pedalDown ? [{ t: 0, down: true }] : [] };
      this.onStart?.(this.take);
    }
    if (this.active.has(p)) this.noteOff(p, t);
    const n = { p, v, on: this.rel(t), off: null };
    this.take.notes.push(n);
    this.active.set(p, n);
    this.arm();
    this.onUpdate?.(this.take);
  }
  noteOff(p, t) {
    const n = this.active.get(p);
    if (!n || !this.take) return;
    n.off = Math.max(n.on + 0.02, this.rel(t));
    this.active.delete(p);
    this.arm();
    this.onUpdate?.(this.take);
  }
  pedal(down, t) {
    this.pedalDown = down;
    if (!this.take || this.paused) return;
    const last = this.take.pedal[this.take.pedal.length - 1];
    if (!last || last.down !== down) this.take.pedal.push({ t: this.rel(t), down });
    this.arm();
    this.onUpdate?.(this.take);
  }
  arm() {
    clearTimeout(this.timer);
    if (!this.take) return;
    if (this.active.size > 0) return;
    const wait = (this.pedalDown ? this.silence * 2.5 : this.silence) * 1000;
    this.timer = setTimeout(() => this.finish(), wait);
  }
  /** Chiude l'idea in corso (anche a mano) */
  finish() {
    clearTimeout(this.timer);
    const take = this.take;
    if (!take) return null;
    const end = this.rel(this.now());
    for (const n of this.active.values()) n.off = end;
    this.active.clear();
    this.take = null;
    const notes = take.notes.filter(n => n.off != null);
    if (notes.length < this.minNotes) { this.onFinish?.(null); return null; }
    const lastOff = Math.max(...notes.map(n => n.off));
    const pedal = take.pedal.filter(e => e.t <= lastOff + 3);
    if (pedal.length && pedal[pedal.length - 1].down) pedal.push({ t: Math.min(end, lastOff + 1), down: false });
    const result = { notes, pedal, duration: lastOff + 0.3, startedAt: Date.now() - (this.now() - take.t0) };
    this.onFinish?.(result);
    return result;
  }
  /** Note "vive" per la visualizzazione */
  liveNotes() {
    if (!this.take) return [];
    const t = this.rel(this.now());
    return this.take.notes.map(n => ({ ...n, off: n.off ?? t, held: n.off == null }));
  }
}
