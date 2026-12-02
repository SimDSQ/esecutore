// Archivio locale delle idee (IndexedDB nel browser: restano sul tuo computer)
const DB = 'esecutore', STORE = 'ideas';
let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => res(out && 'result' in out ? out.result : undefined);
    t.onerror = () => rej(t.error);
  });
}
export const allIdeas = () => tx('readonly', s => s.getAll());
export const putIdea = idea => tx('readwrite', s => s.put(idea));
export const deleteIdea = id => tx('readwrite', s => s.delete(id));
