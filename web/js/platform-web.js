// Piattaforma "browser": Web MIDI, archivio IndexedDB, pianoforte sintetico WebAudio.
import { MidiInput, ComputerKeyboard, Capture } from './midi.js';
import { Player } from './synth.js';
import { allIdeas, putIdea, deleteIdea } from './store.js';
import { ideaFromTake } from './engine.js';

export async function create(ev, prefs) {
  const player = new Player();
  let mode = 'capture';
  let tapping = false;

  const capture = new Capture({
    silence: prefs.silence,
    onStart: () => ev.rec('on'),
    onFinish: res => {
      ev.rec(mode === 'capture' ? 'idle' : 'paused');
      if (!res) return;
      const idea = ideaFromTake(res, prefs);
      putIdea(idea).then(() => ev.ideaAdded(idea));
    },
  });
  const tapAt = perf => { if (tapping) ev.tap(player.perfToIdea(perf)); };

  const handlers = {
    noteOn(p, v, t, ch) {
      if (mode === 'tap') return tapAt(t);
      if (mode === 'melody') { if (prefs.monitor) { player.liveOn(p, v); setTimeout(() => player.liveOff(p), 300); } return ev.note(p, v, t); }
      if (ch === 9) return; // pad (canale 10)
      if (prefs.monitor) player.liveOn(p, v);
      capture.noteOn(p, v, t);
    },
    noteOff(p, t, ch) {
      if (prefs.monitor) player.liveOff(p);
      if (mode !== 'capture' || ch === 9) return;
      capture.noteOff(p, t);
    },
    pedal(down, t) {
      if (mode === 'tap') { if (down) tapAt(t); return; }
      if (prefs.monitor) player.livePedalSet(down);
      capture.pedal(down, t);
    },
    transport: name => ev.transport(name),
    devices: list => ev.devices(list.map(d => ({ ...d, enabled: true }))),
  };
  const midi = new MidiInput(handlers);
  midi.init().then(r => { if (!r.ok) ev.devices(null, r.reason); });
  const qwerty = new ComputerKeyboard(handlers);
  qwerty.enabled = !!prefs.qwerty;

  return {
    kind: 'web',
    features: { dorico: false, folder: false, login: false, pauseInApps: false },
    loadIdeas: () => allIdeas(),
    saveIdea: idea => putIdea(idea),
    deleteIdea: id => deleteIdea(id),
    setMode(m) {
      if (m !== 'capture' && capture.take) capture.finish();
      mode = m;
      capture.paused = m !== 'capture';
    },
    saveNow() { if (!capture.take) return false; capture.finish(); return true; },
    live() {
      const take = capture.take;
      if (!take) return null;
      return { notes: capture.liveNotes(), pedal: take.pedal, t: (performance.now() - take.t0) / 1000 };
    },
    play(idea, opts) { player.play(idea, opts); },
    stop() { player.stop(); },
    get playing() { return player.playing; },
    set onTick(fn) { player.onTick = fn; },
    startTap(idea, rate, onEnd) {
      tapping = true;
      player.play(idea, { from: 0, rate, preroll: 1.2, onEnd: () => { tapping = false; onEnd(); } });
    },
    tapKey(perf) { tapAt(perf); },
    stopTap() { tapping = false; player.stop(); },
    setPrefs(p) { capture.silence = p.silence; qwerty.enabled = !!p.qwerty; if (p.monitor) player.ensure(); },
    async exportFile({ kind, name, text, bytes }) {
      const type = kind === 'midi' ? 'audio/midi' : kind === 'backup' ? 'application/json' : 'application/vnd.recordare.musicxml+xml';
      const blob = new Blob([bytes ? new Uint8Array(bytes) : text], { type });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      return { ok: true, where: 'Download' };
    },
    revealFolder() {},
    ready() {},
  };
}
