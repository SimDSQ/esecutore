// Doppio pentagramma in notazione proporzionale (l'asse orizzontale è il tempo reale).
// Modalità "live": scorre mentre suoni. Modalità "edit": si sposta/zooma e mostra i battiti trascinabili;
// con editNotes si modificano le note suonate (scegli, sposta, allunga, aggiungi, togli).
import { spell, spellingTable } from './analysis.js';

const SEMI = [0, 2, 4, 5, 7, 9, 11];
const SHARP_ORDER = [3, 0, 4, 1, 5, 2, 6], FLAT_ORDER = [6, 2, 5, 1, 4, 0, 3]; // fa do sol re la mi si · si mi la re sol do fa
const keyAlterOf = (step, fifths) => (fifths > 0 && SHARP_ORDER.slice(0, fifths).includes(step) ? 1 : fifths < 0 && FLAT_ORDER.slice(0, -fifths).includes(step) ? -1 : 0);

const C = {
  paper: '#FFFFFF', line: '#C9C9C5', ink: '#111111', rh: '#111111', lh: '#8A8A85',
  beat: 'rgba(17,17,17,0.22)', down: '#111111', playhead: '#D93025', muted: '#6E6E6A', sel: '#D93025',
};

export class StaffView {
  constructor(canvas, { mode = 'live' } = {}) {
    this.cv = canvas; this.ctx = canvas.getContext('2d');
    this.mode = mode;
    this.sp = 9;
    this.left = 54;
    this.notes = []; this.pedal = []; this.hands = null; this.table = spellingTable(null);
    this.beats = null; this.perBar = 4; this.pickup = 0;
    this.t0 = 0; this.pps = 110; this.playhead = null; this.cursor = null;
    this.duration = 10;
    this.onBeatsChange = null; this.onSeek = null; this.onView = null;
    this.drag = null; this.hoverBeat = -1;
    this.editNotes = false; this.sel = new Set(); this.fifths = 0; this.box = null;
    this.onEditStart = null; this.onNotesChange = null; this.onSelect = null;
    this.resize();
    new ResizeObserver(() => { this.resize(); this.draw(); }).observe(canvas);
    if (mode === 'edit') this.bindEdit();
  }
  get height() { return this.layout().H; }
  layout() {
    const sp = this.sp;
    const topT = 44 + 4 * sp;
    const topB = topT + 4 * sp + 6 * sp;
    const H = topB + 8 * sp + 34;
    return { sp, topT, topB, H };
  }
  resize() {
    const dpr = window.devicePixelRatio || 1;
    const w = this.cv.clientWidth || 600;
    const { H } = this.layout();
    this.cv.style.height = H + 'px';
    this.cv.width = Math.round(w * dpr); this.cv.height = Math.round(H * dpr);
    this.w = w; this.h = H; this.dpr = dpr;
  }
  set(data) { Object.assign(this, data); }
  x(t) { return this.left + (t - this.t0) * this.pps; }
  tAt(x) { return this.t0 + (x - this.left) / this.pps; }

  yOf(p, staff) {
    const { sp, topT, topB } = this.layout();
    const s = spell(p, this.table);
    const y = staff === 0 ? topT + (38 - s.dn) * sp / 2 : topB + (26 - s.dn) * sp / 2;
    return { y, s };
  }

  draw() {
    const g = this.ctx, { sp, topT, topB, H } = this.layout();
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.fillStyle = C.paper; g.fillRect(0, 0, this.w, H);
    const tEnd = this.tAt(this.w);

    // battiti e battute (durante "Batti il tempo" quelli vecchi restano sbiaditi)
    g.globalAlpha = this.tapBeats ? 0.25 : 1;
    if (this.beats && this.mode === 'edit') {
      for (let i = 0; i < this.beats.length; i++) {
        const b = this.beats[i];
        if (b < this.t0 - 1 || b > tEnd + 1) continue;
        const x = this.x(b);
        const isDown = i >= this.pickup && (i - this.pickup) % this.perBar === 0;
        const hot = i === this.hoverBeat || (this.drag && this.drag.i === i);
        g.strokeStyle = hot ? C.sel : isDown ? C.down : C.beat;
        g.lineWidth = hot ? 2 : isDown ? 1.6 : 1;
        g.setLineDash(isDown || hot ? [] : [3, 4]);
        g.beginPath(); g.moveTo(x, topT - 26); g.lineTo(x, topB + 4 * sp + 6); g.stroke();
        g.setLineDash([]);
        if (isDown) {
          const m = Math.floor((i - this.pickup) / this.perBar) + 1;
          g.fillStyle = C.down; g.font = '500 11px "IBM Plex Mono", ui-monospace, monospace'; g.textAlign = 'left';
          g.fillText(String(m), x + 3, topT - 30);
          if (i < this.beats.length - 1) {
            const bpm = Math.round(60 / (this.beats[i + 1] - b));
            g.fillStyle = C.muted; g.font = '10px "IBM Plex Mono", ui-monospace, monospace';
            g.fillText(`♩${bpm}`, x + 3, topT - 17);
          }
        }
        // maniglia
        g.fillStyle = hot ? C.sel : isDown ? C.down : 'rgba(17,17,17,0.45)';
        g.beginPath(); g.arc(x, topT - 26, hot ? 5 : 3.5, 0, Math.PI * 2); g.fill();
      }
    }

    g.globalAlpha = 1;
    if (this.tapBeats && this.mode === 'edit') {
      g.strokeStyle = C.playhead; g.fillStyle = C.playhead; g.lineWidth = 1.6;
      for (const t of this.tapBeats) {
        const x = this.x(t);
        if (x < this.left - 4 || x > this.w) continue;
        g.beginPath(); g.moveTo(x, topT - 26); g.lineTo(x, topB + 4 * sp + 6); g.stroke();
        g.beginPath(); g.arc(x, topT - 26, 4, 0, Math.PI * 2); g.fill();
      }
    }

    // righi
    g.strokeStyle = C.line; g.lineWidth = 1;
    for (const top of [topT, topB]) for (let k = 0; k < 5; k++) {
      const y = Math.round(top + k * sp) + 0.5;
      g.beginPath(); g.moveTo(8, y); g.lineTo(this.w - 4, y); g.stroke();
    }
    // graffa e linea iniziale
    g.strokeStyle = C.ink; g.lineWidth = 1.2;
    g.beginPath(); g.moveTo(8.5, topT); g.lineTo(8.5, topB + 4 * sp); g.stroke();

    // note
    const hands = this.hands;
    const now = this.mode === 'live' ? (this.liveNow ?? 0) : null;
    this.notes.forEach((n, i) => {
      if (n.off < this.t0 - 0.5 || n.on > tEnd) return;
      const staff = hands ? hands[i] : (n.p >= 60 ? 0 : 1);
      this.drawNote(n, staff, now, this.editNotes && this.sel.has(i));
    });
    // rettangolo di selezione
    if (this.box) {
      const { x0, y0, x1, y1 } = this.box;
      g.fillStyle = 'rgba(217,48,37,0.07)'; g.strokeStyle = 'rgba(217,48,37,0.6)'; g.lineWidth = 1; g.setLineDash([3, 3]);
      g.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
      g.strokeRect(Math.min(x0, x1) + 0.5, Math.min(y0, y1) + 0.5, Math.abs(x1 - x0), Math.abs(y1 - y0));
      g.setLineDash([]);
    }

    // pedale
    this.drawPedal(topB + 8 * sp + 14);

    // maschera chiavi a sinistra
    g.fillStyle = C.paper; g.fillRect(0, 0, this.left - 6, H);
    g.strokeStyle = C.line; g.lineWidth = 1;
    for (const top of [topT, topB]) for (let k = 0; k < 5; k++) {
      const y = Math.round(top + k * sp) + 0.5;
      g.beginPath(); g.moveTo(8, y); g.lineTo(this.left - 6, y); g.stroke();
    }
    g.strokeStyle = C.ink; g.lineWidth = 1.2;
    g.beginPath(); g.moveTo(8.5, topT); g.lineTo(8.5, topB + 4 * sp); g.stroke();
    g.fillStyle = C.ink; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    g.font = `${sp * 4.6}px "Apple Symbols", "Noto Music", "Bravura Text", serif`;
    g.fillText('𝄞', 13, topT + sp * 3.55);
    g.font = `${sp * 3.6}px "Apple Symbols", "Noto Music", "Bravura Text", serif`;
    g.fillText('𝄢', 14, topB + sp * 2.6);

    // testina di lettura
    if (this.playhead != null) {
      const x = this.x(this.playhead);
      if (x >= this.left - 2 && x <= this.w) {
        g.strokeStyle = C.playhead; g.lineWidth = 2;
        g.beginPath(); g.moveTo(x, topT - 34); g.lineTo(x, H - 6); g.stroke();
      }
    }
    if (this.cursor != null && this.playhead == null) {
      const x = this.x(this.cursor);
      if (x >= this.left - 2 && x <= this.w) {
        g.strokeStyle = 'rgba(217,48,37,0.45)'; g.lineWidth = 1; g.setLineDash([2, 3]);
        g.beginPath(); g.moveTo(x, topT - 34); g.lineTo(x, H - 6); g.stroke(); g.setLineDash([]);
      }
    }
    if (this.mode === 'live' && now != null && this.notes.length) {
      const x = this.x(now);
      g.strokeStyle = 'rgba(17,17,17,0.18)'; g.lineWidth = 1;
      g.beginPath(); g.moveTo(x, topT - 20); g.lineTo(x, H - 10); g.stroke();
    }
    if (this.emptyText && !this.notes.length) {
      g.fillStyle = C.muted; g.font = '14px "IBM Plex Sans", system-ui, sans-serif'; g.textAlign = 'center';
      g.fillText(this.emptyText, (this.w + this.left) / 2, topT + 4 * sp + 3 * sp + 5);
    }
  }

  drawNote(n, staff, now, picked = false) {
    const g = this.ctx, { sp, topT, topB } = this.layout();
    const { y, s } = this.yOf(n.p, staff);
    const x = this.x(n.on);
    const xe = this.x(n.off);
    const col = picked ? C.sel : staff === 0 ? C.rh : C.lh;
    const a = picked ? 1 : 0.4 + 0.6 * Math.min(1, n.v / 110);
    // durata
    g.globalAlpha = picked ? 0.6 : n.held ? 0.45 : 0.22;
    g.fillStyle = col;
    g.fillRect(x, y - 1.6, Math.max(2, xe - x), 3.2);
    g.globalAlpha = 1;
    // tagli addizionali
    g.strokeStyle = C.ink; g.lineWidth = 1;
    const ledger = d => { const yy = Math.round(staff === 0 ? topT + (38 - d) * sp / 2 : topB + (26 - d) * sp / 2) + 0.5; g.beginPath(); g.moveTo(x - sp * 0.95, yy); g.lineTo(x + sp * 0.95, yy); g.stroke(); };
    if (staff === 0) { for (let d = 28; d >= s.dn; d -= 2) ledger(d); for (let d = 40; d <= s.dn; d += 2) ledger(d); }
    else { for (let d = 16; d >= s.dn; d -= 2) ledger(d); for (let d = 28; d <= s.dn; d += 2) ledger(d); }
    // testa
    g.globalAlpha = a;
    g.fillStyle = col;
    g.beginPath(); g.ellipse(x, y, sp * 0.62, sp * 0.44, -0.35, 0, Math.PI * 2); g.fill();
    g.globalAlpha = 1;
    if (s.alter) {
      g.fillStyle = col; g.font = `${sp * 1.7}px "Apple Symbols", "Noto Music", serif`; g.textAlign = 'right'; g.textBaseline = 'middle';
      g.fillText(s.alter > 0 ? (s.alter > 1 ? '𝄪' : '♯') : (s.alter < -1 ? '𝄫' : '♭'), x - sp * 0.75, y + (s.alter < 0 ? -sp * 0.25 : 0));
      g.textBaseline = 'alphabetic';
    }
  }

  drawPedal(y) {
    const g = this.ctx;
    const tEnd = this.tAt(this.w);
    let downAt = null;
    const segs = [];
    for (const e of this.pedal || []) {
      if (e.down && downAt == null) downAt = e.t;
      else if (!e.down && downAt != null) { segs.push([downAt, e.t]); downAt = null; }
    }
    if (downAt != null) segs.push([downAt, this.mode === 'live' ? (this.liveNow ?? downAt + 1) : this.duration]);
    g.strokeStyle = C.muted; g.fillStyle = C.muted; g.lineWidth = 1.2;
    for (const [a, b] of segs) {
      if (b < this.t0 || a > tEnd) continue;
      const xa = this.x(a), xb = this.x(b);
      g.font = 'italic 600 12px Georgia, serif'; g.textAlign = 'left';
      g.fillText('Ped.', xa, y);
      g.beginPath(); g.moveTo(xa + 28, y - 4); g.lineTo(xb, y - 4); g.lineTo(xb, y - 11); g.stroke();
    }
  }

  // ---------- modifica delle note ----------
  staffOf(i) { return this.hands ? this.hands[i] : (this.notes[i].p >= 60 ? 0 : 1); }
  /** Numero diatonico (do4 = 28) del rigo o dello spazio sotto il puntatore */
  dnAt(y) {
    const { sp, topT, topB } = this.layout();
    const mid = (topT + 4 * sp + topB) / 2;
    return Math.round(y < mid ? 38 - (y - topT) * 2 / sp : 26 - (y - topB) * 2 / sp);
  }
  /** Altezza di un rigo o spazio, con l'alterazione dell'armatura */
  pitchOfDn(dn) {
    const oct = Math.floor(dn / 7), st = ((dn % 7) + 7) % 7;
    return Math.max(21, Math.min(108, 12 * (oct + 1) + SEMI[st] + keyAlterOf(st, this.fifths)));
  }
  noteAt(x, y) {
    const { sp } = this.layout();
    let best = null, bd = Infinity;
    this.notes.forEach((n, i) => {
      const ny = this.yOf(n.p, this.staffOf(i)).y, dy = Math.abs(y - ny);
      if (dy > sp * 0.7) return;
      const xa = this.x(n.on), xb = this.x(n.off);
      const onHead = Math.abs(x - xa) <= sp * 0.8, onBar = x >= xa && x <= xb + 3;
      if (!onHead && !onBar) return;
      const edge = xb - xa > 16 && Math.abs(x - xb) <= 6;
      const d = (onHead ? Math.abs(x - xa) : 6 + Math.min(Math.abs(x - xb), x - xa)) + dy;
      if (d < bd) { bd = d; best = { i, edge }; }
    });
    return best;
  }
  /** Fine di una modifica: le note tornano in ordine di tempo, la selezione le segue */
  commitNotes() {
    const picked = new Set([...this.sel].map(k => this.notes[k]));
    this.notes.sort((a, b) => a.on - b.on || a.p - b.p);
    this.sel = new Set(this.notes.map((n, k) => (picked.has(n) ? k : -1)).filter(k => k >= 0));
    this.onNotesChange?.(this.notes);
    this.onSelect?.();
    this.draw();
  }
  editSelected(fn) {
    if (!this.sel.size) return false;
    this.onEditStart?.();
    for (const k of this.sel) fn(this.notes[k]);
    this.commitNotes();
    return true;
  }
  transposeSelected(dp) { return this.editSelected(n => { n.p = Math.max(21, Math.min(108, n.p + dp)); }); }
  nudgeSelected(dt) {
    const minOn = Math.min(...[...this.sel].map(k => this.notes[k].on));
    const d = Math.max(-minOn, dt);
    return this.editSelected(n => { n.on += d; n.off += d; });
  }
  deleteSelected() {
    if (!this.sel.size || this.notes.length - this.sel.size < 2) return false;
    this.onEditStart?.();
    const gone = new Set(this.sel);
    const keep = this.notes.filter((_, k) => !gone.has(k));
    this.notes.length = 0; this.notes.push(...keep);
    this.sel.clear();
    this.commitNotes();
    return true;
  }
  selectAll() { this.sel = new Set(this.notes.map((_, k) => k)); this.onSelect?.(); this.draw(); }
  clearSelection() { if (!this.sel.size) return false; this.sel.clear(); this.onSelect?.(); this.draw(); return true; }
  beatLenAt(t) {
    const b = this.beats || [];
    for (let k = 0; k + 1 < b.length; k++) if (b[k + 1] > t) return b[k + 1] - b[k];
    return b.length > 1 ? b[b.length - 1] - b[b.length - 2] : 0.6;
  }

  // ---------- interazione (modalità edit) ----------
  bindEdit() {
    const cv = this.cv;
    const pos = e => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const hit = x => {
      if (!this.beats) return -1;
      let best = -1, bd = 9;
      this.beats.forEach((b, i) => { const d = Math.abs(this.x(b) - x); if (d < bd) { bd = d; best = i; } });
      return best;
    };
    cv.addEventListener('pointerdown', e => {
      const p = pos(e);
      cv.setPointerCapture(e.pointerId);
      if (this.editNotes) {
        const h = this.noteAt(p.x, p.y);
        if (h && (e.shiftKey || e.metaKey)) {             // ⇧ / ⌘: aggiunge o toglie dalla selezione
          if (this.sel.has(h.i)) this.sel.delete(h.i); else this.sel.add(h.i);
          this.onSelect?.(); this.draw(); this.drag = null; return;
        }
        if (h) {
          if (!this.sel.has(h.i)) { this.sel = new Set([h.i]); this.onSelect?.(); }
          const orig = [...this.sel].map(k => ({ k, on: this.notes[k].on, off: this.notes[k].off, p: this.notes[k].p }));
          const n0 = this.notes[h.i];
          this.drag = { kind: h.edge ? 'resize' : 'move', x0: p.x, y0: p.y, orig, p0: n0.p, dnP0: spell(n0.p, this.table).dn, dn0: this.dnAt(p.y), minOn: Math.min(...orig.map(o => o.on)), moved: false };
        } else this.drag = { kind: 'box', x0: p.x, y0: p.y, base: e.shiftKey ? new Set(this.sel) : new Set(), moved: false };
        this.draw();
        return;
      }
      const i = hit(p.x);
      if (i >= 0 && p.x > this.left - 4) this.drag = { kind: 'beat', i, moved: false };
      else this.drag = { kind: 'pan', x0: p.x, t00: this.t0, moved: false };
    });
    cv.addEventListener('pointermove', e => {
      const p = pos(e);
      if (!this.drag) {
        if (this.editNotes) {
          const h = this.noteAt(p.x, p.y);
          cv.style.cursor = h ? (h.edge ? 'ew-resize' : 'move') : 'crosshair';
          if (this.hoverBeat !== -1) { this.hoverBeat = -1; this.draw(); }
          return;
        }
        const i = hit(p.x);
        if (i !== this.hoverBeat) { this.hoverBeat = i; cv.style.cursor = i >= 0 ? 'ew-resize' : 'grab'; this.draw(); }
        return;
      }
      const d = this.drag;
      if (d.kind === 'move' || d.kind === 'resize') {
        if (!d.moved && Math.abs(p.x - d.x0) < 3 && Math.abs(p.y - d.y0) < 3) return;
        if (!d.moved) { d.moved = true; this.onEditStart?.(); }
        const dt = (p.x - d.x0) / this.pps;
        if (d.kind === 'resize') {
          for (const o of d.orig) this.notes[o.k].off = Math.max(o.on + 0.03, o.off + dt);
        } else {
          const steps = this.dnAt(p.y) - d.dn0;              // si muove per righi e spazi, nella tonalità
          const dp = steps ? this.pitchOfDn(d.dnP0 + steps) - d.p0 : 0;
          const shift = Math.max(-d.minOn, dt);
          for (const o of d.orig) { const n = this.notes[o.k]; n.on = o.on + shift; n.off = o.off + shift; n.p = Math.max(21, Math.min(108, o.p + dp)); }
        }
        this.draw();
        return;
      }
      if (d.kind === 'box') {
        if (!d.moved && Math.abs(p.x - d.x0) < 4 && Math.abs(p.y - d.y0) < 4) return;
        d.moved = true;
        this.box = { x0: d.x0, y0: d.y0, x1: p.x, y1: p.y };
        const [xa, xb] = [Math.min(d.x0, p.x), Math.max(d.x0, p.x)], [ya, yb] = [Math.min(d.y0, p.y), Math.max(d.y0, p.y)];
        this.sel = new Set(d.base);
        this.notes.forEach((n, k) => {
          const x = this.x(n.on), y = this.yOf(n.p, this.staffOf(k)).y;
          if (x >= xa && x <= xb && y >= ya && y <= yb) this.sel.add(k);
        });
        this.onSelect?.();
        this.draw();
        return;
      }
      if (this.drag.kind === 'beat') {
        const i = this.drag.i, b = this.beats;
        const lo = i > 0 ? b[i - 1] + 0.06 : -Infinity, hi = i < b.length - 1 ? b[i + 1] - 0.06 : Infinity;
        b[i] = Math.max(lo, Math.min(hi, this.tAt(p.x)));
        this.drag.moved = true;
      } else {
        const dx = p.x - this.drag.x0;
        if (Math.abs(dx) > 3) this.drag.moved = true;
        this.t0 = this.clampT0(this.drag.t00 - dx / this.pps);
        this.onView?.();
      }
      this.draw();
    });
    const up = e => {
      const d = this.drag; this.drag = null;
      if (!d) return;
      if ((d.kind === 'move' || d.kind === 'resize') && d.moved) { this.commitNotes(); return; }
      if (d.kind === 'box') {
        this.box = null;
        if (!d.moved) {                                    // clic sul vuoto: niente selezione, punto di partenza
          this.sel.clear(); this.onSelect?.();
          this.cursor = Math.max(0, this.tAt(pos(e).x)); this.onSeek?.(this.cursor);
        }
        this.draw();
        return;
      }
      if (d.kind === 'beat' && d.moved) this.onBeatsChange?.(this.beats.slice());
      if (d.kind === 'pan' && !d.moved) { this.cursor = Math.max(0, this.tAt(pos(e).x)); this.onSeek?.(this.cursor); this.draw(); }
      this.draw();
    };
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    cv.addEventListener('dblclick', e => {
      const p = pos(e);
      if (this.editNotes) {                                // doppio clic sul vuoto: una nota nuova
        if (this.noteAt(p.x, p.y) || p.x < this.left) return;
        this.onEditStart?.();
        const t = Math.max(0, this.tAt(p.x));
        const v = this.notes.length ? Math.round(this.notes.reduce((a, n) => a + n.v, 0) / this.notes.length) : 72;
        this.notes.push({ p: this.pitchOfDn(this.dnAt(p.y)), v, on: Math.round(t * 1000) / 1000, off: Math.round((t + this.beatLenAt(t) * 0.5) * 1000) / 1000 });
        this.sel = new Set([this.notes.length - 1]);
        this.commitNotes();
        return;
      }
      const i = hit(p.x);
      if (!this.beats) return;
      if (i >= 0 && this.beats.length > 2) this.beats.splice(i, 1);
      else {
        const t = this.tAt(p.x);
        const j = this.beats.findIndex(b => b > t);
        this.beats.splice(j < 0 ? this.beats.length : j, 0, t);
      }
      this.onBeatsChange?.(this.beats.slice());
      this.draw();
    });
    cv.addEventListener('wheel', e => {
      // la rotella verticale scorre la pagina; orizzontale (o Maiusc) sposta il pentagramma; ⌘/ctrl zooma
      const horizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey;
      if (!(e.ctrlKey || e.metaKey) && !horizontal) return;
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const p = pos(e); const t = this.tAt(p.x);
        this.pps = Math.max(25, Math.min(600, this.pps * Math.exp(-e.deltaY * 0.01)));
        this.t0 = this.clampT0(t - (p.x - this.left) / this.pps);
      } else {
        const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY; // Maiusc+rotella
        this.t0 = this.clampT0(this.t0 + d / this.pps);
      }
      this.onView?.();
      this.draw();
    }, { passive: false });
  }
  clampT0(t) {
    const visible = (this.w - this.left) / this.pps;
    return Math.max(-0.5, Math.min(Math.max(-0.5, this.duration - visible * 0.6), t));
  }
}
