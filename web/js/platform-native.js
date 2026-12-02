// Piattaforma "Mac": l'app nella barra dei menu ascolta la KeyLab, salva i file e suona.
// Questa finestra riceve gli eventi e manda comandi attraverso un piccolo ponte.
import { ComputerKeyboard } from './midi.js';

export async function create(ev, prefs) {
  const post = msg => window.webkit.messageHandlers.esecutore.postMessage(msg);
  let seq = 0;
  const pending = new Map();
  const request = (cmd, data = {}) => new Promise(resolve => {
    const id = ++seq;
    pending.set(id, resolve);
    post({ cmd, id, ...data });
  });

  // copia locale della registrazione in corso, solo per disegnarla
  const mirror = { take: null, t0: 0, active: new Map() };
  let tick = null, onEnd = null, playing = false;

  function takeEvent(m) {
    const now = performance.now();
    if (m.ev === 'start' || m.ev === 'sync') {
      mirror.take = { notes: [], pedal: [] };
      mirror.active = new Map();
      if (m.ev === 'sync') {
        mirror.take.notes = (m.notes || []).map(n => ({ ...n }));
        for (const n of mirror.take.notes) if (n.off == null) mirror.active.set(n.p, n);
        mirror.take.pedal = m.pedal || [];
      }
    }
    if (!mirror.take) return;
    if (m.t != null) mirror.t0 = now - m.t * 1000;
    if (m.ev === 'on') {
      const old = mirror.active.get(m.p);
      if (old) old.off = m.t;
      const n = { p: m.p, v: m.v, on: m.t, off: null };
      mirror.take.notes.push(n);
      mirror.active.set(m.p, n);
    } else if (m.ev === 'off') {
      const n = mirror.active.get(m.p);
      if (n) { n.off = m.t; mirror.active.delete(m.p); }
    } else if (m.ev === 'pedal') {
      mirror.take.pedal.push({ t: m.t, down: m.down });
    } else if (m.ev === 'end') {
      mirror.take = null;
    }
  }

  window.native = {
    receive(m) {
      switch (m.type) {
        case 'reply': { const r = pending.get(m.id); pending.delete(m.id); if (r) r(m.value); break; }
        case 'devices': ev.devices(m.list); break;
        case 'rec': ev.rec(m.state, m.app); break;
        case 'take': takeEvent(m); break;
        case 'ideaAdded': ev.ideaAdded(m.idea); break;
        case 'ideaRemoved': if (ev.ideaRemoved) ev.ideaRemoved(m.id); break;
        case 'note': ev.note(m.p, m.v, performance.now()); break;
        case 'tap': ev.tap(m.t); break;
        case 'tick': playing = m.pos != null; if (tick) tick(m.pos); break;
        case 'ended': { playing = false; if (tick) tick(null); const f = onEnd; onEnd = null; if (f) f(); break; }
        case 'transport': ev.transport(m.name); break;
        case 'select': ev.select(m.id); break;
        case 'prefs': ev.prefs(m.prefs); break;
      }
    },
  };

  const state = await fetch('/api/state').then(r => r.json());
  Object.assign(prefs, state.prefs || {});

  // la tastiera del computer suona "dentro" l'app nativa, come se fosse la KeyLab
  const qwerty = new ComputerKeyboard({
    noteOn: (p, v) => post({ cmd: 'inject', kind: 'on', p, v }),
    noteOff: p => post({ cmd: 'inject', kind: 'off', p }),
    pedal: down => post({ cmd: 'inject', kind: 'pedal', down }),
  });
  qwerty.enabled = !!prefs.qwerty;

  return {
    kind: 'native',
    state,
    features: { dorico: !!state.features?.dorico, doricoName: state.features?.doricoName || 'Dorico', folder: true, login: true, pauseInApps: true },
    async loadIdeas() { return fetch('/api/ideas').then(r => r.json()); },
    saveIdea(idea) { post({ cmd: 'saveIdea', id: idea.id, json: JSON.stringify(idea) }); return Promise.resolve(); },
    deleteIdea(id) { post({ cmd: 'deleteIdea', id }); return Promise.resolve(); },
    setMode(m) { post({ cmd: 'mode', mode: m }); },
    saveNow() { post({ cmd: 'saveNow' }); return !!mirror.take; },
    live() {
      if (!mirror.take) return null;
      const t = (performance.now() - mirror.t0) / 1000;
      return { notes: mirror.take.notes.map(n => ({ ...n, off: n.off ?? t, held: n.off == null })), pedal: mirror.take.pedal, t };
    },
    play(idea, { from = 0, rate = 1, preroll = 0, onEnd: cb } = {}) {
      onEnd = cb || null; playing = true;
      post({ cmd: 'play', id: idea.id, from, rate, preroll, tap: false });
    },
    stop() {
      onEnd = null;
      post({ cmd: 'stop' });
      if (playing) { playing = false; if (tick) tick(null); }
    },
    get playing() { return playing; },
    set onTick(fn) { tick = fn; },
    startTap(idea, rate, cb) {
      onEnd = cb; playing = true;
      post({ cmd: 'play', id: idea.id, from: 0, rate, preroll: 1.2, tap: true });
    },
    tapKey() { post({ cmd: 'tap' }); },
    stopTap() {
      onEnd = null;
      post({ cmd: 'stop' });
      if (playing) { playing = false; if (tick) tick(null); }
    },
    setPrefs(p) { qwerty.enabled = !!p.qwerty; post({ cmd: 'prefs', prefs: p }); },
    exportFile(f) { return request('export', f); },
    revealFolder() { post({ cmd: 'revealFolder' }); },
    ready() { post({ cmd: 'ready' }); },
  };
}
