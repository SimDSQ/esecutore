// Un piccolo pianoforte sintetico: per riascoltare le idee, battere il tempo sopra,
// e (se vuoi) sentirti mentre suoni la KeyLab, che non ha suoni propri.
export class Player {
  constructor() {
    this.ctx = null; this.timer = null; this.playing = false; this.onTick = null;
    this.voices = new Set();          // voci della riproduzione
    this.live = new Map();            // voci dal vivo per altezza
    this.livePedal = false; this.liveSustained = new Set();
  }
  ensure() {
    if (!this.ctx) {
      const ctx = this.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14; comp.ratio.value = 3;
      comp.connect(ctx.destination);
      this.master = ctx.createGain(); this.master.gain.value = 0.9;
      const dry = ctx.createGain(); dry.gain.value = 0.85;
      const wet = ctx.createGain(); wet.gain.value = 0.2;
      const rev = ctx.createConvolver(); rev.buffer = this.impulse(2.2);
      this.master.connect(dry).connect(comp);
      this.master.connect(rev).connect(wet).connect(comp);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    return this.ctx;
  }
  impulse(sec) {
    const r = this.ctx.sampleRate, len = Math.floor(sec * r);
    const b = this.ctx.createBuffer(2, len, r);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
    }
    return b;
  }
  /** Crea una voce. release = istante di rilascio, oppure null (si rilascia dopo con voice.release) */
  voice(p, v, at, release = null) {
    const ctx = this.ctx;
    const f = 440 * 2 ** ((p - 69) / 12);
    const g = ctx.createGain();
    const peak = 0.22 * (v / 127) ** 1.6 * Math.min(1.3, (440 / f) ** 0.25);
    const tau = Math.min(4, Math.max(0.35, 1.8 * (220 / f) ** 0.6));
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(peak, at + 0.004);
    g.gain.setTargetAtTime(peak * 0.35, at + 0.004, 0.12);
    g.gain.setTargetAtTime(0, at + 0.25, tau);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(Math.min(16000, f * (3 + v / 18)), at);
    lp.frequency.setTargetAtTime(Math.min(12000, f * 2.5), at, 0.4);
    lp.connect(g).connect(this.master);
    const oscs = [];
    for (const [m, a, type] of [[1, 1, 'triangle'], [2, 0.35, 'sine'], [3, 0.12, 'sine'], [4.02, 0.05, 'sine']]) {
      if (f * m > 18000) continue;
      const o = ctx.createOscillator(); o.type = type; o.frequency.value = f * m * (1 + (m - 1) * 0.0007);
      const og = ctx.createGain(); og.gain.value = a;
      o.connect(og).connect(lp);
      o.start(at);
      oscs.push(o);
    }
    const vc = {
      done: false,
      release: (t) => {
        if (vc.done) return; vc.done = true;
        const tt = Math.max(t, ctx.currentTime);
        g.gain.setTargetAtTime(0, tt, 0.09);
        for (const o of oscs) o.stop(tt + 0.7);
        setTimeout(() => { this.voices.delete(vc); }, (tt - ctx.currentTime + 0.8) * 1000);
      },
    };
    if (release != null) vc.release(Math.max(at + 0.01, release));
    else setTimeout(() => vc.release(ctx.currentTime), 20000); // sicurezza
    return vc;
  }
  /** Note da suonare: con il pedale le note durano fino al rilascio del pedale */
  effective(idea) {
    const pedal = (idea.pedal || []).slice().sort((a, b) => a.t - b.t);
    const upAfter = t => {
      let down = false;
      for (const e of pedal) { if (e.t > t) { if (down && !e.down) return e.t; } else down = e.down; }
      return down ? Infinity : t;
    };
    const ns = idea.notes.map(n => ({ ...n, rel: Math.min(upAfter(n.off), n.off + 8) })).sort((a, b) => a.on - b.on);
    const lastBy = new Map();
    for (const n of ns) { const prev = lastBy.get(n.p); if (prev && prev.rel > n.on) prev.rel = n.on; lastBy.set(n.p, n); }
    return ns;
  }
  play(idea, { from = 0, rate = 1, preroll = 0, onEnd } = {}) {
    this.stop();
    const ctx = this.ensure();
    const notes = this.effective(idea);
    const start = ctx.currentTime + 0.08 + preroll;
    this.startCtx = start; this.from = from; this.rate = rate; this.playing = true;
    const lat = (ctx.outputLatency || ctx.baseLatency || 0) * 1000;
    this.startPerf = performance.now() + (start - ctx.currentTime) * 1000 + lat;
    const end = Math.max(0, ...notes.map(n => n.off)) + 0.4;
    let i = notes.findIndex(n => n.on >= from);
    if (i < 0) i = notes.length;
    const tick = () => {
      const horizon = (ctx.currentTime - start + 0.25) * rate + from;
      while (i < notes.length && notes[i].on <= horizon) {
        const n = notes[i++];
        const at = Math.max(ctx.currentTime, start + (n.on - from) / rate);
        this.voices.add(this.voice(n.p, n.v, at, start + (n.rel - from) / rate));
      }
      const pos = this.position();
      this.onTick?.(pos);
      if (pos > end) { this.stop(); onEnd?.(); }
    };
    this.timer = setInterval(tick, 25);
    tick();
  }
  position() {
    if (!this.playing) return null;
    return (this.ctx.currentTime - this.startCtx) * this.rate + this.from;
  }
  perfToIdea(perf) { return (perf - this.startPerf) / 1000 * this.rate + this.from; }
  stop() {
    clearInterval(this.timer); this.timer = null;
    if (this.ctx) for (const v of [...this.voices]) v.release(this.ctx.currentTime);
    const was = this.playing;
    this.playing = false;
    if (was) this.onTick?.(null);
  }
  // ---- ascolto dal vivo ----
  liveOn(p, v) {
    const ctx = this.ensure();
    this.liveOff(p, true);
    this.live.set(p, this.voice(p, v, ctx.currentTime));
    this.liveSustained.delete(p);
  }
  liveOff(p, force = false) {
    const vc = this.live.get(p);
    if (!vc) return;
    if (this.livePedal && !force) { this.liveSustained.add(p); return; }
    vc.release(this.ctx.currentTime);
    this.live.delete(p);
  }
  livePedalSet(down) {
    this.livePedal = down;
    if (!down) { for (const p of this.liveSustained) this.liveOff(p, true); this.liveSustained.clear(); }
  }
}
