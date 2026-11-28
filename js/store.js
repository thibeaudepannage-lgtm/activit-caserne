/**
 * Base de données LOCALE du téléphone (IndexedDB).
 * Les données y restent même si l'application est fermée, sans réseau, ou si le téléphone redémarre.
 */
const DB_NAME = 'caserne-activites';
const DB_VERSION = 1;
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      d.createObjectStore('kv');
      d.createObjectStore('agents', { keyPath: 'id' });
      d.createObjectStore('categories', { keyPath: 'id' });
      const a = d.createObjectStore('activities', { keyPath: 'id' });
      a.createIndex('agent', 'agent_id');
      a.createIndex('agent_date', ['agent_id', 'date']);
      d.createObjectStore('keys', { keyPath: 'agent_id' });
      const r = d.createObjectStore('reports', { keyPath: 'id' });
      r.createIndex('agent', 'agent_id');
    };
    req.onsuccess = () => {
      const d = req.result;
      d.onversionchange = () => { d.close(); location.reload(); };
      resolve(d);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Base locale bloquée : fermez les autres onglets de l’application.'));
  });
  return dbp;
}

const done = tx => new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error || new Error('Transaction annulée')); });
const reqP = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export async function get(store, key) { const d = await open(); return reqP(d.transaction(store).objectStore(store).get(key)); }
export async function all(store) { const d = await open(); return reqP(d.transaction(store).objectStore(store).getAll()); }
export async function byIndex(store, index, query) { const d = await open(); return reqP(d.transaction(store).objectStore(store).index(index).getAll(query)); }
export async function put(store, value, key) {
  const d = await open(); const tx = d.transaction(store, 'readwrite');
  key === undefined ? tx.objectStore(store).put(value) : tx.objectStore(store).put(value, key);
  return done(tx);
}
export async function putMany(store, values) {
  const d = await open(); const tx = d.transaction(store, 'readwrite'); const s = tx.objectStore(store);
  for (const v of values) s.put(v);
  return done(tx);
}
export async function del(store, key) { const d = await open(); const tx = d.transaction(store, 'readwrite'); tx.objectStore(store).delete(key); return done(tx); }
/** Remplace le contenu d'un magasin, en conservant les éléments que keep(item) désigne. */
export async function replaceAll(store, values, keep = () => false) {
  const d = await open(); const tx = d.transaction(store, 'readwrite'); const s = tx.objectStore(store);
  const existing = await reqP(s.getAll());
  const ids = new Set(values.map(v => v.id));
  for (const e of existing) if (!ids.has(e.id) && !keep(e)) s.delete(e.id);
  for (const v of values) s.put(v);
  return done(tx);
}
/** Lecture-modification atomique d'un élément. */
export async function update(store, key, fn) {
  const d = await open(); const tx = d.transaction(store, 'readwrite'); const s = tx.objectStore(store);
  const cur = await reqP(s.get(key));
  const next = fn(cur);
  if (next) s.put(next);
  await done(tx);
  return next;
}

export const kvGet = k => get('kv', k);
export const kvSet = (k, v) => put('kv', v, k);

/* Demande au navigateur de ne jamais effacer les données locales (stockage persistant). */
export async function requestPersistence() {
  try { if (navigator.storage && navigator.storage.persist && !(await navigator.storage.persisted())) return await navigator.storage.persist(); return true; }
  catch { return false; }
}

export async function deviceId() {
  let id = await kvGet('device_id');
  if (!id) { id = 'dev-' + (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2)); await kvSet('device_id', id); }
  return id;
}
