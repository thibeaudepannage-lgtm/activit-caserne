/**
 * ============================================================================
 *  ACTIVITÉS – CENTRE DE SECOURS : serveur central dans Google Sheets
 * ============================================================================
 *  Ce script transforme un tableau Google Sheets en base de données centrale :
 *  il reçoit les activités des téléphones (synchronisation), fournit la liste
 *  des agents / catégories et toutes les fonctions de l'espace chef de centre.
 *
 *  INSTALLATION (une seule fois) : voir le fichier README.md du dépôt.
 *    1. Extensions > Apps Script, collez ce fichier, enregistrez.
 *    2. Exécutez la fonction « installer » (menu déroulant en haut), autorisez.
 *    3. Déployer > Nouveau déploiement > Application Web
 *         Exécuter en tant que : Moi   —   Accès : Tout le monde
 *    4. Copiez l'URL obtenue dans le fichier config.js du site GitHub.
 *
 *  N'ÉCRIVEZ PAS directement dans les onglets (sauf pour consulter) : passez
 *  par l'espace chef de centre de l'application, qui trace les modifications.
 * ============================================================================
 */

/* ------------------------------------------------------------------ */
/* Structure des onglets                                               */
/* ------------------------------------------------------------------ */
const SHEETS = {
  Agents: ['id', 'first_name', 'last_name', 'grade', 'matricule', 'active', 'anonymized', 'pin_salt', 'pin_hash', 'auth_salt', 'auth_hash', 'created_at', 'updated_at', 'seq'],
  Categories: ['id', 'name', 'norm', 'kind', 'parent_id', 'sort_order', 'active', 'merged_into', 'created_by', 'created_at', 'updated_at', 'seq'],
  Activites: ['id', 'batch_id', 'agent_id', 'date', 'category_id', 'start_time', 'end_time', 'duration_min', 'overnight', 'comment', 'deleted', 'rev', 'created_at', 'updated_at', 'updated_by', 'device_id', 'received_at', 'seq'],
  Signalements: ['id', 'agent_id', 'activity_id', 'message', 'status', 'admin_reply', 'created_at', 'updated_at', 'seq'],
  Journal: ['id', 'entity', 'entity_id', 'action', 'author', 'at', 'before_json', 'after_json', 'device_id', 'note'],
  Synchro: ['id', 'agent_id', 'device_id', 'last_sync_at', 'last_pushed', 'user_agent'],
  Parametres: ['id', 'value'],
};
const NUM_COLS = { active: 1, anonymized: 1, sort_order: 1, duration_min: 1, overnight: 1, deleted: 1, rev: 1, seq: 1, last_pushed: 1 };

const BASE_CATEGORIES = [
  ['cat-verif', 'Vérifications'], ['cat-entretien', 'Entretien des locaux'], ['cat-desinfection', 'Désinfection'],
  ['cat-formation', 'Formation'], ['cat-admin', 'Administratif'], ['cat-service', 'Service'], ['cat-autre', 'Autre'],
];
const FALLBACK_CAT = 'cat-autre';
/* Agents FICTIFS pour les essais — code PIN 1234 (empreintes pré-calculées). */
const DEMO_AGENTS = [
  ['Démo', 'Alex', 'Sergent', { pin_salt: '85db8ec958a95d126be570bfff59d6a4', pin_hash: 'b47f4113783e8307356aad23bc94d80b9bc9fc0ef5783e83b95858aeae08b483', auth_salt: 'bd0dcf1dcfc2f29eeb295493a214bd10', auth_hash: '5c915068055ca3753698210f3f5cdf63dbf2712a2b358cb6cdb548c6fb1fa8d3' }],
  ['Essai', 'Camille', 'Caporal', { pin_salt: 'ac6f63d413e49ad010407329d2fd2175', pin_hash: 'dcee0d1cbaae21fef17ef56b9613ad03ca931930bb9f68b6febade4d6ef91417', auth_salt: '219f77bc40ca675cce452501145b1af0', auth_hash: '1c0b9eaeeefaaeab482a8934a48cf6d4bab43633d631855866070a48ff402ecb' }],
  ['Test', 'Sam', 'Sapeur', { pin_salt: '117f4c631a6857cef7eb090b8fcc00c8', pin_hash: '0efe55fcd6e6d175edfc6f26ea38b71a440b0e17e8a9dd09c6bbad4ae2e6382e', auth_salt: 'c0a5f8f56c7cef46dcf27f65d71ce6c3', auth_hash: '0fe5fbaf1c37a2cb07589be3cd489d272f9c8e0257d27480c4ca2024c554c24a' }],
];

/* ------------------------------------------------------------------ */
/* Couche d'accès aux onglets                                          */
/* ------------------------------------------------------------------ */
function ss() { return SpreadsheetApp.getActiveSpreadsheet(); }
const nowIso = () => new Date().toISOString();
const uuid = () => Utilities.getUuid();

function toCell(v) {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /^[=+]/.test(s) ? "'" + s : s;            // empêche l'interprétation comme formule
}

class Table {
  constructor(name) {
    this.name = name; this.cols = SHEETS[name];
    this.sh = ss().getSheetByName(name);
    if (!this.sh) throw httpError(500, `Onglet « ${name} » introuvable : exécutez la fonction installer().`);
    const v = this.sh.getDataRange().getValues();
    this.rows = []; this.byId = {};
    for (let i = 1; i < v.length; i++) {
      if (v[i][0] === '' || v[i][0] === null) continue;
      const o = {};
      this.cols.forEach((c, j) => {
        let x = v[i][j]; x = x === null || x === undefined ? '' : String(x);
        o[c] = NUM_COLS[c] ? (x === '' ? 0 : Number(x)) : (x === '' ? null : x);
      });
      Object.defineProperty(o, '_r', { value: i + 1, writable: true, enumerable: false });
      this.rows.push(o); this.byId[o.id] = o;
    }
  }
  get(id) { return this.byId[id] || null; }
  write(o) {
    const vals = [this.cols.map(c => toCell(o[c]))];
    const r = this.sh.getRange(o._r, 1, 1, this.cols.length);
    r.setNumberFormat('@'); r.setValues(vals);
  }
  insert(o) {
    const row = Object.assign({}, o);
    Object.defineProperty(row, '_r', { value: this.sh.getLastRow() + 1, writable: true, enumerable: false });
    this.write(row); this.rows.push(row); this.byId[row.id] = row;
    return row;
  }
  update(id, patch) {
    const cur = this.byId[id]; if (!cur) throw httpError(404, 'Introuvable');
    Object.assign(cur, patch); this.write(cur); return cur;
  }
  remove(id) {
    const cur = this.byId[id]; if (!cur) return;
    this.sh.deleteRow(cur._r);
    this.rows = this.rows.filter(r => r !== cur); delete this.byId[id];
    this.rows.forEach(r => { if (r._r > cur._r) r._r--; });
  }
}
const plain = o => (o ? JSON.parse(JSON.stringify(o)) : o);

/* Cache des tables pour la durée d'une requête */
let T = {};
const tb = name => T[name] || (T[name] = new Table(name));

/* Paramètres (onglet Parametres) */
function getMeta(k) { const r = tb('Parametres').get(k); return r ? r.value : null; }
function setMeta(k, v) { const t = tb('Parametres'); t.get(k) ? t.update(k, { value: String(v) }) : t.insert({ id: k, value: String(v) }); }
let seqCache = null;
function nextSeq() { if (seqCache === null) seqCache = Number(getMeta('seq') || 0); seqCache++; return seqCache; }
function flushSeq() { if (seqCache !== null) { setMeta('seq', seqCache); } }
function currentSeq() { return seqCache !== null ? seqCache : Number(getMeta('seq') || 0); }

/* Journal des modifications : ajout direct en fin d'onglet (sans relire tout le journal). */
function audit(entity, entityId, action, author, before, after, deviceId, note) {
  const o = {
    id: uuid(), entity, entity_id: entityId, action, author, at: nowIso(),
    before_json: before ? JSON.stringify(before) : null, after_json: after ? JSON.stringify(after) : null,
    device_id: deviceId || null, note: note || null,
  };
  const sh = ss().getSheetByName('Journal');
  const r = sh.getRange(sh.getLastRow() + 1, 1, 1, SHEETS.Journal.length);
  r.setNumberFormat('@'); r.setValues([SHEETS.Journal.map(c => toCell(o[c]))]);
  if (T.Journal) { T.Journal = null; delete T.Journal; }
}

/* ------------------------------------------------------------------ */
/* Sécurité                                                            */
/* ------------------------------------------------------------------ */
function hex(bytes) { return bytes.map(b => ((b < 0 ? b + 256 : b).toString(16)).padStart(2, '0')).join(''); }
function sha256(s) { return hex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s), Utilities.Charset.UTF_8)); }
function randHex(n) { let s = ''; while (s.length < n * 2) s += Utilities.getUuid().replace(/-/g, ''); return s.slice(0, n * 2); }
function safeEqual(a, b) {
  a = String(a); b = String(b); if (a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0;
}
function hashPassword(pw) {
  const salt = randHex(16); let h = salt + pw;
  for (let i = 0; i < 2000; i++) h = sha256(salt + h);
  return salt + ':' + h;
}
function checkPassword(pw, stored) {
  if (!stored || !pw) return false;
  const [salt, ref] = stored.split(':'); let h = salt + pw;
  for (let i = 0; i < 2000; i++) h = sha256(salt + h);
  return safeEqual(h, ref);
}
/* Le PIN est haché sur le téléphone / navigateur (PBKDF2) : on ne reçoit que des empreintes. */
function validPinRecord(p) {
  const H32 = /^[0-9a-f]{32}$/, H64 = /^[0-9a-f]{64}$/;
  if (!p || !H32.test(p.pin_salt) || !H64.test(p.pin_hash) || !H32.test(p.auth_salt) || !H64.test(p.auth_hash)) throw httpError(400, 'Code PIN invalide.');
  return { pin_salt: p.pin_salt, pin_hash: p.pin_hash, auth_salt: p.auth_salt, auth_hash: p.auth_hash };
}
const cache = () => CacheService.getScriptCache();
function tooMany(key, max) { return Number(cache().get('rl_' + key) || 0) >= max; }
function fail1(key) { const c = cache(); c.put('rl_' + key, String(Number(c.get('rl_' + key) || 0) + 1), 900); }
function clearFails(key) { cache().remove('rl_' + key); }

function httpError(status, message) { const e = new Error(message); e.status = status; return e; }

/* ------------------------------------------------------------------ */
/* Installation                                                        */
/* ------------------------------------------------------------------ */
function installer() {
  const book = ss();
  Object.keys(SHEETS).forEach(name => {
    let sh = book.getSheetByName(name);
    if (!sh) sh = book.insertSheet(name);
    sh.getRange(1, 1, 1, SHEETS[name].length).setValues([SHEETS[name]]).setFontWeight('bold').setBackground('#C8102E').setFontColor('#ffffff');
    sh.setFrozenRows(1);
    sh.getRange(1, 1, sh.getMaxRows(), SHEETS[name].length).setNumberFormat('@');
  });
  const def = book.getSheetByName('Feuille 1') || book.getSheetByName('Sheet1') || book.getSheetByName('Feuille1');
  if (def && book.getSheets().length > 1) book.deleteSheet(def);
  T = {}; seqCache = null;
  let password = null;
  if (!getMeta('centre_key')) setMeta('centre_key', randHex(12));
  if (!getMeta('centre_name')) setMeta('centre_name', 'Centre de secours');
  if (!getMeta('admin_password')) { password = 'Chef-' + randHex(4); setMeta('admin_password', hashPassword(password)); }
  const now = nowIso();
  if (!tb('Categories').rows.length) {
    BASE_CATEGORIES.forEach(([id, name], i) => tb('Categories').insert({ id, name, norm: normalizeName(name), kind: 'principale', parent_id: null, sort_order: (i + 1) * 10, active: 1, merged_into: null, created_by: 'system', created_at: now, updated_at: now, seq: nextSeq() }));
  }
  if (!tb('Agents').rows.length) {
    DEMO_AGENTS.forEach(([last, first, grade, p]) => tb('Agents').insert(Object.assign({ id: uuid(), first_name: first, last_name: last, grade, matricule: '', active: 1, anonymized: 0, created_at: now, updated_at: now, seq: nextSeq() }, p)));
  }
  flushSeq();
  const msg = password
    ? `Installation terminée.\n\nMOT DE PASSE CHEF DE CENTRE : ${password}\n\nNotez-le, puis changez-le dans l'application (Espace chef de centre > Réglages).\nAgents fictifs créés (code PIN 1234).`
    : 'Installation déjà effectuée : onglets vérifiés.';
  Logger.log(msg);
  try { SpreadsheetApp.getUi().alert(msg); } catch (e) { /* exécution depuis l'éditeur */ }
  return msg;
}

/** En cas d'oubli : exécutez cette fonction depuis l'éditeur pour obtenir un nouveau mot de passe. */
function reinitialiserMotDePasse() {
  T = {};
  const pw = 'Chef-' + randHex(4);
  setMeta('admin_password', hashPassword(pw));
  Logger.log('Nouveau mot de passe chef de centre : ' + pw);
  try { SpreadsheetApp.getUi().alert('Nouveau mot de passe chef de centre : ' + pw); } catch (e) { /* */ }
}

/* ------------------------------------------------------------------ */
/* Point d'entrée HTTP                                                 */
/* ------------------------------------------------------------------ */
function doGet() {
  return ContentService.createTextOutput(JSON.stringify({ ok: true, app: 'Activités – Centre de secours', time: nowIso() })).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  let out;
  const lock = LockService.getScriptLock();
  let locked = false;
  try {
    const req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    T = {}; seqCache = null;
    if (req.action !== 'ping' && req.action !== 'refs') { lock.waitLock(30000); locked = true; }
    out = route(req);
    flushSeq();
  } catch (err) {
    out = { error: err.message || 'Erreur', status: err.status || 500 };
    if (!err.status || err.status >= 500) console.error(err && err.stack);
  } finally {
    if (locked) lock.releaseLock();
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function requireCentre(req) {
  if (!req.centre || !safeEqual(req.centre, getMeta('centre_key'))) throw httpError(403, 'Code du centre invalide. Scannez le QR code du centre.');
}
function requireAgent(req) {
  requireCentre(req);
  const rl = 'ag_' + req.agentId;
  if (tooMany(rl, 10)) throw httpError(429, 'Trop de tentatives. Réessayez dans 15 minutes.');
  const agent = req.agentId && tb('Agents').get(req.agentId);
  if (!agent || !req.key || !agent.auth_hash || !safeEqual(sha256(req.key), agent.auth_hash)) {
    fail1(rl); throw httpError(401, 'Code PIN périmé ou incorrect : identifiez-vous à nouveau.');
  }
  if (!agent.active) throw httpError(403, 'Agent désactivé : contactez le chef de centre.');
  return agent;
}
function requireAdmin(req) {
  if (!req.token || !cache().get('adm_' + sha256(req.token))) throw httpError(401, 'Session expirée : reconnectez-vous.');
}

function route(req) {
  switch (req.action) {
    case 'ping': return { ok: true, time: nowIso() };
    case 'refs': requireCentre(req); return refs();
    case 'sync': {
      const agent = requireAgent(req);
      return handleSync(agent, req.body || {}, String(req.device || 'inconnu').slice(0, 64), req.ua);
    }
    case 'agent_check': { const a = requireAgent(req); return { ok: true, id: a.id }; }
    case 'agent_pin': {
      const agent = requireAgent(req);
      const p = validPinRecord(req.body && req.body.record);
      tb('Agents').update(agent.id, Object.assign({ updated_at: nowIso(), seq: nextSeq() }, p));
      audit('agent', agent.id, 'pin-modifie', 'agent:' + agent.id, null, null);
      return { ok: true, agent: publicAgents().find(a => a.id === agent.id) };
    }
    case 'admin_login': {
      if (tooMany('admin', 8)) throw httpError(429, 'Trop de tentatives. Réessayez dans 15 minutes.');
      if (!checkPassword(req.password, getMeta('admin_password'))) { fail1('admin'); audit('admin', 'login', 'echec-connexion', 'inconnu', null, null); throw httpError(401, 'Mot de passe incorrect.'); }
      clearFails('admin');
      const token = randHex(32);
      cache().put('adm_' + sha256(token), '1', 21600);         // session de 6 h
      return { token, centre_key: getMeta('centre_key') };
    }
    case 'admin': requireAdmin(req); return adminRoute(String(req.method || 'GET').toUpperCase(), String(req.path || ''), req.body || {});
    default: throw httpError(404, 'Action inconnue');
  }
}

/* ------------------------------------------------------------------ */
/* Règles métier (identiques à la version serveur)                     */
/* ------------------------------------------------------------------ */
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const toMin = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
function computeDuration(start, end) {
  const s = toMin(start), e = toMin(end);
  if (e === s) return null;
  return e > s ? { duration: e - s, overnight: 0 } : { duration: e + 1440 - s, overnight: 1 };
}
function normalizeName(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
    .split(' ').map(w => (w.length > 3 ? w.replace(/(s|x)$/, '') : w)).join(' ');
}
const cleanName = n => String(n || '').replace(/\s+/g, ' ').trim().slice(0, 60);

function publicAgents() {
  return tb('Agents').rows.filter(a => !a.anonymized)
    .map(a => ({ id: a.id, first_name: a.first_name, last_name: a.last_name, grade: a.grade || '', active: a.active, pin_salt: a.pin_salt, pin_hash: a.pin_hash, auth_salt: a.auth_salt, updated_at: a.updated_at }))
    .sort((a, b) => (a.last_name + a.first_name).localeCompare(b.last_name + b.first_name, 'fr'));
}
function allCategories() {
  return tb('Categories').rows.map(c => ({ id: c.id, name: c.name, kind: c.kind, parent_id: c.parent_id, sort_order: c.sort_order, active: c.active, merged_into: c.merged_into, created_by: c.created_by, created_at: c.created_at, updated_at: c.updated_at }))
    .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'fr'));
}
function refs() { return { centre_name: getMeta('centre_name'), agents: publicAgents(), categories: allCategories(), server_time: nowIso() }; }

function canonicalCat(id) {
  const t = tb('Categories'); let c = t.get(id), g = 0;
  while (c && c.merged_into && g++ < 10) c = t.get(c.merged_into);
  return c ? c.id : FALLBACK_CAT;
}
function mainCatOf(id) {
  const t = tb('Categories'); const c = t.get(canonicalCat(id));
  if (!c) return FALLBACK_CAT;
  if (c.kind === 'principale') return c.id;
  const p = c.parent_id ? t.get(canonicalCat(c.parent_id)) : null;
  return p && p.kind === 'principale' ? p.id : FALLBACK_CAT;
}

function createFreeCategory(c, author) {
  const t = tb('Categories');
  if (t.get(c.id)) return canonicalCat(c.id);
  const name = cleanName(c.name);
  if (!name) return FALLBACK_CAT;
  const norm = normalizeName(name);
  const dup = t.rows.filter(x => x.norm === norm && !x.merged_into)
    .sort((a, b) => (a.kind === 'principale' ? 0 : 1) - (b.kind === 'principale' ? 0 : 1) || String(a.created_at).localeCompare(String(b.created_at)))[0];
  const par = t.get(c.parent_id);
  const parent = par && par.kind === 'principale' ? par.id : FALLBACK_CAT;
  const id = String(c.id || uuid()).slice(0, 64);
  const now = nowIso();
  t.insert({ id, name, norm, kind: 'libre', parent_id: parent, sort_order: 1000, active: dup ? 0 : 1, merged_into: dup ? dup.id : null, created_by: author, created_at: c.created_at || now, updated_at: now, seq: nextSeq() });
  audit('category', id, dup ? 'create-doublon-fusionne' : 'create', author, null, { name, parent_id: parent, merged_into: dup ? dup.id : null });
  return dup ? dup.id : id;
}

const CONTENT_FIELDS = ['date', 'category_id', 'start_time', 'end_time', 'comment', 'deleted'];
function validateActivity(a) {
  if (!a || typeof a.id !== 'string' || a.id.length < 8 || a.id.length > 64) throw new Error('Identifiant invalide');
  if (!DATE_RE.test(a.date || '')) throw new Error('Date invalide');
  if (!TIME_RE.test(a.start_time || '') || !TIME_RE.test(a.end_time || '')) throw new Error('Horaires invalides');
  const d = computeDuration(a.start_time, a.end_time);
  if (!d) throw new Error("L'heure de fin doit être différente de l'heure de début");
  return {
    id: a.id, batch_id: a.batch_id ? String(a.batch_id).slice(0, 64) : null, date: a.date, category_id: canonicalCat(a.category_id),
    start_time: a.start_time, end_time: a.end_time, duration_min: d.duration, overnight: d.overnight,
    comment: String(a.comment || '').slice(0, 500), deleted: a.deleted ? 1 : 0, created_at: a.created_at || nowIso(),
  };
}
const sameContent = (x, y) => CONTENT_FIELDS.every(f => String(x[f] == null ? '' : x[f]) === String(y[f] == null ? '' : y[f]));

function upsertFromDevice(agent, raw, deviceId) {
  let v;
  try { v = validateActivity(raw); } catch (e) { return { id: raw && raw.id, status: 'rejected', error: e.message }; }
  if (raw.agent_id && raw.agent_id !== agent.id) return { id: v.id, status: 'rejected', error: 'Agent incorrect' };
  const t = tb('Activites'); const now = nowIso(); const author = 'agent:' + agent.id;
  const cur = t.get(v.id);
  if (!cur) {
    const row = t.insert(Object.assign({}, v, { agent_id: agent.id, rev: 1, updated_at: raw.updated_at || now, updated_by: author, device_id: deviceId, received_at: now, seq: nextSeq() }));
    audit('activity', v.id, 'create', author, null, v, deviceId);
    return { id: v.id, status: 'ok', record: plain(row) };
  }
  if (cur.agent_id !== agent.id) return { id: v.id, status: 'rejected', error: "Activité d'un autre agent" };
  if (sameContent(cur, v)) return { id: v.id, status: 'ok', record: plain(cur) };
  if (Number(raw.rev || 0) === cur.rev) {
    const before = plain(cur);
    t.update(v.id, { date: v.date, category_id: v.category_id, start_time: v.start_time, end_time: v.end_time, duration_min: v.duration_min, overnight: v.overnight, comment: v.comment, deleted: v.deleted, rev: cur.rev + 1, updated_at: raw.updated_at || now, updated_by: author, device_id: deviceId, received_at: now, seq: nextSeq() });
    audit('activity', v.id, v.deleted && !before.deleted ? 'delete' : 'update', author, before, v, deviceId);
    return { id: v.id, status: 'ok', record: plain(cur) };
  }
  audit('activity', v.id, 'conflit-refuse', author, plain(cur), v, deviceId, 'Modification du téléphone basée sur une version périmée');
  return { id: v.id, status: 'conflict', record: plain(cur) };
}

function handleSync(agent, body, deviceId, ua) {
  const since = Number(body.since || 0);
  const categoryMap = {}; const results = [];
  (Array.isArray(body.categories) ? body.categories.slice(0, 200) : []).forEach(c => { if (c && c.id) categoryMap[c.id] = createFreeCategory(c, 'agent:' + agent.id); });
  (Array.isArray(body.activities) ? body.activities.slice(0, 2000) : []).forEach(a => results.push(upsertFromDevice(agent, a, deviceId)));
  (Array.isArray(body.reports) ? body.reports.slice(0, 100) : []).forEach(r => {
    if (!r || !r.id || !String(r.message || '').trim() || tb('Signalements').get(r.id)) return;
    tb('Signalements').insert({ id: String(r.id).slice(0, 64), agent_id: agent.id, activity_id: r.activity_id || null, message: String(r.message).slice(0, 1000), status: 'ouvert', admin_reply: '', created_at: r.created_at || nowIso(), updated_at: nowIso(), seq: nextSeq() });
    audit('report', r.id, 'create', 'agent:' + agent.id, null, { message: r.message }, deviceId);
  });
  const sid = agent.id + '|' + deviceId; const sy = tb('Synchro');
  const srow = { id: sid, agent_id: agent.id, device_id: deviceId, last_sync_at: nowIso(), last_pushed: results.length, user_agent: String(ua || '').slice(0, 200) };
  sy.get(sid) ? sy.update(sid, srow) : sy.insert(srow);
  flushSeq();
  return {
    results, categoryMap,
    activities: tb('Activites').rows.filter(a => a.agent_id === agent.id && a.seq > since).sort((a, b) => a.seq - b.seq).map(plain),
    reports: tb('Signalements').rows.filter(r => r.agent_id === agent.id && r.seq > since).map(plain),
    seq: currentSeq(),
    refs: refs(),
  };
}

/* ------------------------------------------------------------------ */
/* Statistiques et bilans                                              */
/* ------------------------------------------------------------------ */
const MONTHS_FR = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
function periodBounds(p) {
  if (/^\d{4}-\d{2}$/.test(p)) return { from: p + '-01', to: p + '-31', kind: 'month' };
  if (/^\d{4}$/.test(p)) return { from: p + '-01-01', to: p + '-12-31', kind: 'year' };
  throw httpError(400, 'Période invalide');
}
function periodLabel(p) {
  if (/^\d{4}-\d{2}$/.test(p)) { const m = MONTHS_FR[Number(p.slice(5)) - 1]; return m[0].toUpperCase() + m.slice(1) + ' ' + p.slice(0, 4); }
  return 'Année ' + p;
}
function currentMonth() { return Utilities.formatDate(new Date(), Session.getScriptTimeZone() || 'Europe/Paris', 'yyyy-MM'); }
function lastSyncByAgent() {
  const m = {};
  tb('Synchro').rows.forEach(r => { if (!m[r.agent_id] || r.last_sync_at > m[r.agent_id]) m[r.agent_id] = r.last_sync_at; });
  return m;
}
function mainCategories() { return tb('Categories').rows.filter(c => c.kind === 'principale' && !c.merged_into).sort((a, b) => a.sort_order - b.sort_order); }

function computeReport(period, agentId) {
  const { from, to, kind } = periodBounds(period);
  const mains = mainCategories();
  const rows = tb('Activites').rows.filter(a => !a.deleted && a.date >= from && a.date <= to && (!agentId || a.agent_id === agentId));
  const lastSync = lastSyncByAgent();
  const blank = () => { const byMain = {}; mains.forEach(m => byMain[m.id] = 0); return { totalMin: 0, count: 0, byMain, byActivity: {}, byMonth: {} }; };
  const centre = blank(); const per = {};
  rows.forEach(a => {
    const main = mainCatOf(a.category_id), act = canonicalCat(a.category_id);
    per[a.agent_id] = per[a.agent_id] || blank();
    [centre, per[a.agent_id]].forEach(t => {
      t.totalMin += a.duration_min; t.count++;
      t.byMain[main] = (t.byMain[main] || 0) + a.duration_min;
      t.byActivity[act] = (t.byActivity[act] || 0) + a.duration_min;
      const mo = a.date.slice(0, 7); t.byMonth[mo] = (t.byMonth[mo] || 0) + a.duration_min;
    });
  });
  const cm = currentMonth(); const end = to + 'T23:59:59';
  const catName = id => (tb('Categories').get(id) || {}).name || '-';
  const detailsFor = t => mains.map(m => ({
    id: m.id, name: m.name, minutes: t.byMain[m.id] || 0,
    details: Object.keys(t.byActivity).filter(cid => cid !== m.id && mainCatOf(cid) === m.id)
      .map(cid => ({ id: cid, name: catName(cid), minutes: t.byActivity[cid] })).sort((a, b) => b.minutes - a.minutes),
  }));
  const agents = tb('Agents').rows
    .filter(ag => agentId ? ag.id === agentId : (ag.active || per[ag.id]))
    .sort((a, b) => (a.last_name + a.first_name).localeCompare(b.last_name + b.first_name, 'fr'))
    .map(ag => {
      const s = per[ag.id] || blank(); const ls = lastSync[ag.id] || null;
      return Object.assign({ id: ag.id, name: ag.last_name.toUpperCase() + ' ' + ag.first_name, grade: ag.grade || '', active: !!ag.active }, s,
        { lastSync: ls, provisional: period >= cm.slice(0, period.length) || !ls || ls < end, rows: detailsFor(s) });
    });
  return {
    period, kind, label: periodLabel(period), from, to, generated_at: nowIso(), centre_name: getMeta('centre_name'),
    mainCategories: mains.map(m => ({ id: m.id, name: m.name })),
    totalMin: centre.totalMin, count: centre.count, byMain: centre.byMain, byMonth: centre.byMonth, rows: detailsFor(centre), agents,
  };
}

/* ------------------------------------------------------------------ */
/* Espace chef de centre                                               */
/* ------------------------------------------------------------------ */
function adminRoute(method, fullPath, b) {
  const [path, qs] = fullPath.split('?');
  const q = {}; (qs || '').split('&').filter(Boolean).forEach(kv => { const [k, v] = kv.split('='); q[decodeURIComponent(k)] = decodeURIComponent((v || '').replace(/\+/g, ' ')); });
  const p = path.split('/').filter(Boolean);
  const is = (m, ...parts) => method === m && p.length === parts.length && parts.every((x, i) => x === '*' || x === p[i]);

  /* Personnel */
  if (is('GET', 'agents')) {
    const ls = lastSyncByAgent(); const counts = {};
    tb('Activites').rows.forEach(a => { if (!a.deleted) counts[a.agent_id] = (counts[a.agent_id] || 0) + 1; });
    return tb('Agents').rows.slice().sort((a, b) => (b.active - a.active) || (a.last_name + a.first_name).localeCompare(b.last_name + b.first_name, 'fr'))
      .map(a => ({ id: a.id, first_name: a.first_name, last_name: a.last_name, grade: a.grade || '', matricule: a.matricule || '', active: a.active, anonymized: a.anonymized, created_at: a.created_at, updated_at: a.updated_at, activities: counts[a.id] || 0, last_sync: ls[a.id] || null }));
  }
  const agentFields = x => {
    const f = { first_name: cleanName(x.first_name), last_name: cleanName(x.last_name), grade: cleanName(x.grade), matricule: cleanName(x.matricule) };
    if (!f.first_name || !f.last_name) throw httpError(400, 'Nom et prénom obligatoires.');
    return f;
  };
  if (is('POST', 'agents')) {
    const f = agentFields(b); const pr = validPinRecord(b.pinRecord); const now = nowIso(); const id = uuid();
    tb('Agents').insert(Object.assign({ id, active: 1, anonymized: 0, created_at: now, updated_at: now, seq: nextSeq() }, f, pr));
    audit('agent', id, 'create', 'admin', null, f);
    return { id };
  }
  if (is('PUT', 'agents', '*')) {
    const cur = tb('Agents').get(p[1]); if (!cur) throw httpError(404, 'Agent introuvable');
    const before = { first_name: cur.first_name, last_name: cur.last_name, grade: cur.grade, matricule: cur.matricule, active: cur.active };
    const f = agentFields(Object.assign({}, cur, b));
    const active = b.active === undefined ? cur.active : (b.active ? 1 : 0);
    tb('Agents').update(cur.id, Object.assign({}, f, { active, updated_at: nowIso(), seq: nextSeq() }));
    audit('agent', cur.id, active !== before.active ? (active ? 'reactive' : 'desactive') : 'update', 'admin', before, Object.assign({}, f, { active }));
    return { ok: true };
  }
  if (is('POST', 'agents', '*', 'pin')) {
    if (!tb('Agents').get(p[1])) throw httpError(404, 'Agent introuvable');
    tb('Agents').update(p[1], Object.assign({ updated_at: nowIso(), seq: nextSeq() }, validPinRecord(b.pinRecord)));
    audit('agent', p[1], 'pin-reinitialise', 'admin', null, null);
    return { ok: true };
  }
  if (is('POST', 'agents', '*', 'anonymize')) {
    const cur = tb('Agents').get(p[1]); if (!cur) throw httpError(404, 'Agent introuvable');
    const n = tb('Agents').rows.filter(a => a.anonymized).length + 1;
    tb('Agents').update(cur.id, { first_name: 'Agent ' + n, last_name: 'ANONYME', grade: '', matricule: '', active: 0, anonymized: 1, pin_hash: null, auth_hash: null, updated_at: nowIso(), seq: nextSeq() });
    tb('Activites').rows.filter(a => a.agent_id === cur.id && a.comment).forEach(a => tb('Activites').update(a.id, { comment: '' }));
    tb('Journal').rows.filter(j => j.entity_id === cur.id && (j.before_json || j.after_json)).forEach(j => tb('Journal').update(j.id, { before_json: null, after_json: null }));
    audit('agent', cur.id, 'anonymise', 'admin', null, null, null, 'Données personnelles effacées, heures conservées pour les statistiques');
    return { ok: true };
  }
  if (is('DELETE', 'agents', '*')) {
    const n = tb('Activites').rows.filter(a => a.agent_id === p[1]).length;
    if (n) throw httpError(409, `Suppression impossible : ${n} activité(s) enregistrée(s). Désactivez ou anonymisez l'agent pour conserver l'historique.`);
    tb('Synchro').rows.filter(r => r.agent_id === p[1]).map(r => r.id).forEach(id => tb('Synchro').remove(id));
    tb('Agents').remove(p[1]); nextSeq();
    audit('agent', p[1], 'supprime', 'admin', null, null);
    return { ok: true };
  }

  /* Catégories */
  if (is('GET', 'categories')) {
    const usage = {}; tb('Activites').rows.forEach(a => { if (!a.deleted) usage[a.category_id] = (usage[a.category_id] || 0) + 1; });
    const names = {}; tb('Agents').rows.forEach(a => names[a.id] = a.first_name + ' ' + a.last_name);
    return tb('Categories').rows.slice().sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'fr')).map(c => Object.assign(plain(c), {
      usage: usage[c.id] || 0,
      created_by_name: c.created_by && c.created_by.indexOf('agent:') === 0 ? (names[c.created_by.slice(6)] || '?') : (c.created_by === 'admin' ? 'Chef de centre' : 'Initial'),
    }));
  }
  if (is('POST', 'categories')) {
    const name = cleanName(b.name); if (!name) throw httpError(400, 'Nom obligatoire.');
    const norm = normalizeName(name);
    if (tb('Categories').rows.some(c => c.norm === norm && !c.merged_into)) throw httpError(409, 'Une activité portant ce nom existe déjà.');
    const kind = b.kind === 'libre' ? 'libre' : 'principale';
    const max = Math.max(0, ...tb('Categories').rows.filter(c => c.kind === 'principale').map(c => c.sort_order));
    const id = uuid(); const now = nowIso();
    tb('Categories').insert({ id, name, norm, kind, parent_id: kind === 'libre' ? (b.parent_id || FALLBACK_CAT) : null, sort_order: kind === 'principale' ? max + 10 : 1000, active: 1, merged_into: null, created_by: 'admin', created_at: now, updated_at: now, seq: nextSeq() });
    audit('category', id, 'create', 'admin', null, { name, kind });
    return { id };
  }
  if (is('PUT', 'categories', '*')) {
    const t = tb('Categories'); const cur = t.get(p[1]); if (!cur) throw httpError(404, 'Introuvable');
    const name = b.name !== undefined ? cleanName(b.name) : cur.name; if (!name) throw httpError(400, 'Nom obligatoire.');
    const norm = normalizeName(name);
    if (norm !== cur.norm && t.rows.some(c => c.norm === norm && !c.merged_into && c.id !== cur.id)) throw httpError(409, 'Une activité portant ce nom existe déjà : utilisez plutôt « Fusionner ».');
    let kind = b.kind === 'principale' || b.kind === 'libre' ? b.kind : cur.kind;
    if (cur.id === FALLBACK_CAT) kind = 'principale';
    if (kind === 'libre' && cur.kind === 'principale' && t.rows.some(c => c.parent_id === cur.id && !c.merged_into)) throw httpError(409, 'Des activités sont rattachées à cette catégorie : rattachez-les ailleurs avant.');
    const parent_id = kind === 'libre' ? ((b.parent_id !== undefined ? b.parent_id : cur.parent_id) || FALLBACK_CAT) : null;
    const active = b.active === undefined ? cur.active : (b.active ? 1 : 0);
    if (cur.id === FALLBACK_CAT && !active) throw httpError(400, 'La catégorie « Autre » est indispensable.');
    let sort = cur.sort_order;
    if (kind === 'principale' && cur.kind === 'libre') sort = Math.max(0, ...t.rows.filter(c => c.kind === 'principale').map(c => c.sort_order)) + 10;
    const before = { name: cur.name, kind: cur.kind, parent_id: cur.parent_id, active: cur.active };
    t.update(cur.id, { name, norm, kind, parent_id, active, sort_order: sort, updated_at: nowIso(), seq: nextSeq() });
    audit('category', cur.id, 'update', 'admin', before, { name, kind, parent_id, active });
    return { ok: true };
  }
  if (is('DELETE', 'categories', '*')) {
    const t = tb('Categories'); const cur = t.get(p[1]); if (!cur) throw httpError(404, 'Introuvable');
    if (BASE_CATEGORIES.some(([id]) => id === cur.id) && cur.id === FALLBACK_CAT) throw httpError(400, 'La catégorie « Autre » est indispensable.');
    const used = tb('Activites').rows.some(a => a.category_id === cur.id) || t.rows.some(c => c.merged_into === cur.id || (c.parent_id === cur.id && !c.merged_into));
    if (used) throw httpError(409, 'Cette activité a déjà été utilisée (ou des activités y sont rattachées) : masquez-la pour conserver l’historique.');
    t.remove(cur.id); nextSeq();
    audit('category', cur.id, 'supprime', 'admin', { name: cur.name }, null);
    return { ok: true };
  }
  if (is('POST', 'categories', '*', 'move')) {
    const list = tb('Categories').rows.filter(c => c.kind === 'principale' && !c.merged_into).sort((a, b) => a.sort_order - b.sort_order);
    const i = list.findIndex(c => c.id === p[1]); const j = i + (b.dir === 'up' ? -1 : 1);
    if (i < 0 || j < 0 || j >= list.length) return { ok: true };
    const tmp = list[i]; list[i] = list[j]; list[j] = tmp;
    list.forEach((c, k) => { if (c.sort_order !== (k + 1) * 10) tb('Categories').update(c.id, { sort_order: (k + 1) * 10, seq: nextSeq() }); });
    return { ok: true };
  }
  if (is('POST', 'categories', '*', 'merge')) {
    const t = tb('Categories'); const from = t.get(p[1]); const into = t.get(b.into);
    if (!from || !into || from.id === into.id) throw httpError(400, 'Fusion invalide.');
    if (from.kind === 'principale') throw httpError(400, 'Seules les activités libres peuvent être fusionnées.');
    if (into.merged_into) throw httpError(400, 'La cible est elle-même fusionnée.');
    t.update(from.id, { merged_into: into.id, active: 0, updated_at: nowIso(), seq: nextSeq() });
    t.rows.filter(c => c.merged_into === from.id).forEach(c => t.update(c.id, { merged_into: into.id, seq: nextSeq() }));
    const acts = tb('Activites').rows.filter(a => a.category_id === from.id);
    acts.forEach(a => tb('Activites').update(a.id, { category_id: into.id, rev: a.rev + 1, updated_at: nowIso(), updated_by: 'admin', seq: nextSeq() }));
    audit('category', from.id, 'fusion', 'admin', { name: from.name }, { into: into.id, into_name: into.name, activites_modifiees: acts.length });
    return { ok: true };
  }

  /* Enregistrements */
  if (is('GET', 'activities')) {
    const agents = {}; tb('Agents').rows.forEach(a => agents[a.id] = a);
    const auditCount = {}; tb('Journal').rows.forEach(j => auditCount[j.entity_id] = (auditCount[j.entity_id] || 0) + 1);
    const text = (q.q || '').toLowerCase();
    let rows = tb('Activites').rows.filter(a => (!q.agent || a.agent_id === q.agent) && (!q.from || a.date >= q.from) && (!q.to || a.date <= q.to) && (q.deleted === '1' || !a.deleted));
    rows = rows.map(a => {
      const g = agents[a.agent_id] || {}; const cid = canonicalCat(a.category_id); const mid = mainCatOf(a.category_id);
      return Object.assign(plain(a), { first_name: g.first_name || '?', last_name: g.last_name || '?', category_id: cid, main_id: mid, category_name: (tb('Categories').get(cid) || {}).name, main_name: (tb('Categories').get(mid) || {}).name, audit_count: auditCount[a.id] || 0 });
    }).filter(r => (!q.category || r.category_id === q.category || r.main_id === q.category)
      && (!text || String(r.comment || '').toLowerCase().includes(text) || String(r.last_name).toLowerCase().includes(text) || String(r.first_name).toLowerCase().includes(text)));
    rows.sort((a, b) => (b.date + b.start_time).localeCompare(a.date + a.start_time));
    return rows.slice(0, 3000);
  }
  if (is('POST', 'activities')) {
    const agent = tb('Agents').get(b.agent_id); if (!agent) throw httpError(404, 'Agent introuvable');
    let v; try { v = validateActivity(Object.assign({}, b, { id: uuid() })); } catch (e) { throw httpError(400, e.message); }
    const now = nowIso();
    const row = tb('Activites').insert(Object.assign({}, v, { deleted: 0, agent_id: agent.id, rev: 1, created_at: now, updated_at: now, updated_by: 'admin', device_id: null, received_at: now, seq: nextSeq() }));
    audit('activity', v.id, 'create-admin', 'admin', null, v, null, b._note || 'Ajout par le chef de centre');
    return plain(row);
  }
  if (is('PUT', 'activities', '*')) {
    const t = tb('Activites'); const cur = t.get(p[1]); if (!cur) throw httpError(404, 'Activité introuvable');
    const patch = {}; ['date', 'category_id', 'start_time', 'end_time', 'comment', 'deleted'].forEach(k => { if (b[k] !== undefined) patch[k] = b[k]; });
    if (patch.deleted !== undefined) patch.deleted = patch.deleted ? 1 : 0;
    let v; try { v = validateActivity(Object.assign(plain(cur), patch)); } catch (e) { throw httpError(400, e.message); }
    const before = plain(cur);
    t.update(cur.id, { date: v.date, category_id: v.category_id, start_time: v.start_time, end_time: v.end_time, duration_min: v.duration_min, overnight: v.overnight, comment: v.comment, deleted: v.deleted, rev: cur.rev + 1, updated_at: nowIso(), updated_by: 'admin', seq: nextSeq() });
    audit('activity', cur.id, v.deleted && !before.deleted ? 'delete' : (patch.deleted === 0 && before.deleted ? 'restore' : 'correction'), 'admin', before, v, null, b._note || null);
    return plain(cur);
  }
  if (is('GET', 'audit')) {
    const names = {}; tb('Agents').rows.forEach(a => names[a.id] = a.first_name + ' ' + a.last_name);
    let rows = tb('Journal').rows.slice().reverse();
    rows = q.entity_id ? rows.filter(r => r.entity_id === q.entity_id) : rows.slice(0, Math.min(Number(q.limit || 200), 1000));
    return rows.map(r => Object.assign(plain(r), { author_name: r.author.indexOf('agent:') === 0 ? (names[r.author.slice(6)] || r.author) : (r.author === 'admin' ? 'Chef de centre' : r.author) }));
  }

  /* Statistiques */
  if (is('GET', 'report')) return computeReport(q.period || currentMonth(), q.agent || null);
  if (is('GET', 'compare')) {
    const y = q.year || currentMonth().slice(0, 4);
    const months = []; for (let i = 1; i <= 12; i++) months.push(y + '-' + String(i).padStart(2, '0'));
    const reps = months.map(m => computeReport(m, q.agent || null));
    return { year: y, mainCategories: reps[0].mainCategories, months: reps.map(r => ({ month: r.period, label: r.label, totalMin: r.totalMin, count: r.count, byMain: r.byMain })) };
  }
  if (is('GET', 'years')) {
    const ys = {}; tb('Activites').rows.forEach(a => ys[a.date.slice(0, 4)] = 1); ys[currentMonth().slice(0, 4)] = 1;
    return Object.keys(ys).sort().reverse();
  }
  if (is('GET', 'snapshots')) {
    const cm = currentMonth(); const months = {};
    tb('Activites').rows.forEach(a => { const m = a.date.slice(0, 7); if (m < cm) months[m] = 1; });
    return Object.keys(months).sort().reverse().map(m => { const r = computeReport(m); return { month: m, label: r.label, totalMin: r.totalMin, count: r.count }; });
  }

  /* Signalements */
  if (is('GET', 'reports')) {
    const agents = {}; tb('Agents').rows.forEach(a => agents[a.id] = a);
    return tb('Signalements').rows.map(r => {
      const g = agents[r.agent_id] || {}; const a = r.activity_id ? tb('Activites').get(r.activity_id) : null;
      return Object.assign(plain(r), { first_name: g.first_name || '?', last_name: g.last_name || '?', act_date: a ? a.date : null, act_start: a ? a.start_time : null, act_end: a ? a.end_time : null });
    }).sort((a, b) => (a.status === 'ouvert' ? 0 : 1) - (b.status === 'ouvert' ? 0 : 1) || String(b.created_at).localeCompare(String(a.created_at)));
  }
  if (is('PUT', 'reports', '*')) {
    const status = b.status === 'traité' ? 'traité' : 'ouvert';
    tb('Signalements').update(p[1], { status, admin_reply: String(b.admin_reply || '').slice(0, 1000), updated_at: nowIso(), seq: nextSeq() });
    audit('report', p[1], 'reponse', 'admin', null, { status, admin_reply: b.admin_reply });
    return { ok: true };
  }

  /* Réglages */
  if (is('GET', 'settings')) return { centre_name: getMeta('centre_name'), centre_key: getMeta('centre_key'), sheet_url: ss().getUrl() };
  if (is('PUT', 'settings')) {
    const n = cleanName(b.centre_name);
    if (n) { setMeta('centre_name', n); nextSeq(); audit('settings', 'centre_name', 'update', 'admin', null, { centre_name: n }); }
    return { ok: true };
  }
  if (is('POST', 'password')) {
    if (!checkPassword(b.current, getMeta('admin_password'))) throw httpError(401, 'Mot de passe actuel incorrect.');
    if (!b.password || String(b.password).length < 8) throw httpError(400, 'Le nouveau mot de passe doit comporter au moins 8 caractères.');
    setMeta('admin_password', hashPassword(b.password));
    audit('admin', 'password', 'modifie', 'admin', null, null);
    return { ok: true };
  }
  if (is('POST', 'centre-key', 'regenerate')) {
    setMeta('centre_key', randHex(12));
    audit('settings', 'centre_key', 'regenere', 'admin', null, null, null, 'Nouveau QR code : les téléphones doivent rescanner');
    return { ok: true, centre_key: getMeta('centre_key') };
  }
  if (is('GET', 'sync-status')) {
    const agents = {}; tb('Agents').rows.forEach(a => agents[a.id] = a);
    return tb('Synchro').rows.filter(r => agents[r.agent_id]).map(r => Object.assign(plain(r), { first_name: agents[r.agent_id].first_name, last_name: agents[r.agent_id].last_name }))
      .sort((a, b) => String(b.last_sync_at).localeCompare(String(a.last_sync_at)));
  }
  throw httpError(404, 'Route inconnue : ' + method + ' ' + path);
}
