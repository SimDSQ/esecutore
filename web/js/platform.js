// La stessa interfaccia gira in due posti:
//  - nell'app per Mac (finestra di Esecutore): MIDI, archivio e suono li gestisce l'app nativa
//  - in un browser (Chrome/Edge): MIDI via Web MIDI, archivio nel browser, suono sintetico
export const isNative = !!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.esecutore);

/**
 * ev: eventi verso l'interfaccia
 *   devices(list, reason) rec(state) ideaAdded(idea) note(p, v, perf) transport(name) tap(t) select(id) prefs(p)
 * Restituisce un oggetto con: kind, features, loadIdeas, saveIdea, deleteIdea, setMode, saveNow, live,
 *   play, stop, playing, onTick, startTap, tapKey, stopTap, setPrefs, exportFile, revealFolder, ready
 */
export async function createPlatform(ev, prefs) {
  const mod = isNative ? await import('./platform-native.js') : await import('./platform-web.js');
  return mod.create(ev, prefs);
}
