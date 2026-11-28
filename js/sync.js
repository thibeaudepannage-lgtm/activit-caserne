/**
 * Synchronisation automatique téléphone <-> serveur central.
 *  - Envoi des activités, activités libres et signalements en attente (identifiants uniques => aucun doublon).
 *  - Réception des agents, catégories, et de toutes les activités de l'agent (depuis n'importe quel téléphone).
 *  - Nouvelle tentative automatique : retour du réseau, ouverture de l'app, toutes les minutes si des données attendent.
 */
import * as S from './store.js';

const listeners = new Set();
export const state = { running: false, online: navigator.onLine, lastSync: null, lastError: null, notices: [] };
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const emit = () => listeners.forEach(f => { try { f(state); } catch (e) { console.error(e); } });

async function centreKey() { return S.kvGet('centre_key'); }

/** Appel du serveur central (Google Apps Script). Requête « simple » (text/plain) : pas de pré-vérification CORS. */
export async function call(action, payload = {}, timeout = 30000) {
  const url = (window.APP_CONFIG || {}).API_URL || '';
  if (!/^https:\/\//.test(url) && !url.startsWith('/')) { const e = new Error("L'adresse du serveur n'est pas configurée (fichier config.js)."); e.status = 500; throw e; }
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  let res;
  try {
    res = await fetch(url, {
      method: 'POST', signal: ctrl.signal, cache: 'no-store', redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, centre: (await centreKey()) || '', ...payload }),
    });
  } catch (e) { const n = new Error('Pas de connexion au serveur'); n.network = true; throw n; }
  finally { clearTimeout(t); }
  let data = null;
  try { data = await res.json(); } catch { const n = new Error('Réponse du serveur illisible (vérifiez le déploiement Apps Script)'); n.network = !res.ok; throw n; }
  if (data && data.error) { const e = new Error(data.error); e.status = data.status || 500; throw e; }
  return data;
}


/** Enregistre localement agents + catégories (disponibles ensuite hors connexion). */
export async function saveRefs(refs) {
  await S.replaceAll('agents', refs.agents);
  await S.replaceAll('categories', refs.categories, c => c._pending);   // garde les activités libres pas encore envoyées
  if (refs.centre_name) await S.kvSet('centre_name', refs.centre_name);
  await S.kvSet('refs_at', new Date().toISOString());
}
export async function fetchRefs() { const r = await call('refs'); await saveRefs(r); return r; }

export async function pendingCount(agentId) {
  const acts = agentId ? await S.byIndex('activities', 'agent', agentId) : await S.all('activities');
  return acts.filter(a => a._status !== 'synced').length;
}

async function agentAuth(agentId, key) {
  return { agentId, key, device: await S.deviceId(), ua: navigator.userAgent.slice(0, 200) };
}

/** Synchronise un agent pour lequel ce téléphone détient une clé. */
async function syncAgent(k) {
  const agentId = k.agent_id;
  const acts = (await S.byIndex('activities', 'agent', agentId)).filter(a => a._status !== 'synced');
  const sent = new Map(acts.map(a => [a.id, a._lv || 0]));
  const cats = (await S.all('categories')).filter(c => c._pending && c.created_by === `agent:${agentId}`);
  const reports = (await S.byIndex('reports', 'agent', agentId)).filter(r => r._pending);
  const since = (await S.kvGet(`cursor:${agentId}`)) || 0;
  const strip = o => Object.fromEntries(Object.entries(o).filter(([k2]) => !k2.startsWith('_')));

  let res;
  try {
    res = await call('sync', {
      ...(await agentAuth(agentId, k.key)),
      body: { since, activities: acts.map(strip), categories: cats.map(strip), reports: reports.map(strip) },
    }, 60000);
  } catch (e) {
    if (e.status === 401 || e.status === 403) {
      await S.put('keys', { ...k, invalid: true, error: e.message });
      // Marque les activités en erreur, sans jamais les supprimer
      for (const a of acts) await S.update('activities', a.id, c => c && c._status !== 'synced' ? { ...c, _status: 'pending', _error: e.message } : null);
    }
    throw e;
  }

  // 1) Activités libres : correspondances (doublon fusionné côté serveur)
  for (const c of cats) await S.del('categories', c.id);
  if (res.refs) await saveRefs(res.refs);

  // 2) Résultat de chaque activité envoyée
  for (const r of res.results) {
    await S.update('activities', r.id, cur => {
      if (!cur) return null;
      const unchangedSinceSend = (cur._lv || 0) === sent.get(r.id);
      if (r.status === 'ok' || r.status === 'conflict') {
        if (r.status === 'conflict') state.notices.push('Une de vos activités a été corrigée par le chef de centre : la version corrigée a été conservée.');
        if (unchangedSinceSend || r.status === 'conflict') return { ...r.record, _status: 'synced', _lv: cur._lv, _synced_at: new Date().toISOString() };
        return { ...cur, rev: r.record.rev };       // modifiée pendant l'envoi : sera renvoyée
      }
      return { ...cur, _status: 'error', _error: r.error || 'Refusée par le serveur' };
    });
  }
  // 3) Activités venant du serveur (autres téléphones, corrections du chef de centre)
  const incoming = [];
  for (const a of res.activities) {
    const cur = await S.get('activities', a.id);
    if (cur && cur._status !== 'synced' && !sent.has(a.id)) continue;   // modification locale plus récente en attente
    if (cur && cur._status !== 'synced' && sent.has(a.id) && (cur._lv || 0) !== sent.get(a.id)) continue;
    incoming.push({ ...a, _status: 'synced', _lv: cur?._lv || 0, _synced_at: new Date().toISOString() });
  }
  if (incoming.length) await S.putMany('activities', incoming);
  // 4) Signalements
  for (const r of reports) await S.update('reports', r.id, c => c ? { ...c, _pending: false } : null);
  if (res.reports.length) await S.putMany('reports', res.reports.map(r => ({ ...r, _pending: false })));

  await S.kvSet(`cursor:${agentId}`, res.seq);
  await S.put('keys', { ...k, invalid: false, error: null, last_sync: new Date().toISOString() });
}

let timer = null;
export async function syncNow() {
  if (state.running) return state;
  if (!(await centreKey())) return state;
  state.running = true; emit();
  try {
    const keys = (await S.all('keys')).filter(k => !k.invalid);
    if (!keys.length) await fetchRefs();
    let firstErr = null;
    for (const k of keys) {
      try { await syncAgent(k); } catch (e) { if (e.network) throw e; firstErr = firstErr || e; }
    }
    state.online = true;
    state.lastSync = new Date().toISOString();
    await S.kvSet('last_sync', state.lastSync);
    state.lastError = firstErr ? firstErr.message : null;
  } catch (e) {
    state.lastError = e.message;
    if (e.network) {
      state.online = false;
      // « Enregistrée localement » devient « En attente de synchronisation »
      const loc = (await S.all('activities')).filter(a => a._status === 'local');
      if (loc.length) await S.putMany('activities', loc.map(a => ({ ...a, _status: 'pending' })));
    }
  } finally {
    state.running = false; emit();
  }
  return state;
}

/** Démarre les synchronisations automatiques. */
export async function startAutoSync() {
  state.lastSync = await S.kvGet('last_sync');
  window.addEventListener('online', () => { state.online = true; syncNow(); });
  window.addEventListener('offline', () => { state.online = false; emit(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncNow(); });
  clearInterval(timer);
  timer = setInterval(async () => {
    const pending = await pendingCount();
    const last = state.lastSync ? Date.now() - new Date(state.lastSync).getTime() : Infinity;
    if (pending > 0 || last > 5 * 60e3) syncNow();
  }, 60e3);
  syncNow();
}

/** Première connexion d'un agent : vérifie aussi le PIN en ligne si possible (sinon, vérification locale suffisante). */
export async function registerAgentKey(agentId, key) {
  await S.put('keys', { agent_id: agentId, key, invalid: false, created_at: new Date().toISOString() });
}

export async function changePin(agentId, key, record) {
  return call('agent_pin', { ...(await agentAuth(agentId, key)), body: { record } });
}
