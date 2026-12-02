// Il motore impacchettato per l'app nella barra dei menu (JavaScriptCore) si carica e scrive uno spartito.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

test('pacchetto del motore: nessun nome doppio, MusicXML valido, idee nuove col cervello attuale', () => {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'esecutore-')), 'engine.js');
  execFileSync(process.execPath, [fileURLToPath(new URL('../tools/build-engine.mjs', import.meta.url)), out], { stdio: 'pipe' });
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(out, 'utf8'), ctx);
  const E = ctx.EsecutoreEngine;
  const notes = [];
  for (let b = 0; b < 12; b++) for (const p of [48, 64, 67, 72]) notes.push({ p, v: 70, on: b * 0.6, off: b * 0.6 + 0.5 });
  const idea = JSON.parse(E.ideaFromTake(JSON.stringify({ notes, pedal: [], duration: 8, startedAt: Date.now() }), '{}'));
  assert.ok(idea.settings.meter && idea.settings.brain >= 2);
  const xml = E.musicXML(JSON.stringify(idea), true, true, false);
  assert.match(xml, /<score-partwise version="4.0">/);
  assert.ok(E.midiBytes(JSON.stringify(idea)).length > 20);
});
