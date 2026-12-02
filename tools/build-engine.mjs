// Impacchetta il motore (moduli in web/js) in un unico script per JavaScriptCore.
// Uso: node tools/build-engine.mjs <file di uscita>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const order = ['tempo.js', 'ornaments.js', 'analysis.js', 'quantize.js', 'musicxml.js', 'midifile.js', 'engine.js'];
const out = process.argv[2] || path.join(root, 'build', 'engine.js');

let body = '';
for (const f of order) {
  const src = fs.readFileSync(path.join(root, 'web', 'js', f), 'utf8')
    .replace(/^import .*?;\s*$/gm, '')
    .replace(/^export (const|function|class|let) /gm, '$1 ');
  if (/\bimport\b\s*\(|^\s*export\b/m.test(src)) throw new Error(`${f}: import/export non gestito`);
  body += `\n// ---- ${f} ----\n${src}`;
}
const bundle = `(function () {
'use strict';
${body}
globalThis.EsecutoreEngine = {
  ideaFromTake: (takeJSON, prefsJSON) => JSON.stringify(ideaFromTake(JSON.parse(takeJSON), JSON.parse(prefsJSON || '{}'))),
  musicXML: (ideaJSON, legato, ornaments, faithful) => { const idea = JSON.parse(ideaJSON); upgradeIdea(idea); return exportMusicXML(idea, legato !== false, ornaments !== false, faithful === true); },
  midiBytes: ideaJSON => Array.from(exportMidi(JSON.parse(ideaJSON))),
};
})();
`;
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, bundle);
console.log(`motore: ${out} (${(bundle.length / 1024).toFixed(1)} KB)`);
