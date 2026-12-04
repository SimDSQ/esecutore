import { createPlatform } from './platform.js';
import { StaffView } from './staff-view.js';
import { METERS, trackBeats, beatsFromTaps, doubleBeats, halveBeats, averageBpm, extendBeats, tempoMap } from './tempo.js';
import { splitHands } from './quantize.js';
import { spellingTable, topLine, melodyDistance } from './analysis.js';
import { analyseIdea, defaultName, splitIdea, exportMusicXML, exportMidi, regridIdea, upgradeIdea } from './engine.js';
import { demoIdea } from './demo.js';
import { isTyping } from './midi.js';

const $ = id => document.getElementById(id);
const NOTE_IT = ['do', 'do♯', 're', 'mi♭', 'mi', 'fa', 'fa♯', 'sol', 'la♭', 'la', 'si♭', 'si'];
const ICON = {
  play: '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>',
  stop: '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>',
  star: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.8 6.2 20.9l1.1-6.5L2.6 9.8l6.5-.9z"/></svg>',
  starOn: '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="m12 3 2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.8 6.2 20.9l1.1-6.5L2.6 9.8l6.5-.9z"/></svg>',
  trash: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="M6 7l1 13h10l1-13"/><path d="M9 7V4h6v3"/></svg>',
};

// ---------- impostazioni ----------
const prefs = Object.assign(
  { silence: 4, defMeter: 'auto', qwerty: false, monitor: false, rate: '1', legato: true, ornaments: true, faithful: false, login: false, pauseInApps: true, askSave: true, showGrid: false },
  loadPrefs(),
);
function loadPrefs() { try { return JSON.parse(localStorage.getItem('esecutore.prefs') || '{}'); } catch { return {}; } }
function savePrefs() {
  try { localStorage.setItem('esecutore.prefs', JSON.stringify(prefs)); } catch { /* niente */ }
  P?.setPrefs(prefs);
}

// ---------- stato ----------
let P = null;                 // piattaforma (Mac o browser)
let ideas = [];
let selected = null;
const filter = { text: '', fav: false, tags: new Set(), sort: 'date' };
let mode = 'capture';         // capture | tap | melody
let tap = null;
let melody = { query: [], lastT: 0, results: null };
const lineCache = new Map();
let history = { undo: [], redo: [] };
let lastTake = null;
let seekFrom = 0;
let selecting = false;          // modalità "Seleziona" dell'archivio
const picked = new Set();
const addedLocally = new Map(); // idee appena create qui (non ancora sul disco)
const deletedIds = new Set();   // idee eliminate in questa sessione: non vanno mai ripescate

// ---------- viste pentagramma ----------
const live = new StaffView($('liveCanvas'), { mode: 'live' });
live.sp = 8; live.resize();
live.emptyText = 'Suona qualcosa…';
const edit = new StaffView($('editCanvas'), { mode: 'edit' });
edit.onBeatsChange = beats => {
  if (!selected) return;
  remember();
  selected.beats = beats;
  selected.settings.tempoSource = 'manuale';
  commit();
};
edit.onSeek = t => { seekFrom = t; updateSplitBtn(); };
edit.onView = () => { $('zoom').value = edit.pps; };
// modifica delle note suonate (modalità "Note" della griglia)
edit.onEditStart = () => remember();
edit.onNotesChange = notes => {
  const i = selected; if (!i) return;
  i.notes = notes;
  i.duration = Math.round((Math.max(...notes.map(n => n.off)) + 0.3) * 10000) / 10000;
  if (i.beats.length && i.beats[i.beats.length - 1] < i.duration) i.beats = extendBeats(i.beats, i.duration);
  i.settings.edited = true;
  analyseIdea(i, { keepBeats: true });
  commit();
};
edit.onSelect = () => updateNoteInfo();
const HINT_BEATS = 'Trascina i battiti · doppio clic aggiunge o toglie · clic = punto di partenza (e punto per dividere) · ⌘ + rotella = zoom · Maiusc + rotella = scorri';
const HINT_NOTES = 'Clic sceglie una nota (⇧ per aggiungerne) · trascinala per spostarla, trascina la fine per allungarla · trascina sul vuoto per sceglierne tante · doppio clic aggiunge · ⌫ toglie · ↑↓ semitono, ⌥↑↓ ottava · ←→ sposta di poco · ⌘Z annulla';
function setEditTarget(notesMode) {
  edit.editNotes = notesMode;
  if (!notesMode) edit.sel.clear();
  for (const [id, on] of [['editBeats', !notesMode], ['editNotes', notesMode]]) { $(id).classList.toggle('on', on); $(id).setAttribute('aria-pressed', String(on)); }
  $('gridHint').textContent = notesMode ? HINT_NOTES : HINT_BEATS;
  updateNoteInfo();
  edit.draw();
}
function updateNoteInfo() {
  const el = $('noteInfo');
  if (!edit.editNotes || !selected) { el.textContent = ''; return; }
  const ps = [...edit.sel].map(k => selected.notes[k]).filter(Boolean).sort((a, b) => a.on - b.on);
  const name = x => NOTE_IT[x.p % 12] + (Math.floor(x.p / 12) - 1);
  el.textContent = !ps.length ? 'Nessuna nota scelta'
    : ps.length === 1 ? `${name(ps[0])} · velocità ${ps[0].v} · ${(ps[0].off - ps[0].on).toFixed(2)} s`
    : `${ps.length} note: ${ps.slice(0, 5).map(name).join(' · ')}${ps.length > 5 ? ' …' : ''}`;
}
$('editBeats').addEventListener('click', () => setEditTarget(false));
$('editNotes').addEventListener('click', () => setEditTarget(true));

// ---------- eventi dalla piattaforma ----------
const ev = {
  devices(list, reason) {
    const el = $('midiStatus');
    if (!list) { el.textContent = reason || 'MIDI non disponibile'; el.className = 'device warn'; return; }
    const real = list.filter(d => !d.daw && !/thru/i.test(d.name) && d.state !== 'disconnected' && d.enabled !== false);
    if (real.length) { el.textContent = real.map(d => d.name.replace(/ MIDI$/i, '')).join(', '); el.className = 'device'; }
    else { el.textContent = 'Nessuna tastiera MIDI'; el.className = 'device warn'; }
    $('deviceList').innerHTML = list.length
      ? list.map(d => `<li>${esc(d.name)} <small>${d.daw ? '· controlli (Play, Stop, Rec…)' : '· note e pedale'}${d.enabled === false ? ' · ignorato' : ''}${d.state === 'disconnected' ? ' · scollegato' : ''}</small></li>`).join('')
      : '<li><small>Nessun dispositivo. Collega la KeyLab via USB.</small></li>';
  },
  rec(state, app) {
    setRec(state, app);
    if (state === 'on') { showLive(); startLiveLoop(); } else hideLiveSoon();
  },
  ideaAdded(idea) {
    if (deletedIds.has(idea.id) || ideas.some(i => i.id === idea.id)) return;
    lastTake = idea;
    ideas.unshift(idea);
    renderList(idea.id);
    if (mode === 'capture' && !P.playing) select(idea.id);
    showLastTake();
    toast(`Idea salvata · ${idea.analysis.key.name} · ${idea.settings.meter}`);
  },
  ideaRemoved(id) { removeLocal([id]); },
  note(p, v, perf) { if (mode === 'melody') melodyNote(p, perf); },
  transport(name) {
    if (name === 'play') togglePlay();
    else if (name === 'stop') { P.stop(); if (mode === 'tap') cancelTap(); }
    else if (name === 'record') saveNow();
    else if (name === 'loop') startTap();
    else if (name === 'rewind' || name === 'forward') stepSelection(name === 'rewind' ? -1 : 1);
  },
  tap(t) { registerTap(t); },
  select(id) { select(id); },
  prefs(p) { Object.assign(prefs, p); syncPrefsUI(); },
};

// ---------- registrazione ----------
function setRec(state, app) {
  const el = $('recState');
  const cls = state === 'on' ? 'on' : state === 'idle' ? 'idle' : 'paused';
  el.className = 'status ' + cls;
  const text = {
    on: 'Registrazione', idle: 'In ascolto', off: 'Cattura sospesa',
    app: `In pausa: ${app || 'programma musicale'} in primo piano`,
    paused: mode === 'tap' ? 'Batti il tempo' : 'Ricerca melodica',
  }[state] || 'In ascolto';
  el.querySelector('span').textContent = text;
}
function saveNow() {
  if (!P.saveNow()) toast('Nessuna idea in corso: suona qualcosa.');
}

// ---------- archivio ----------
function visibleIdeas() {
  const t = filter.text.trim().toLowerCase();
  let list = ideas.filter(i => {
    if (filter.fav && !i.favorite) return false;
    for (const tag of filter.tags) if (!i.tags.includes(tag)) return false;
    if (t) {
      const hay = [i.name, i.tags.join(' '), i.analysis?.key?.name, i.settings?.meter, i.text].join(' ').toLowerCase();
      if (!hay.includes(t)) return false;
    }
    return true;
  });
  if (mode === 'melody' && melody.results) {
    list = list.filter(i => melody.results.has(i.id)).sort((a, b) => melody.results.get(a.id) - melody.results.get(b.id));
  } else if (filter.sort === 'name') list.sort((a, b) => a.name.localeCompare(b.name, 'it'));
  else if (filter.sort === 'key') list.sort((a, b) => (a.analysis.key.fifths - b.analysis.key.fifths) || a.analysis.key.mode.localeCompare(b.analysis.key.mode));
  else list.sort((a, b) => b.createdAt - a.createdAt);
  return list;
}

function renderList(freshId) {
  const list = visibleIdeas();
  const ul = $('ideaList');
  if (!list.length) {
    ul.innerHTML = `<li class="empty">${ideas.length ? 'Nessuna idea corrisponde.' : 'Ancora nessuna idea.<br>Suona: la prima si salverà da sola.'}</li>`;
  } else {
    ul.innerHTML = list.map(i => {
      const m = mode === 'melody' && melody.results?.has(i.id) ? `<span class="match">somiglianza ${Math.round(100 * Math.max(0, 1 - melody.results.get(i.id)))}%</span>` : '';
      const pick = selecting ? `<input type="checkbox" class="pick" tabindex="-1" ${picked.has(i.id) ? 'checked' : ''}>` : '';
      const cls = [selected?.id === i.id && !selecting ? 'sel' : '', selecting && picked.has(i.id) ? 'picked' : '', freshId === i.id ? 'fresh' : ''].join(' ');
      return `<li data-id="${esc(i.id)}" class="${cls}">
        <span class="nm">${pick}${esc(i.name)}</span>
        <span class="acts"><button class="st ${i.favorite ? 'on' : ''}" data-star="${esc(i.id)}" title="Preferita" aria-label="Preferita" aria-pressed="${!!i.favorite}">${i.favorite ? ICON.starOn : ICON.star}</button><button class="del" data-trash="${esc(i.id)}" title="${trashLabel()}" aria-label="${trashLabel()}">${ICON.trash}</button></span>
        <span class="sub">${m}<span>${relDate(i.createdAt)}</span><span>${fmtDur(i.duration)}</span><span>${esc(i.analysis.key.name)}</span><span>${esc(i.settings.meter)}</span>${i.tags.map(t => `<span>#${esc(t)}</span>`).join('')}<span class="inc">${esc(incipit(i))}</span></span>
      </li>`;
    }).join('');
  }
  $('libCount').textContent = `${ideas.length} ${ideas.length === 1 ? 'idea' : 'idee'}`;
  const all = [...new Set(ideas.flatMap(i => i.tags))].sort((a, b) => a.localeCompare(b, 'it'));
  $('tagFilter').innerHTML = all.map(t => `<span class="chip ${filter.tags.has(t) ? 'on' : ''}" data-tag="${esc(t)}">#${esc(t)}</span>`).join('');
  $('tagSuggestions').innerHTML = all.map(t => `<option value="${esc(t)}">`).join('');
}

$('ideaList').addEventListener('click', async e => {
  const trash = e.target.closest('[data-trash]');
  if (trash) { deleteIdeas([trash.dataset.trash]); return; }
  const star = e.target.closest('[data-star]');
  if (star) {
    const idea = ideas.find(i => i.id === star.dataset.star);
    idea.favorite = !idea.favorite;
    await P.saveIdea(idea);
    renderList();
    if (selected?.id === idea.id) renderIdeaHead();
    return;
  }
  const li = e.target.closest('li[data-id]');
  if (!li) return;
  if (selecting) { togglePick(li.dataset.id); return; }
  select(li.dataset.id);
  closePopovers();
});

// ---------- eliminare (una, alcune o tutte) ----------
const trashLabel = () => (P && P.kind === 'native' ? 'Sposta nel Cestino' : 'Elimina');
function incipit(i) {
  if (!lineCache.has(i.id)) lineCache.set(i.id, topLine(i.notes, i.hands));
  const line = lineCache.get(i.id);
  return line.slice(0, 5).map(p => NOTE_IT[p % 12]).join(' ') + (line.length > 5 ? '…' : '');
}
async function deleteIdeas(ids) {
  const list = ids.map(id => ideas.find(i => i.id === id)).filter(Boolean);
  if (!list.length) return false;
  const native = P.kind === 'native';
  const what = list.length === 1 ? `"${list[0].name}"` : `${list.length} idee`;
  const msg = native ? `Spostare ${what} nel Cestino? Si possono recuperare dal Cestino del Mac.` : `Eliminare ${what}? Non si può annullare.`;
  if (!confirm(msg)) return false;
  if (P.playing) P.stop();
  for (const i of list) deletedIds.add(i.id); // prima di tutto: nessuna rilettura deve farle ricomparire
  for (const i of list) { await P.deleteIdea(i.id); lineCache.delete(i.id); }
  removeLocal(list.map(i => i.id));
  const n = list.length;
  toast(n === 1 ? (native ? 'Spostata nel Cestino' : 'Eliminata') : `${n} idee ${native ? 'spostate nel Cestino' : 'eliminate'}`);
  return true;
}
function removeLocal(ids) {
  for (const id of ids) deletedIds.add(id);
  const gone = new Set(ids);
  if (!ideas.some(i => gone.has(i.id))) return;
  ideas = ideas.filter(i => !gone.has(i.id));
  for (const id of ids) { picked.delete(id); lineCache.delete(id); }
  if (lastTake && gone.has(lastTake.id)) { lastTake = ideas[0] || null; showLastTake(); }
  if (selected && gone.has(selected.id)) {
    selected = null;
    const next = visibleIdeas()[0] || ideas[0];
    if (next) select(next.id);
    else { $('ideaPanel').hidden = true; $('welcome').hidden = false; $('ideaFacts').textContent = ''; }
  }
  updatePickBar();
  renderList();
}
function setSelecting(on) {
  selecting = on;
  picked.clear();
  $('pickBar').hidden = !on;
  $('selectBtn').classList.toggle('on', on);
  updatePickBar();
  renderList();
}
function togglePick(id) {
  picked.has(id) ? picked.delete(id) : picked.add(id);
  updatePickBar();
  renderList();
}
function updatePickBar() {
  $('pickCount').textContent = `${picked.size} ${picked.size === 1 ? 'selezionata' : 'selezionate'}`;
  $('pickDelete').disabled = !picked.size;
}
$('selectBtn').addEventListener('click', () => setSelecting(!selecting));
$('pickDone').addEventListener('click', () => setSelecting(false));
$('pickAll').addEventListener('click', () => {
  const vis = visibleIdeas();
  const all = vis.length && vis.every(i => picked.has(i.id));
  vis.forEach(i => (all ? picked.delete(i.id) : picked.add(i.id)));
  updatePickBar();
  renderList();
});
$('pickDelete').addEventListener('click', async () => { if (await deleteIdeas([...picked])) setSelecting(false); });

/** Nel Mac: se nel frattempo hai tolto o aggiunto file nella cartella delle idee, il quaderno si aggiorna */
let syncing = false, syncAgain = false;
async function syncWithDisk() {
  if (!P || P.kind !== 'native') return;
  if (syncing) { syncAgain = true; return; }   // una rilettura alla volta
  syncing = true;
  try {
    const disk = (await P.loadIdeas()).filter(i => i && i.id && Array.isArray(i.notes) && i.notes.length && i.analysis && !deletedIds.has(i.id));
    const onDisk = new Set(disk.map(i => i.id));
    const now = Date.now();
    const missing = ideas.filter(i => !onDisk.has(i.id) && now - (addedLocally.get(i.id) || 0) > 8000).map(i => i.id);
    const known = new Set(ideas.map(i => i.id));     // calcolato dopo l'attesa: niente doppioni
    const added = disk.filter(i => !known.has(i.id) && !deletedIds.has(i.id));
    if (added.length) { ideas.push(...added); ideas.sort((a, b) => b.createdAt - a.createdAt); }
    if (missing.length) removeLocal(missing);
    else if (added.length) renderList();
  } finally {
    syncing = false;
    if (syncAgain) { syncAgain = false; setTimeout(() => syncWithDisk().catch(() => {}), 300); }
  }
}
window.addEventListener('focus', () => { syncWithDisk().catch(() => {}); });
$('tagFilter').addEventListener('click', e => {
  const c = e.target.closest('[data-tag]'); if (!c) return;
  const t = c.dataset.tag;
  filter.tags.has(t) ? filter.tags.delete(t) : filter.tags.add(t);
  renderList();
});
$('search').addEventListener('input', e => { filter.text = e.target.value; renderList(); });
function setFav(on) {
  filter.fav = on;
  $('favFilter').classList.toggle('on', on); $('favFilter').setAttribute('aria-pressed', on);
  $('allFilter').classList.toggle('on', !on); $('allFilter').setAttribute('aria-pressed', !on);
  renderList();
}
$('allFilter').addEventListener('click', () => setFav(false));
$('favFilter').addEventListener('click', () => setFav(true));
$('sortSel').addEventListener('change', e => { filter.sort = e.target.value; renderList(); });

// ---------- finestre a comparsa: archivio ("Idee") e altre azioni ("…") ----------
const POPOVERS = [['library', 'libBtn'], ['moreMenu', 'moreBtn']];
function closePopovers() {
  for (const [id, btn] of POPOVERS) { $(id).hidden = true; $(btn).setAttribute('aria-expanded', 'false'); }
}
function togglePopover(id, btn) {
  const open = $(id).hidden;
  closePopovers();
  if (open) { $(id).hidden = false; $(btn).setAttribute('aria-expanded', 'true'); if (id === 'library') $('search').focus(); }
}
$('libBtn').addEventListener('click', () => togglePopover('library', 'libBtn'));
$('moreBtn').addEventListener('click', () => togglePopover('moreMenu', 'moreBtn'));
$('moreMenu').addEventListener('click', e => { if (e.target.closest('button')) setTimeout(closePopovers, 0); });
document.addEventListener('pointerdown', e => {
  if (e.target.closest('.popover, #libBtn, #moreBtn')) return;
  closePopovers();
});
$('demoBtn').addEventListener('click', async () => {
  const d = demoIdea();
  const idea = analyseIdea({
    id: 'esempio-' + Date.now(), createdAt: Date.now(), name: '', tags: ['esempio'], favorite: false,
    text: 'Esempio suonato con rubato: accelera a metà e rallenta alla fine. Prova "Batti il tempo" o trascina i battiti.',
    notes: d.notes, pedal: d.pedal, duration: d.duration, settings: { meter: null, pickup: 0, tempoSource: 'automatico' },
  });
  idea.name = 'Esempio · ' + defaultName(idea).replace(/ · .*$/, '');
  addedLocally.set(idea.id, Date.now());
  await P.saveIdea(idea);
  ideas.unshift(idea);
  renderList(idea.id);
  select(idea.id);
});

function stepSelection(dir) {
  const list = visibleIdeas(); if (!list.length) return;
  const i = Math.max(0, list.findIndex(x => x.id === selected?.id));
  select(list[Math.max(0, Math.min(list.length - 1, i + dir))].id);
}

// ---------- idea selezionata ----------
function select(id) {
  const idea = ideas.find(i => i.id === id);
  if (!idea) return;
  if (P.playing && mode !== 'tap') P.stop();
  // idea registrata con un cervello più vecchio: metro e anacrusi riletti (se non li avevi scelti tu)
  if (upgradeIdea(idea)) P.saveIdea(idea);
  selected = idea;
  seekFrom = 0;
  history = { undo: [], redo: [] };
  $('ideaPanel').hidden = false;
  $('welcome').hidden = true;
  document.querySelectorAll('#ideaList li').forEach(li => li.classList.toggle('sel', li.dataset.id === id));
  renderIdeaHead();
  $('ideaNotes').value = idea.text || '';
  $('meterSel').value = idea.settings.meter;
  edit.cursor = null;
  edit.sel.clear();
  updateNoteInfo();
  edit.resize();
  fitView();
  renderEdit();
  renderScore();
  updateHistoryBtns();
  updateSplitBtn();
}

function renderIdeaHead() {
  const i = selected;
  $('ideaName').value = i.name;
  $('favBtn').textContent = i.favorite ? 'Togli dalle preferite' : 'Aggiungi alle preferite';
  $('pickVal').textContent = i.settings.pickup || 0;
  $('meterSel').value = i.settings.meter;
  const d = new Date(i.createdAt);
  const date = d.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const time = d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  $('ideaMeta').textContent = `${date}, ${time} · ${i.notes.length} note · battiti ${i.settings.tempoSource || 'automatico'}${i.settings.edited ? ' · note modificate' : ''}`;
  $('ideaFacts').textContent = `${i.analysis.key.name} · ${i.settings.meter} · ♩≈${i.analysis.bpm} · ${fmtDur(i.duration)}`;
  $('tagChips').innerHTML = i.tags.map(t => `<span class="chip">#${esc(t)}<span class="x" data-del="${esc(t)}">×</span></span>`).join('');
}

function renderEdit() {
  const i = selected; if (!i) return;
  const m = METERS[i.settings.meter] || METERS['4/4'];
  edit.set({
    notes: i.notes, pedal: i.pedal, hands: i.hands, table: spellingTable(i.analysis.key),
    beats: i.beats.slice(), perBar: m.perBar, pickup: i.settings.pickup || 0, duration: i.duration,
    fifths: i.analysis.key.fifths || 0,
  });
  edit.draw();
}

function fitView() {
  const i = selected; if (!i) return;
  const w = edit.w - edit.left - 20;
  edit.pps = Math.max(40, Math.min(160, w / Math.max(1, i.duration)));
  edit.t0 = -0.2;
  $('zoom').value = edit.pps;
}

// ---------- spartito: Verovio (carattere Bravura, lo stesso di Dorico); OpenSheetMusicDisplay solo se Verovio non parte ----------
let scoreTimer = null, vrv = null, vrvFailed = false, osmd = null;
const sheet = { entries: [], idQ: new Map(), lit: new Set(), k: 0, litAt: -1, map: null, L: 48, idea: null, width: 0, scrolledAt: 0 };
function loadVerovio() {
  if (!loadVerovio.p) loadVerovio.p = (async () => {
    const [{ default: createVerovioModule }, { VerovioToolkit }] = await Promise.all([
      import('../vendor/verovio/verovio-module.mjs'), import('../vendor/verovio/verovio.mjs')]);
    return new VerovioToolkit(await createVerovioModule());
  })();
  return loadVerovio.p;
}
function vrvOptions(box) {
  const w = Math.max(320, box.clientWidth || 900);
  const scale = w < 560 ? 30 : w < 800 ? 35 : 40;
  return {
    font: 'Bravura', scale, pageWidth: Math.round(w * 100 / scale), pageHeight: 60000, adjustPageHeight: true,
    breaks: 'auto', header: 'none', footer: 'none', svgViewBox: true, justifyVertically: false,
    pageMarginLeft: 60, pageMarginRight: 10, pageMarginTop: 30, pageMarginBottom: 10, spacingSystem: 12, // a sinistra spazio per i numeri di battuta
  };
}
function renderScore() {
  clearTimeout(scoreTimer);
  scoreTimer = setTimeout(async () => {
    const i = selected; if (!i) return;
    const box = $('score');
    let xml;
    try { xml = exportMusicXML(i, true, prefs.ornaments !== false, !!prefs.faithful); }
    catch (err) { console.error(err); box.innerHTML = `<div class="msg">Non riesco a scrivere lo spartito (${esc(err.message || err)}).</div>`; return; }
    if (!vrvFailed) {
      try {
        if (!box.querySelector('svg')) box.innerHTML = '<div class="msg">Preparo lo spartito…</div>';
        const tk = vrv || (vrv = await loadVerovio());
        if (selected !== i) return;
        tk.setOptions(vrvOptions(box));
        if (!tk.loadData(xml)) throw new Error('MusicXML non letto');
        drawSheet(tk, box, i);
        return;
      } catch (err) { console.error('Verovio non disponibile, uso il visualizzatore di riserva', err); vrvFailed = true; }
    }
    await renderOSMD(box, xml);
  }, 120);
}
function drawSheet(tk, box, idea) {
  let svg = '';
  for (let p = 1; p <= tk.getPageCount(); p++) svg += tk.renderToSVG(p);
  box.innerHTML = svg;
  sheet.width = box.clientWidth;
  sheet.idea = idea;
  // quali note suonano a ogni punto dello spartito (in semiminime dall'inizio): serve per accenderle e per il clic
  const tm = tk.renderToTimemap({ includeRests: false, includeMeasures: false }) || [];
  sheet.entries = tm.map(e => ({ q: e.qstamp, on: e.on || [], off: e.off || [] })).sort((x, y) => x.q - y.q);
  sheet.idQ = new Map();
  for (const e of sheet.entries) for (const id of e.on) if (!sheet.idQ.has(id)) sheet.idQ.set(id, e.q);
  sheet.lit = new Set(); sheet.k = 0; sheet.litAt = -1;
  sheet.map = tempoMap(idea.beats);
  sheet.L = (METERS[idea.settings.meter] || METERS['4/4']).L;
  if (shownPlaying) lightSheet(P.position?.() ?? null);
}
/** Durante l'ascolto la nota che suona si accende sullo spartito, e la pagina la segue */
function lightSheet(pos) {
  if (!sheet.entries.length || sheet.idea !== selected) return;
  const off = id => document.getElementById(id)?.classList.remove('playing');
  if (pos == null) { sheet.lit.forEach(off); sheet.lit.clear(); sheet.k = 0; sheet.litAt = -1; return; }
  const q = sheet.map.toBeat(pos) * sheet.L / 48;
  if (q < sheet.litAt - 1e-6) { sheet.lit.forEach(off); sheet.lit.clear(); sheet.k = 0; }
  const E = sheet.entries;
  let changed = false;
  while (sheet.k < E.length && E[sheet.k].q <= q + 1e-6) {
    for (const id of E[sheet.k].off) { if (sheet.lit.delete(id)) { off(id); changed = true; } }
    for (const id of E[sheet.k].on) { sheet.lit.add(id); document.getElementById(id)?.classList.add('playing'); changed = true; }
    sheet.k++;
  }
  sheet.litAt = q;
  if (!changed || performance.now() - sheet.scrolledAt < 700) return;
  const el = document.getElementById([...sheet.lit].pop());
  if (!el) return;
  const r = el.getBoundingClientRect();
  if (r.bottom > innerHeight - 110 || r.top < 70) {
    sheet.scrolledAt = performance.now();
    (el.closest('.system') || el).scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}
// clic su una nota dello spartito: l'ascolto (ri)parte da lì
$('score').addEventListener('click', e => {
  const g = e.target.closest('#score g.note, #score g.chord');
  if (!g || !selected || !sheet.entries.length || mode === 'tap') return;
  const id = g.classList.contains('note') ? g.id : g.querySelector('g.note')?.id;
  const q = sheet.idQ.get(id);
  if (q == null) return;
  const t = Math.max(0, sheet.map.toTime(q * 48 / sheet.L));
  seekFrom = t; edit.cursor = t; edit.draw(); updateSplitBtn();
  const go = () => P.play(selected, { from: Math.max(0, t - 0.03), rate: +prefs.rate });
  if (P.playing) { P.stop(); setTimeout(go, 60); } else go();
});
// la pagina cambia larghezza: Verovio reimpagina (senza rileggere lo spartito)
let relayoutTimer = null;
new ResizeObserver(() => {
  clearTimeout(relayoutTimer);
  relayoutTimer = setTimeout(() => {
    const box = $('score');
    if (!vrv || vrvFailed || !selected || sheet.idea !== selected || Math.abs(box.clientWidth - sheet.width) < 24) return;
    vrv.setOptions(vrvOptions(box));
    vrv.redoLayout();
    drawSheet(vrv, box, selected);
  }, 150);
}).observe($('score'));
async function renderOSMD(box, xml) {
  try {
    if (!window.opensheetmusicdisplay) {
      await new Promise((ok, ko) => { const sc = document.createElement('script'); sc.src = 'vendor/opensheetmusicdisplay.min.js'; sc.onload = ok; sc.onerror = ko; document.head.appendChild(sc); });
    }
    if (!osmd) {
      box.innerHTML = '';
      osmd = new opensheetmusicdisplay.OpenSheetMusicDisplay(box, {
        autoResize: true, backend: 'svg', drawTitle: false, drawSubtitle: false, drawComposer: false,
        drawCredits: false, drawPartNames: false, drawPartAbbreviations: false, autoBeam: false,
        drawingParameters: 'compacttight',
      });
    }
    await osmd.load(xml);
    osmd.zoom = box.clientWidth < 700 ? 0.75 : 0.9;
    osmd.render();
  } catch (err) {
    console.error(err);
    box.innerHTML = `<div class="msg">Non riesco a disegnare lo spartito (${esc(err.message || err)}). L'esportazione funziona comunque.</div>`;
    osmd = null;
  }
}

/** Salva l'idea dopo una modifica e aggiorna le viste */
async function commit({ score = true, edit: redraw = true } = {}) {
  const i = selected; if (!i) return;
  i.analysis.bpm = Math.round(averageBpm(i.beats, i.notes));
  i.updatedAt = Date.now();
  renderIdeaHead();
  if (redraw) renderEdit();
  if (score) renderScore();
  updateHistoryBtns();
  await P.saveIdea(i);
  renderList();
}

// ---------- annulla / ripeti (griglia, metro, anacrusi) ----------
const snapshot = () => JSON.stringify({ beats: selected.beats, settings: selected.settings, notes: selected.notes, pedal: selected.pedal, duration: selected.duration });
function remember() {
  if (!selected) return;
  history.undo.push(snapshot());
  if (history.undo.length > 80) history.undo.shift();
  history.redo = [];
}
function restore(s) {
  const o = JSON.parse(s);
  const notesChanged = o.notes && JSON.stringify(o.notes) !== JSON.stringify(selected.notes);
  selected.beats = o.beats; selected.settings = o.settings;
  if (o.notes) { selected.notes = o.notes; selected.pedal = o.pedal || []; selected.duration = o.duration; }
  if (notesChanged) { analyseIdea(selected, { keepBeats: true }); edit.sel.clear(); updateNoteInfo(); }
  commit();
}
function undo() { if (!selected || !history.undo.length) return; history.redo.push(snapshot()); restore(history.undo.pop()); toast('Annullato'); }
function redo() { if (!selected || !history.redo.length) return; history.undo.push(snapshot()); restore(history.redo.pop()); }
function updateHistoryBtns() { $('undoBtn').disabled = !history.undo.length; $('redoBtn').disabled = !history.redo.length; }
$('undoBtn').addEventListener('click', undo);
$('redoBtn').addEventListener('click', redo);

// ---------- dividere un'idea ----------
function updateSplitBtn() {
  const c = edit.cursor;
  $('splitBtn').disabled = !(selected && c != null && c > 0.3 && c < selected.duration - 0.3);
}
$('splitBtn').addEventListener('click', async () => {
  const t = edit.cursor;
  const parts = splitIdea(selected, t);
  if (!parts) { toast('Servono almeno due note da ciascun lato del punto scelto.'); return; }
  if (!confirm(`Dividere "${selected.name}" in due idee nel punto segnato (${t.toFixed(1)} s)?`)) return;
  P.stop();
  const [a, b] = parts;
  addedLocally.set(a.id, Date.now()); addedLocally.set(b.id, Date.now());
  await P.saveIdea(a);
  await P.saveIdea(b);
  const idx = ideas.findIndex(i => i.id === a.id);
  ideas.splice(idx, 1, a);
  ideas.push(b);
  lineCache.delete(a.id);
  renderList(b.id);
  select(a.id);
  toast('Idea divisa in due');
});

// ---------- modifiche all'idea ----------
$('ideaName').addEventListener('change', e => { selected.name = e.target.value.trim() || defaultName(selected); commit({ score: false, edit: false }); });
$('ideaName').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });
$('favBtn').addEventListener('click', () => {
  if (!selected) return;
  selected.favorite = !selected.favorite;
  commit({ score: false, edit: false });
  toast(selected.favorite ? 'Aggiunta alle preferite' : 'Tolta dalle preferite');
});
$('ideaNotes').addEventListener('change', e => { selected.text = e.target.value; commit({ score: false, edit: false }); });
$('tagInput').addEventListener('keydown', e => {
  if (e.key !== 'Enter' && e.key !== ',') return;
  e.preventDefault();
  const t = e.target.value.trim().replace(/^#/, '').toLowerCase();
  if (t && !selected.tags.includes(t)) { selected.tags.push(t); commit({ score: false, edit: false }); }
  e.target.value = '';
});
$('tagChips').addEventListener('click', e => {
  const x = e.target.closest('[data-del]'); if (!x) return;
  selected.tags = selected.tags.filter(t => t !== x.dataset.del);
  commit({ score: false, edit: false });
});
$('deleteBtn').addEventListener('click', () => { if (selected) deleteIdeas([selected.id]); });
$('meterSel').addEventListener('change', e => {
  remember();
  selected.settings.meter = e.target.value;
  selected.settings.meterSource = 'manuale';
  const m = METERS[e.target.value];
  selected.settings.pickup = Math.min(selected.settings.pickup || 0, m.perBar - 1);
  commit();
});
$('pickDown').addEventListener('click', () => { remember(); const m = METERS[selected.settings.meter]; selected.settings.pickup = ((selected.settings.pickup || 0) - 1 + m.perBar) % m.perBar; commit(); });
$('pickUp').addEventListener('click', () => { remember(); const m = METERS[selected.settings.meter]; selected.settings.pickup = ((selected.settings.pickup || 0) + 1) % m.perBar; commit(); });
$('autoBtn').addEventListener('click', () => {
  remember();
  regridIdea(selected);
  commit();
  toast(`Battiti, metro e anacrusi ricalcolati · ${selected.settings.meter}`);
});
$('dblBtn').addEventListener('click', () => { remember(); selected.beats = doubleBeats(selected.beats); selected.settings.tempoSource = 'manuale'; commit(); });
$('halfBtn').addEventListener('click', () => { remember(); selected.beats = halveBeats(selected.beats); selected.settings.tempoSource = 'manuale'; commit(); });
$('faithfulChk').addEventListener('change', e => { prefs.faithful = e.target.checked; savePrefs(); renderScore(); });
$('ornChk').addEventListener('change', e => { prefs.ornaments = e.target.checked; savePrefs(); renderScore(); });
$('zoom').addEventListener('input', e => {
  const c = edit.tAt((edit.w + edit.left) / 2);
  edit.pps = +e.target.value;
  edit.t0 = edit.clampT0(c - (edit.w - edit.left) / 2 / edit.pps);
  edit.draw();
});
$('fitBtn').addEventListener('click', () => { fitView(); edit.draw(); });

// ---------- esportazione ----------
async function doExport(kind, open) {
  const i = selected; if (!i) return;
  const base = slug(i.name);
  const f = kind === 'midi'
    ? { kind, name: base + '.mid', bytes: Array.from(exportMidi(i)) }
    : { kind, name: base + '.musicxml', text: exportMusicXML(i, true, prefs.ornaments !== false, !!prefs.faithful) };
  const r = await P.exportFile({ ...f, open: open || null });
  if (!r || !r.ok) return;
  if (open) toast(`Aperto in ${P.features.doricoName}`);
  else if (kind === 'midi') toast(`MIDI salvato (${r.where}): suona come l'hai suonato, ma con le battute al posto giusto`);
  else toast(`MusicXML salvato (${r.where})`);
}
$('xmlBtn').addEventListener('click', () => doExport('musicxml'));
$('midBtn').addEventListener('click', () => doExport('midi'));
$('doricoBtn').addEventListener('click', () => doExport('musicxml', 'dorico'));

// ---------- ascolto ----------
$('rateSel').addEventListener('change', e => { prefs.rate = e.target.value; savePrefs(); });
$('playBtn').addEventListener('click', togglePlay);
function togglePlay() {
  if (!selected || mode === 'tap') return;
  if (P.playing) { P.stop(); return; }
  P.play(selected, { from: Math.max(0, seekFrom - 0.05), rate: +prefs.rate });
}
let shownPlaying = null;
function onTick(pos) {
  // la scritta cambia solo quando cambia lo stato: riscriverla a ogni aggiornamento annulla i clic (WebKit)
  const now = pos != null;
  if (now !== shownPlaying) {
    shownPlaying = now;
    const b = $('playBtn');
    b.innerHTML = now ? ICON.stop : ICON.play;
    b.title = now ? 'Ferma (barra spaziatrice)' : 'Ascolta (barra spaziatrice)';
    b.setAttribute('aria-label', b.title);
  }
  edit.playhead = pos;
  lightSheet(pos);
  if (pos != null) {
    const right = edit.tAt(edit.w - 60);
    if (pos > right || pos < edit.t0) { edit.t0 = edit.clampT0(pos - 1); $('zoom').value = edit.pps; }
  }
  edit.draw();
}

// ---------- griglia del tempo: solo quando serve ----------
function setGrid(on) {
  prefs.showGrid = on;
  savePrefs();
  $('gridPanel').hidden = !on;
  $('gridBtn').setAttribute('aria-pressed', String(on));
  if (on && selected) { edit.resize(); fitView(); renderEdit(); }
}
$('gridBtn').addEventListener('click', () => setGrid(!prefs.showGrid));

// ---------- batti il tempo ----------
$('tapBtn').addEventListener('click', startTap);
$('tapCancel').addEventListener('click', cancelTap);
function startTap() {
  if (!selected || mode === 'tap') return;
  if (mode === 'melody') stopMelody();
  closePopovers();
  P.stop();
  mode = 'tap';
  P.setMode('tap');
  setRec('paused');
  tap = { taps: [], idea: selected };
  $('tapCount').textContent = '0';
  $('tapOverlay').hidden = false;
  setGrid(true);                                   // vedi la tua esecuzione mentre batti
  edit.tapBeats = [];
  edit.draw();
  $('gridPanel').scrollIntoView({ behavior: 'smooth', block: 'center' });
  P.startTap(selected, +prefs.rate, () => setTimeout(finishTap, 300));
}
function registerTap(t) {
  if (!tap || t == null) return;
  tap.taps.push(t);
  $('tapCount').textContent = tap.taps.length;
  edit.tapBeats = tap.taps.slice();
  edit.draw();
  const p = $('tapPulse'); p.classList.add('hit'); setTimeout(() => p.classList.remove('hit'), 90);
}
function finishTap() {
  if (mode !== 'tap' || !tap) return;
  const { taps, idea } = tap;
  endTapMode();
  const beats = beatsFromTaps(taps.filter(t => t > -0.5), idea.notes, { snap: true, snapWin: 0.1 });
  if (!beats) { toast('Servono almeno due battiti: riprova.'); return; }
  const firstTap = Math.min(...taps);
  const before = beats.filter(b => b < firstTap - 0.05).length;
  const m = METERS[idea.settings.meter] || METERS['4/4'];
  if (selected === idea) remember();
  idea.beats = beats;
  idea.settings.pickup = before % m.perBar;
  idea.settings.tempoSource = `battuto (${taps.length} tap)`;
  if (selected === idea) commit(); else P.saveIdea(idea);
  toast(`Griglia aggiornata con ${taps.length} battiti · ⌘Z per annullare`);
}
function cancelTap() { if (mode === 'tap') { endTapMode(); toast('Annullato'); } }
function endTapMode() {
  P.stopTap();
  mode = 'capture'; tap = null;
  P.setMode('capture');
  $('tapOverlay').hidden = true;
  edit.tapBeats = null;
  edit.draw();
  setRec('idle');
}

// ---------- cerca suonando ----------
$('melodyBtn').addEventListener('click', () => (mode === 'melody' ? stopMelody() : startMelody()));
$('melodyClose').addEventListener('click', stopMelody);
$('melodyReset').addEventListener('click', () => { melody = { query: [], lastT: 0, results: null }; $('melodyQuery').textContent = '—'; renderList(); });
function startMelody() {
  if (mode === 'tap') return;
  mode = 'melody'; P.setMode('melody'); setRec('paused');
  melody = { query: [], lastT: 0, results: null };
  $('melodyPanel').hidden = false; $('melodyQuery').textContent = '—';
  $('melodyBtn').classList.add('on');
}
function stopMelody() {
  mode = 'capture'; P.setMode('capture'); setRec('idle'); melody.results = null;
  $('melodyPanel').hidden = true; $('melodyBtn').classList.remove('on');
  renderList();
}
function melodyNote(p, t) {
  if (melody.lastT && t - melody.lastT > 3500) melody.query = [];
  if (melody.lastT && t - melody.lastT < 40 && melody.query.length) {
    melody.query[melody.query.length - 1] = Math.max(melody.query[melody.query.length - 1], p);
  } else melody.query.push(p);
  melody.lastT = t;
  $('melodyQuery').textContent = melody.query.map(x => NOTE_IT[x % 12]).join(' · ');
  if (melody.query.length < 3) return;
  const res = new Map();
  for (const i of ideas) {
    if (!lineCache.has(i.id)) lineCache.set(i.id, topLine(i.notes, i.hands));
    const d = melodyDistance(melody.query, lineCache.get(i.id));
    if (d < 0.6) res.set(i.id, d);
  }
  melody.results = res;
  renderList();
}

// ---------- impostazioni ----------
function syncPrefsUI() {
  $('monitor').checked = !!prefs.monitor;
  $('rateSel').value = prefs.rate;
  $('faithfulChk').checked = !!prefs.faithful;
  $('ornChk').checked = prefs.ornaments !== false;
  $('silenceIn').value = prefs.silence;
  $('defMeter').value = prefs.defMeter;
  $('qwertyChk').checked = !!prefs.qwerty;
  $('loginChk').checked = !!prefs.login;
  $('pauseChk').checked = prefs.pauseInApps !== false;
  $('askChk').checked = prefs.askSave !== false;
}
$('settingsBtn').addEventListener('click', () => { closePopovers(); syncPrefsUI(); $('settings').showModal(); });
$('silenceIn').addEventListener('change', e => { prefs.silence = Math.max(2, Math.min(20, +e.target.value || 4)); savePrefs(); });
$('defMeter').addEventListener('change', e => { prefs.defMeter = e.target.value; savePrefs(); });
$('qwertyChk').addEventListener('change', e => { prefs.qwerty = e.target.checked; savePrefs(); });
$('loginChk').addEventListener('change', e => { prefs.login = e.target.checked; savePrefs(); });
$('pauseChk').addEventListener('change', e => { prefs.pauseInApps = e.target.checked; savePrefs(); });
$('askChk').addEventListener('change', e => { prefs.askSave = e.target.checked; savePrefs(); });
$('monitor').addEventListener('change', e => { prefs.monitor = e.target.checked; savePrefs(); });
$('saveNow').addEventListener('click', saveNow);
$('folderBtn').addEventListener('click', () => P.revealFolder());
$('backupBtn').addEventListener('click', async () => {
  const r = await P.exportFile({
    kind: 'backup', name: `esecutore-backup-${new Date().toISOString().slice(0, 10)}.json`,
    text: JSON.stringify({ app: 'esecutore', version: 1, exportedAt: new Date().toISOString(), ideas }),
  });
  if (r && r.ok) toast(`Backup salvato (${r.where})`);
});
$('importIn').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    const incoming = (data.ideas || []).filter(i => i.id && Array.isArray(i.notes));
    for (const i of incoming) {
      if (!i.analysis) analyseIdea(i);
      addedLocally.set(i.id, Date.now());
      await P.saveIdea(i);
      const k = ideas.findIndex(x => x.id === i.id);
      if (k >= 0) ideas[k] = i; else ideas.push(i);
    }
    renderList();
    toast(`Importate ${incoming.length} idee`);
  } catch { toast('File di backup non valido'); }
  e.target.value = '';
});

// ---------- tastiera ----------
window.addEventListener('keydown', e => {
  if (mode === 'tap') {
    if (e.key === 'Escape') { cancelTap(); return; }
    if (!e.repeat && !e.metaKey && (e.code === 'Space' || e.key === 'Enter' || e.key.length === 1)) { e.preventDefault(); P.tapKey(e.timeStamp); }
    return;
  }
  if (document.querySelector('dialog[open]')) return;
  const cmd = e.metaKey || e.ctrlKey;
  if (cmd && e.key.toLowerCase() === 'z' && !isTyping(e)) { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (cmd && e.key.toLowerCase() === 's') { e.preventDefault(); saveNow(); return; }
  const anyPopover = POPOVERS.some(([id]) => !$(id).hidden);
  if (e.key === 'Escape' && anyPopover && !selecting && mode !== 'melody') { closePopovers(); return; }
  if (isTyping(e)) return;
  // modalità "Note" della griglia: i tasti modificano le note scelte (non l'archivio)
  if (edit.editNotes && prefs.showGrid && selected && !prefs.qwerty) {
    if (cmd && e.key.toLowerCase() === 'a') { e.preventDefault(); edit.selectAll(); return; }
    if (edit.sel.size) {
      if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); if (!edit.deleteSelected()) toast("Nell'idea devono restare almeno due note."); return; }
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); edit.transposeSelected((e.key === 'ArrowUp' ? 1 : -1) * (e.altKey || e.shiftKey ? 12 : 1)); return; }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); edit.nudgeSelected((e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 0.05 : 0.01)); return; }
      if (e.key === 'Escape') { edit.clearSelection(); return; }
    }
    // in modalità "Note" le frecce non cambiano mai idea e ⌫ non cestina l'idea: stai modificando questa
    if (/^Arrow/.test(e.key)) { e.preventDefault(); return; }
    if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); toast('Scegli prima le note da togliere (clic, o trascina sul vuoto).'); return; }
  }
  if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
  else if (e.key === 'Escape') { P.stop(); if (mode === 'melody') stopMelody(); if (selecting) setSelecting(false); closePopovers(); }
  else if (!prefs.qwerty && !cmd && e.key.toLowerCase() === 'g') { e.preventDefault(); setGrid(!prefs.showGrid); }
  else if ((e.key === 'Backspace' || e.key === 'Delete') && !prefs.qwerty) {
    e.preventDefault();
    if (selecting && picked.size) deleteIdeas([...picked]).then(ok => ok && setSelecting(false));
    else if (!selecting && selected) deleteIdeas([selected.id]);
  }
  else if (!prefs.qwerty && e.key === 'ArrowDown') { e.preventDefault(); stepSelection(1); }
  else if (!prefs.qwerty && e.key === 'ArrowUp') { e.preventDefault(); stepSelection(-1); }
});

// ---------- vista dal vivo: compare solo mentre suoni, si anima solo mentre suoni ----------
let liveRunning = false, liveHandsAt = 0, liveHands = null, liveHideTimer = null;
function showLive() { clearTimeout(liveHideTimer); $('liveSheet').hidden = false; }
function hideLiveSoon(delay = 4500) {
  clearTimeout(liveHideTimer);
  liveHideTimer = setTimeout(() => { if (!P.live()) $('liveSheet').hidden = true; }, delay);
}
function startLiveLoop() {
  if (liveRunning) return;
  liveRunning = true;
  requestAnimationFrame(liveFrame);
}
function liveFrame() {
  const snap = P.live();
  if (!snap) { liveRunning = false; showLastTake(); hideLiveSoon(); $('liveLabel').textContent = 'Idea salvata'; return; }
  const now = performance.now();
  if (now - liveHandsAt > 120 || !liveHands || liveHands.length !== snap.notes.length) { liveHands = splitHands(snap.notes); liveHandsAt = now; }
  const visible = (live.w - live.left) / live.pps;
  live.set({ notes: snap.notes, pedal: snap.pedal, hands: liveHands, liveNow: snap.t, t0: Math.max(-0.3, snap.t - visible + 1.2), table: spellingTable(null), duration: snap.t });
  live.draw();
  $('liveLabel').textContent = 'Dal vivo · ' + fmtDur(snap.t);
  if (mode === 'capture') $('recState').querySelector('span').textContent = 'Registrazione ' + fmtDur(snap.t);
  requestAnimationFrame(liveFrame);
}
function showLastTake() {
  if (liveRunning) return;
  if (!lastTake) { live.set({ notes: [], pedal: [], liveNow: null }); live.draw(); return; }
  const visible = (live.w - live.left) / live.pps;
  live.set({ notes: lastTake.notes, pedal: lastTake.pedal, hands: lastTake.hands, liveNow: null, t0: Math.max(-0.3, lastTake.duration - visible + 0.8), table: spellingTable(lastTake.analysis.key), duration: lastTake.duration });
  live.draw();
}

// ---------- utilità ----------
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function fmtDur(s) { s = Math.max(0, Math.round(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
function relDate(ts) {
  const d = new Date(ts), now = new Date();
  const time = d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  const days = Math.floor((new Date(now.toDateString()) - new Date(d.toDateString())) / 864e5);
  if (days === 0) return 'oggi ' + time;
  if (days === 1) return 'ieri ' + time;
  return d.toLocaleDateString('it-IT', { day: 'numeric', month: 'short' }) + ' ' + time;
}
function slug(s) { return (s || 'idea').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'idea'; }
let toastTimer = null;
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
}

// ---------- avvio ----------
(async function boot() {
  P = await createPlatform(ev, prefs);
  P.onTick = onTick;
  document.body.classList.add(P.kind === 'native' ? 'native' : 'browser');
  if (P.features.dorico) $('doricoBtn').textContent = `Apri in ${P.features.doricoName}`;
  if (P.kind === 'native') { $('deleteBtn').innerHTML = 'Sposta nel Cestino <kbd>⌫</kbd>'; $('pickDelete').textContent = 'Nel Cestino'; }
  setGrid(!!prefs.showGrid);
  syncPrefsUI();
  if (P.state) { ev.devices(P.state.devices); setRec(P.state.rec || 'idle', P.state.app); }
  const loaded = (await P.loadIdeas()).filter(i => i && i.id && Array.isArray(i.notes) && i.notes.length);
  // idee salvate senza analisi (caso di emergenza): si analizzano ora
  for (const i of loaded) {
    if (!i.analysis || i.needsAnalysis || !i.beats) {
      delete i.needsAnalysis;
      i.tags = i.tags || []; i.text = i.text || '';
      analyseIdea(i);
      if (!i.name) i.name = defaultName(i);
      P.saveIdea(i);
    }
  }
  ideas = loaded.sort((a, b) => b.createdAt - a.createdAt);
  lastTake = ideas[0] || null;
  renderList();
  if (ideas.length) select(ideas[0].id);
  document.fonts?.ready.then(() => { showLastTake(); if (selected) edit.draw(); });
  showLastTake();
  P.ready();
  if (P.state?.rec === 'on') { showLive(); startLiveLoop(); }
})();

// per i test
window.esecutore = { get P() { return P; }, get selected() { return selected; }, ev, edit, live, undo, redo, lightSheet, sheet, setEditTarget };
