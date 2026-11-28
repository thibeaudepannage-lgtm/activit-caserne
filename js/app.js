/**
 * Application des agents : identification, saisie des activités, historique.
 * Tout fonctionne sans réseau : lecture/écriture dans la base locale du téléphone.
 */
import * as S from './store.js';
import * as Sync from './sync.js';
import { verifyPin, cryptoAvailable, pinRecord } from './crypto.js';
import {
  esc, uuid, todayStr, monthStr, nowTime, addDays, addMonths, monthLabel, dateLong, dateShort, dateFr, ago, hhmm,
  duration, fmtMin, interval, normalizeName, similarity, toast, modal, confirmBox, alertBox, icon, MONTHS, cap,
} from './util.js';

const app = document.getElementById('app');
let cleanup = null;
let installPrompt = null;

/* ------------------------------------------------------------------ */
/* Démarrage                                                           */
/* ------------------------------------------------------------------ */
async function boot() {
  const params = new URLSearchParams(location.search);
  const c = params.get('c');
  if (c) {
    await S.kvSet('centre_key', c);
    history.replaceState(null, '', location.pathname + location.hash);
  }
  const key = await S.kvGet('centre_key');
  S.requestPersistence();
  registerSW();
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; document.querySelectorAll('.install-btn').forEach(b => b.hidden = false); });
  window.addEventListener('hashchange', route);
  Sync.onChange(st => {
    document.querySelectorAll('[data-sync-live]').forEach(el => renderSyncCard(el));
    while (st.notices.length) toast(st.notices.shift(), 'warn', 6000);
  });
  if (key) Sync.startAutoSync();
  route();
}

function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('./sw.js').then(reg => {
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w && w.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller) showUpdateBanner(w);
      });
    });
    setInterval(() => reg.update().catch(() => {}), 30 * 60e3);
  }).catch(e => console.warn('SW', e));
  // Rechargement uniquement lors d'une mise à jour (pas lors de la toute première installation)
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !reloaded) { reloaded = true; location.reload(); } });
}
function showUpdateBanner(worker) {
  const b = document.createElement('div');
  b.className = 'update-banner';
  b.innerHTML = `<span>Nouvelle version disponible</span><button class="btn btn-small btn-light">Mettre à jour</button>`;
  b.querySelector('button').onclick = () => worker.postMessage('skipWaiting');
  document.body.appendChild(b);
}

async function route() {
  if (cleanup) { try { cleanup(); } catch { /* */ } cleanup = null; }
  window.scrollTo(0, 0);
  const h = location.hash.replace(/^#\/?/, '');
  const [path, qs] = h.split('?');
  const parts = path.split('/').filter(Boolean);
  const q = new URLSearchParams(qs || '');
  try {
    if (parts[0] === 'admin') {
      const m = await import('./admin.js');
      cleanup = await m.render(app, parts.slice(1), q);
      return;
    }
    const centre = await S.kvGet('centre_key');
    if (!centre) return viewSetup();
    if (parts[0] === 'pin' && parts[1]) return viewPin(parts[1]);
    const me = await currentAgent();
    if (!me) return parts[0] ? go('') : viewAgents();
    switch (parts[0] || 'home') {
      case 'home': return viewHome(me);
      case 'new': return viewForm(me, null, q);
      case 'edit': return viewForm(me, parts[1], q);
      case 'history': return viewHistory(me, q);
      case 'reports': return viewReports(me);
      default: return viewHome(me);
    }
  } catch (e) {
    console.error(e);
    app.innerHTML = `<div class="screen"><div class="card error-card"><h2>Erreur</h2><p>${esc(e.message)}</p><a class="btn btn-primary" href="#/">Retour</a></div></div>`;
  }
}
export const go = h => { if (location.hash === '#/' + h) route(); else location.hash = '#/' + h; };

async function currentAgent() {
  const cur = await S.kvGet('current_agent');
  if (!cur) return null;
  const a = await S.get('agents', cur);
  if (!a || !a.active) { await S.kvSet('current_agent', null); return null; }
  const k = await S.get('keys', a.id);
  if (!k) { await S.kvSet('current_agent', null); return null; }
  return { ...a, _key: k };
}

function shell({ title, back, body, right = '', cls = '' }) {
  return `<header class="topbar">
      ${back ? `<a class="topbar-btn" href="${back}" aria-label="Retour">${icon('back', 26)}</a>` : '<span class="topbar-logo">' + logoSvg() + '</span>'}
      <h1 class="topbar-title">${esc(title)}</h1>
      <div class="topbar-right">${right}</div>
    </header>
    <main class="screen ${cls}">${body}</main>`;
}
export const logoSvg = () => `<img class="logo-img" src="./img/logo.webp" alt="" width="38" height="38">`;

/* ------------------------------------------------------------------ */
/* Premier lancement : code du centre                                   */
/* ------------------------------------------------------------------ */
function viewSetup() {
  app.innerHTML = shell({
    title: 'Bienvenue', cls: 'hero-screen',
    body: `<div class="hero"><img class="hero-logo" src="./img/logo.webp" alt="Logo des sapeurs-pompiers"><h2>Activités du centre de secours</h2>
      <p>Scannez le <strong>QR code affiché au centre</strong> avec l'appareil photo du téléphone pour configurer l'application.</p></div>
      <form class="card" id="f">
        <label class="lbl" for="code">Ou saisissez le code du centre</label>
        <input id="code" class="input" autocomplete="off" autocapitalize="off" placeholder="Code indiqué sous le QR code" required>
        <button class="btn btn-primary btn-block">Valider</button>
      </form>
      <p class="center muted"><a href="#/admin">Espace chef de centre</a></p>`,
  });
  app.querySelector('#f').onsubmit = async e => {
    e.preventDefault();
    const code = app.querySelector('#code').value.trim().replace(/^.*[?&]c=/, '');
    await S.kvSet('centre_key', code);
    try { await Sync.fetchRefs(); }
    catch (err) {
      if (!err.network) { await S.kvSet('centre_key', null); return toast(err.message, 'error'); }
      await S.kvSet('centre_key', null);
      return alertBox('Connexion nécessaire', '<p>La toute première ouverture nécessite une connexion Internet pour télécharger la liste des agents. Ensuite, l’application fonctionne sans réseau.</p>');
    }
    Sync.startAutoSync();
    go('');
  };
}

/* ------------------------------------------------------------------ */
/* Choix de l'agent                                                    */
/* ------------------------------------------------------------------ */
async function viewAgents() {
  let agents = (await S.all('agents')).filter(a => a.active);
  if (!agents.length) {
    app.innerHTML = shell({ title: 'Agents', body: `<div class="card center"><div class="spinner"></div><p>Téléchargement de la liste des agents…</p></div>` });
    try { await Sync.fetchRefs(); agents = (await S.all('agents')).filter(a => a.active); }
    catch (e) {
      if (e.status === 403) { await S.kvSet('centre_key', null); toast(e.message, 'error', 5000); return viewSetup(); }
      app.innerHTML = shell({ title: 'Agents', body: `<div class="card error-card"><h2>Liste des agents indisponible</h2>
        <p>${e.network ? 'Aucune connexion. La liste des agents doit être téléchargée une première fois avec du réseau (Wi-Fi ou 4G). Elle restera ensuite disponible hors connexion.' : esc(e.message)}</p>
        <button class="btn btn-primary btn-block" id="retry">Réessayer</button></div>
        <p class="center"><a href="#/admin">Espace chef de centre</a></p>` });
      app.querySelector('#retry').onclick = () => route();
      return;
    }
  }
  agents.sort((a, b) => (a.last_name + a.first_name).localeCompare(b.last_name + b.first_name, 'fr'));
  const centre = (await S.kvGet('centre_name')) || 'Centre de secours';
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent) && !navigator.standalone;
  app.innerHTML = shell({
    title: centre, cls: 'hero-screen',
    body: `<div class="hero hero-compact"><img class="hero-logo" src="./img/logo.webp" alt="Logo des sapeurs-pompiers"></div>
      <p class="intro">Sélectionnez votre nom</p>
      ${agents.length > 8 ? `<div class="search">${icon('search', 18)}<input id="q" class="input" placeholder="Rechercher un nom" autocomplete="off"></div>` : ''}
      <div class="agent-list" id="list">${agents.map(a => `
        <a class="agent-item" href="#/pin/${esc(a.id)}" data-n="${esc(normalizeName(a.first_name + ' ' + a.last_name))}">
          <span class="avatar">${esc((a.first_name[0] || '') + (a.last_name[0] || ''))}</span>
          <span class="agent-name"><strong>${esc(a.last_name.toUpperCase())}</strong> ${esc(a.first_name)}<small>${esc(a.grade || '')}</small></span>
          ${icon('right')}
        </a>`).join('')}</div>
      <button class="btn btn-secondary btn-block install-btn" hidden>${icon('plus')} Installer l'application sur ce téléphone</button>
      ${isIos ? `<p class="hint">Sur iPhone : touchez <strong>Partager</strong> puis <strong>« Sur l’écran d’accueil »</strong> pour installer l’application.</p>` : ''}
      <div class="sync-mini" data-sync-live></div>
      <p class="center"><a class="link-admin" href="#/admin">${icon('lock', 16)} Espace chef de centre</a></p>`,
  });
  bindInstall();
  renderSyncCard(app.querySelector('[data-sync-live]'));
  const q = app.querySelector('#q');
  if (q) q.oninput = () => { const v = normalizeName(q.value); app.querySelectorAll('.agent-item').forEach(el => el.hidden = !el.dataset.n.includes(v)); };
}
function bindInstall() {
  app.querySelectorAll('.install-btn').forEach(b => {
    b.hidden = !installPrompt;
    b.onclick = async () => { if (!installPrompt) return; installPrompt.prompt(); await installPrompt.userChoice; installPrompt = null; b.hidden = true; };
  });
}

/* ------------------------------------------------------------------ */
/* Code PIN                                                            */
/* ------------------------------------------------------------------ */
async function viewPin(agentId) {
  const agent = await S.get('agents', agentId);
  if (!agent) return go('');
  if (!cryptoAvailable()) {
    app.innerHTML = shell({ title: 'Erreur', back: '#/', body: `<div class="card error-card"><p>L'application doit être ouverte via une adresse sécurisée (https://). Utilisez le QR code du centre.</p></div>` });
    return;
  }
  let pin = '';
  let busy = false;
  app.innerHTML = shell({
    title: 'Identification', back: '#/', cls: 'hero-screen',
    body: `<div class="pin-head"><span class="avatar avatar-lg">${esc(agent.first_name[0] + agent.last_name[0])}</span>
        <h2>${esc(agent.first_name)} ${esc(agent.last_name.toUpperCase())}</h2><p>Saisissez votre code PIN personnel</p></div>
      <div class="pin-dots" id="dots"></div>
      <p class="pin-msg" id="msg"></p>
      <div class="pinpad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button type="button" data-k="${n}">${n}</button>`).join('')}
        <button type="button" data-k="del" aria-label="Effacer">⌫</button><button type="button" data-k="0">0</button>
        <button type="button" data-k="ok" class="ok" aria-label="Valider">${icon('check', 28)}</button></div>
      <p class="hint center">Code oublié ? Le chef de centre peut le réinitialiser.</p>`,
  });
  const dots = app.querySelector('#dots'); const msg = app.querySelector('#msg');
  const draw = () => { dots.innerHTML = Array.from({ length: Math.max(4, pin.length) }, (_, i) => `<span class="${i < pin.length ? 'on' : ''}"></span>`).join(''); };
  draw();
  const lockKey = `pinlock:${agentId}`;
  async function attempt(final) {
    if (busy || pin.length < 4) return;
    const lock = (await S.kvGet(lockKey)) || { fails: 0, until: 0 };
    if (lock.until > Date.now()) { msg.textContent = `Trop d'essais. Patientez ${Math.ceil((lock.until - Date.now()) / 1000)} s.`; return; }
    busy = true;
    const tried = pin;
    const key = await verifyPin(agent, tried);
    busy = false;
    if (key) {
      await S.kvSet(lockKey, { fails: 0, until: 0 });
      await Sync.registerAgentKey(agent.id, key);
      await S.kvSet('current_agent', agent.id);
      Sync.syncNow();
      go('home');
      return;
    }
    if (!agent.pin_hash) { msg.textContent = "Aucun code PIN défini : contactez le chef de centre."; return; }
    if (final || tried.length >= 6) {
      lock.fails++;
      if (lock.fails >= 5) lock.until = Date.now() + 60e3 * (lock.fails - 4);
      await S.kvSet(lockKey, lock);
      msg.textContent = 'Code incorrect.';
      dots.classList.add('shake'); setTimeout(() => dots.classList.remove('shake'), 400);
      pin = ''; draw();
    }
  }
  app.querySelector('.pinpad').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    const k = b.dataset.k; msg.textContent = '';
    if (k === 'del') pin = pin.slice(0, -1);
    else if (k === 'ok') return attempt(true);
    else if (pin.length < 6) pin += k;
    draw();
    if (pin.length >= 4) attempt(false);
  };
  const onKey = e => {
    if (/^\d$/.test(e.key) && pin.length < 6) { pin += e.key; draw(); if (pin.length >= 4) attempt(false); }
    else if (e.key === 'Backspace') { pin = pin.slice(0, -1); draw(); }
    else if (e.key === 'Enter') attempt(true);
  };
  document.addEventListener('keydown', onKey);
  cleanup = () => document.removeEventListener('keydown', onKey);
}

/* ------------------------------------------------------------------ */
/* Accueil de l'agent                                                  */
/* ------------------------------------------------------------------ */
async function myActivities(agentId) {
  return (await S.byIndex('activities', 'agent', agentId)).filter(a => !a.deleted);
}

async function renderSyncCard(el) {
  if (!el) return;
  const st = Sync.state;
  const agentId = el.dataset.agent || null;
  const pending = await Sync.pendingCount(agentId);
  const keys = await S.all('keys');
  const mine = agentId ? keys.find(k => k.agent_id === agentId) : null;
  const errored = agentId ? (await S.byIndex('activities', 'agent', agentId)).filter(a => a._status === 'error').length : 0;
  let cls = 'ok', label = 'Synchronisé', ic = 'cloud';
  if (st.running) { cls = 'run'; label = 'Synchronisation en cours…'; ic = 'sync'; }
  else if (mine && mine.invalid) { cls = 'err'; label = 'Identification à renouveler'; ic = 'alert'; }
  else if (!st.online) { cls = 'off'; label = 'Hors connexion'; ic = 'cloudoff'; }
  else if (pending) { cls = 'wait'; label = 'Envoi en attente'; ic = 'sync'; }
  if (el.classList.contains('sync-mini')) {
    el.innerHTML = `<span class="dot dot-${cls}"></span> ${esc(label)} · dernière synchro ${esc(ago(st.lastSync))}`;
    return;
  }
  el.innerHTML = `<div class="sync-card sync-${cls}">
      <div class="sync-ic ${st.running ? 'spin' : ''}">${icon(ic, 26)}</div>
      <div class="sync-txt"><strong>${esc(label)}</strong>
        <span>${pending ? `<b>${pending}</b> activité${pending > 1 ? 's' : ''} en attente d'envoi` : 'Toutes vos activités sont envoyées'}</span>
        <small>Dernière synchronisation : ${esc(ago(st.lastSync))}</small>
        ${errored ? `<small class="txt-err">${errored} activité(s) refusée(s) : à corriger dans l'historique</small>` : ''}
        ${mine && mine.invalid ? `<small class="txt-err">${esc(mine.error || '')}</small>` : ''}
      </div>
      <button class="btn-icon" data-act="sync" aria-label="Synchroniser maintenant" ${st.running ? 'disabled' : ''}>${icon('sync')}</button>
    </div>`;
  el.querySelector('[data-act=sync]').onclick = async () => {
    if (mine && mine.invalid) { await S.kvSet('current_agent', null); return go('pin/' + agentId); }
    const r = await Sync.syncNow();
    if (r.lastError) toast(r.online ? r.lastError : 'Pas de réseau : vos activités restent enregistrées sur le téléphone et seront envoyées automatiquement.', r.online ? 'error' : 'warn', 4500);
    else toast('Synchronisation réussie', 'success');
  };
}

async function viewHome(me) {
  const acts = await myActivities(me.id);
  const m = monthStr();
  const monthMin = acts.filter(a => a.date.startsWith(m)).reduce((s, a) => s + a.duration_min, 0);
  const todayMin = acts.filter(a => a.date === todayStr()).reduce((s, a) => s + a.duration_min, 0);
  const reports = await S.byIndex('reports', 'agent', me.id);
  const unreadReplies = reports.filter(r => r.admin_reply && !r._seen).length;
  app.innerHTML = shell({
    title: (await S.kvGet('centre_name')) || 'Centre de secours',
    right: `<button class="topbar-btn" id="logout" aria-label="Changer d'agent">${icon('logout')}</button>`,
    body: `<section class="welcome">
        <span class="avatar avatar-lg">${esc(me.first_name[0] + me.last_name[0])}</span>
        <div><h2>${esc(me.first_name)} ${esc(me.last_name.toUpperCase())}</h2><p>${esc(dateLong(todayStr()))}</p></div>
      </section>
      <div class="stats-row">
        <div class="stat"><span>Ce mois-ci</span><strong>${fmtMin(monthMin)}</strong><small>${esc(monthLabel(m))}</small></div>
        <div class="stat"><span>Aujourd'hui</span><strong>${fmtMin(todayMin)}</strong><small>${acts.filter(a => a.date === todayStr()).length} activité(s)</small></div>
      </div>
      <a class="bigbtn bigbtn-primary" href="#/new">${icon('plus', 34)}<span>NOUVELLE ACTIVITÉ</span></a>
      <a class="bigbtn bigbtn-dark" href="#/history">${icon('list', 30)}<span>MON HISTORIQUE</span></a>
      <div data-sync-live data-agent="${esc(me.id)}"></div>
      <div class="menu-links">
        <a href="#/reports">${icon('flag', 20)} Signaler un oubli ou une erreur${unreadReplies ? ` <span class="badge">${unreadReplies}</span>` : ''}</a>
        <button id="chpin">${icon('lock', 20)} Changer mon code PIN</button>
        <button class="install-btn" hidden>${icon('plus', 20)} Installer l'application</button>
      </div>`,
  });
  bindInstall();
  renderSyncCard(app.querySelector('[data-sync-live]'));
  app.querySelector('#logout').onclick = async () => {
    const pending = await Sync.pendingCount(me.id);
    const ok = await confirmBox("Changer d'agent", `<p>Vous allez quitter votre espace.${pending ? ` <br><strong>${pending} activité(s) en attente</strong> resteront sur ce téléphone et seront envoyées automatiquement dès le retour du réseau.` : ''}</p>`, 'Quitter');
    if (ok) { await S.kvSet('current_agent', null); go(''); }
  };
  app.querySelector('#chpin').onclick = () => changePinDialog(me);
}

async function changePinDialog(me) {
  const v = await modal({
    title: 'Changer mon code PIN',
    body: `<p class="muted">Une connexion Internet est nécessaire.</p>
      <label class="lbl">Nouveau code (4 à 6 chiffres)</label><input class="input" id="p1" inputmode="numeric" type="password" maxlength="6" autocomplete="new-password">
      <label class="lbl">Confirmer le code</label><input class="input" id="p2" inputmode="numeric" type="password" maxlength="6" autocomplete="new-password">`,
    buttons: [{ label: 'Annuler', value: null }, {
      label: 'Enregistrer', cls: 'btn-primary', value: w => w.querySelector('#p1').value,
      validate: w => {
        const a = w.querySelector('#p1').value, b = w.querySelector('#p2').value;
        if (!/^\d{4,6}$/.test(a)) { toast('Le code doit comporter 4 à 6 chiffres', 'error'); return false; }
        if (a !== b) { toast('Les deux codes ne correspondent pas', 'error'); return false; }
        return true;
      },
    }],
  });
  if (!v) return;
  try {
    const r = await Sync.changePin(me.id, me._key.key, await pinRecord(v));
    await S.put('agents', r.agent);
    const key = await verifyPin(r.agent, v);
    await Sync.registerAgentKey(me.id, key);
    toast('Code PIN modifié', 'success');
  } catch (e) { toast(e.network ? 'Pas de connexion : réessayez lorsque le réseau sera disponible.' : e.message, 'error', 5000); }
}

/* ------------------------------------------------------------------ */
/* Saisie / modification des activités                                 */
/* ------------------------------------------------------------------ */
async function usableCategories() {
  const cats = (await S.all('categories')).filter(c => c.active && !c.merged_into);
  const main = cats.filter(c => c.kind === 'principale').sort((a, b) => a.sort_order - b.sort_order);
  const free = cats.filter(c => c.kind !== 'principale').sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  return { main, free, all: cats };
}
async function catById(id) {
  let c = await S.get('categories', id), g = 0;
  while (c && c.merged_into && g++ < 10) c = await S.get('categories', c.merged_into);
  return c;
}

async function viewForm(me, editId, q) {
  let editing = null;
  if (editId) {
    editing = await S.get('activities', editId);
    if (!editing || editing.agent_id !== me.id) { toast('Activité introuvable', 'error'); return go('history'); }
  }
  let cats = await usableCategories();
  const st = {
    date: editing ? editing.date : (q.get('date') || todayStr()),
    lines: editing ? [{ k: uuid(), category_id: (await catById(editing.category_id))?.id || editing.category_id, start: editing.start_time, end: editing.end_time, comment: editing.comment || '', showComment: !!editing.comment }] : [],
  };
  const nameOf = id => cats.all.find(c => c.id === id)?.name || '(activité)';

  app.innerHTML = shell({
    title: editing ? "Modifier l'activité" : 'Nouvelle activité', back: editing ? '#/history?m=' + editing.date.slice(0, 7) : '#/home',
    cls: 'with-footer',
    body: `<section class="card form-head">
        <div class="field-row"><span class="lbl">Agent</span><strong>${esc(me.first_name)} ${esc(me.last_name.toUpperCase())}</strong></div>
        <label class="lbl" for="date">Date</label>
        <div class="date-row">
          <input type="date" id="date" class="input" value="${st.date}" max="${addDays(todayStr(), 1)}" required>
          <button type="button" class="chip-sm" data-d="0">Aujourd'hui</button><button type="button" class="chip-sm" data-d="-1">Hier</button>
        </div>
        ${editing && editing.updated_by === 'admin' ? `<p class="hint">${icon('edit', 14)} Activité corrigée par le chef de centre.</p>` : ''}
      </section>
      <h3 class="step">${editing ? 'Activité' : '1. Sélectionnez une ou plusieurs activités'}</h3>
      <div id="chips"></div>
      <h3 class="step" id="step2">${editing ? 'Horaires' : '2. Indiquez les horaires de chaque activité'}</h3>
      <div id="lines"></div>
      ${editing ? `<button type="button" class="btn btn-danger-outline btn-block" id="del">${icon('trash', 18)} Supprimer cette activité</button>` : ''}`,
  });
  const footer = document.createElement('div');
  footer.className = 'footer-bar';
  footer.innerHTML = `<div class="total"><span>Total</span><strong id="total">0 h</strong></div><button class="btn btn-primary btn-validate" id="save">${icon('check')} VALIDER</button>`;
  app.appendChild(footer);

  const $chips = app.querySelector('#chips'), $lines = app.querySelector('#lines');

  function renderChips() {
    const sel = new Set(st.lines.map(l => l.category_id));
    const chip = c => `<button type="button" class="chip ${sel.has(c.id) ? 'on' : ''}" data-cat="${esc(c.id)}">${sel.has(c.id) ? icon('check', 16) : ''}${esc(c.name)}${c._pending ? ' <small>(nouvelle)</small>' : ''}</button>`;
    $chips.innerHTML = `<div class="chips">${cats.main.map(chip).join('')}</div>
      ${cats.free.length ? `<details class="free-cats" ${cats.free.some(c => sel.has(c.id)) || cats.free.length <= 6 ? 'open' : ''}><summary>Autres activités (${cats.free.length})</summary>
        ${cats.free.length > 10 ? `<input class="input input-sm" id="fq" placeholder="Filtrer…">` : ''}
        <div class="chips">${cats.free.map(chip).join('')}</div></details>` : ''}
      <button type="button" class="btn btn-outline btn-block" id="addcat">${icon('plus')} AJOUTER UNE ACTIVITÉ</button>`;
    const fq = $chips.querySelector('#fq');
    if (fq) fq.oninput = () => { const v = normalizeName(fq.value); $chips.querySelectorAll('.free-cats .chip').forEach(b => b.hidden = !normalizeName(b.textContent).includes(v)); };
    $chips.querySelector('#addcat').onclick = addCategoryDialog;
  }
  $chips.addEventListener('click', e => {
    const b = e.target.closest('[data-cat]'); if (!b) return;
    const id = b.dataset.cat;
    if (editing) { st.lines[0].category_id = id; }
    else if (st.lines.some(l => l.category_id === id)) st.lines = st.lines.filter(l => l.category_id !== id);
    else addLine(id);
    renderChips(); renderLines();
  });

  async function defaultStart() {
    const last = st.lines.filter(l => l.end).at(-1);
    if (last) return last.end;
    if (st.lines.length) return '';
    const sameDay = (await myActivities(me.id)).filter(a => a.date === st.date).sort((a, b) => a.end_time.localeCompare(b.end_time));
    return sameDay.length && !sameDay.at(-1).overnight ? sameDay.at(-1).end_time : '';
  }
  let pendingStart = '';
  defaultStart().then(v => { pendingStart = v; });
  function addLine(category_id, after) {
    const prevEnd = st.lines.filter(l => l.end).at(-1)?.end;
    const line = { k: uuid(), category_id, start: prevEnd || (st.lines.length ? '' : pendingStart), end: '', comment: '', showComment: false };
    if (after !== undefined) st.lines.splice(after + 1, 0, line); else st.lines.push(line);
  }

  function lineDur(l) { return duration(l.start, l.end); }
  function lineInfo(l) {
    const d = lineDur(l);
    if (!l.start || !l.end) return '<span class="dur dur-empty">Durée : —</span>';
    if (!d) return `<span class="dur dur-err">${icon('alert', 14)} Fin = début</span>`;
    return `<span class="dur ${d.overnight ? 'dur-night' : ''}">${fmtMin(d.min)}${d.overnight ? ' · après minuit' : ''}</span>`;
  }
  function renderLines() {
    app.querySelector('#step2').hidden = !st.lines.length;
    $lines.innerHTML = st.lines.length ? st.lines.map((l, i) => `
      <div class="line card" data-k="${l.k}">
        <div class="line-head"><strong>${esc(nameOf(l.category_id))}</strong>
          ${!editing ? `<button type="button" class="btn-icon sm" data-act="rm" aria-label="Retirer">${icon('x', 18)}</button>` : ''}</div>
        <div class="times">
          <label><span>Début</span><input type="time" class="input" data-f="start" value="${l.start}" step="300"></label>
          <span class="arrow">→</span>
          <label><span>Fin</span><input type="time" class="input" data-f="end" value="${l.end}" step="300"></label>
        </div>
        <div class="line-foot">
          <span data-info>${lineInfo(l)}</span>
          <span class="line-tools">
            <button type="button" class="link" data-act="now">Fin = maintenant</button>
            <button type="button" class="link" data-act="cm">${icon('msg', 14)} Commentaire</button>
            ${!editing ? `<button type="button" class="link" data-act="dup" title="Ajouter un autre créneau pour cette activité">+ créneau</button>` : ''}
          </span>
        </div>
        <textarea class="input comment" data-f="comment" rows="2" maxlength="500" placeholder="Commentaire (facultatif)" ${l.showComment ? '' : 'hidden'}>${esc(l.comment)}</textarea>
      </div>`).join('')
      : `<p class="empty">Touchez une ou plusieurs activités ci-dessus.<br>Vous pourrez ensuite renseigner les horaires de chacune.</p>`;
    updateTotal();
  }
  function updateTotal() {
    const t = st.lines.reduce((s, l) => s + (lineDur(l)?.min || 0), 0);
    footer.querySelector('#total').textContent = fmtMin(t);
  }
  const lineOf = el => st.lines.find(l => l.k === el.closest('[data-k]').dataset.k);
  $lines.addEventListener('input', e => {
    const f = e.target.dataset.f; if (!f) return;
    const l = lineOf(e.target); l[f] = e.target.value;
    if (f !== 'comment') {
      e.target.closest('.line').querySelector('[data-info]').innerHTML = lineInfo(l);
      if (f === 'end') {   // propose l'heure de début de la ligne suivante
        const i = st.lines.indexOf(l), nx = st.lines[i + 1];
        if (nx && !nx.start && l.end) { nx.start = l.end; const inp = $lines.querySelector(`[data-k="${nx.k}"] [data-f=start]`); if (inp) inp.value = l.end; }
      }
      updateTotal();
    }
  });
  $lines.addEventListener('click', e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const l = lineOf(b); const i = st.lines.indexOf(l);
    if (b.dataset.act === 'rm') { st.lines.splice(i, 1); renderChips(); renderLines(); }
    if (b.dataset.act === 'dup') { addLine(l.category_id, i); st.lines[i + 1].start = l.end || ''; renderLines(); }
    if (b.dataset.act === 'cm') { l.showComment = !l.showComment; const t = b.closest('.line').querySelector('textarea'); t.hidden = !l.showComment; if (!t.hidden) t.focus(); }
    if (b.dataset.act === 'now') { l.end = nowTime(); b.closest('.line').querySelector('[data-f=end]').value = l.end; b.closest('.line').querySelector('[data-info]').innerHTML = lineInfo(l); updateTotal(); }
  });
  app.querySelector('#date').onchange = e => { st.date = e.target.value; };
  app.querySelectorAll('[data-d]').forEach(b => b.onclick = () => { st.date = addDays(todayStr(), Number(b.dataset.d)); app.querySelector('#date').value = st.date; });

  /* Ajout libre d'une activité (disponible ensuite pour tous les agents) */
  async function addCategoryDialog() {
    const mains = cats.main;
    const res = await modal({
      title: 'Ajouter une activité',
      body: `<label class="lbl">Nom de l'activité</label>
        <input class="input" id="nm" maxlength="60" placeholder="Ex. : Vérification ARI" autocomplete="off">
        <div id="sim"></div>
        <label class="lbl">Rattachée à la catégorie</label>
        <select class="input" id="par">${mains.map(m => `<option value="${esc(m.id)}" ${m.id === 'cat-autre' ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>
        <p class="hint">La nouvelle activité sera disponible pour tous les agents.</p>`,
      buttons: [{ label: 'Annuler', value: null }, { label: 'Ajouter', cls: 'btn-primary', value: w => ({ name: w.querySelector('#nm').value.trim(), parent: w.querySelector('#par').value }), validate: w => !!w.querySelector('#nm').value.trim() || (toast('Saisissez un nom', 'error'), false) }],
      onMount: (w, close) => {
        const nm = w.querySelector('#nm'), sim = w.querySelector('#sim');
        nm.oninput = () => {
          const v = nm.value.trim();
          const list = v.length < 3 ? [] : cats.all.map(c => ({ c, s: similarity(v, c.name) })).filter(x => x.s >= 0.7).sort((a, b) => b.s - a.s).slice(0, 4);
          sim.innerHTML = list.length ? `<div class="similar"><p>${icon('alert', 14)} Activités existantes proches :</p>${list.map(x => `<button type="button" class="chip" data-use="${esc(x.c.id)}">${esc(x.c.name)}</button>`).join('')}<p class="hint">Touchez-en une pour l’utiliser plutôt que de créer un doublon.</p></div>` : '';
        };
        sim.onclick = e => { const b = e.target.closest('[data-use]'); if (b) close({ use: b.dataset.use }); };
      },
    });
    if (!res) return;
    let id = res.use;
    if (!id) {
      const exact = cats.all.find(c => normalizeName(c.name) === normalizeName(res.name));
      if (exact) { id = exact.id; toast(`« ${exact.name} » existe déjà : elle a été sélectionnée.`, 'info', 4000); }
      else {
        id = uuid();
        await S.put('categories', {
          id, name: res.name.replace(/\s+/g, ' ').slice(0, 60), kind: 'libre', parent_id: res.parent, sort_order: 1000, active: 1, merged_into: null,
          created_by: `agent:${me.id}`, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), _pending: true,
        });
        cats = await usableCategories();
        toast('Activité ajoutée', 'success');
        Sync.syncNow();
      }
    }
    if (editing) st.lines[0].category_id = id;
    else if (!st.lines.some(l => l.category_id === id)) addLine(id);
    renderChips(); renderLines();
  }

  /* Contrôles avant enregistrement */
  async function validate() {
    if (!st.date) { toast('Indiquez la date', 'error'); return false; }
    if (!st.lines.length) { toast('Sélectionnez au moins une activité', 'error'); return false; }
    for (const l of st.lines) {
      if (!l.start || !l.end) { toast(`Indiquez l'heure de début et de fin : ${nameOf(l.category_id)}`, 'error'); return false; }
      if (!lineDur(l)) { toast(`L'heure de fin doit être différente de l'heure de début : ${nameOf(l.category_id)}`, 'error'); return false; }
    }
    const warnings = [];
    const night = st.lines.filter(l => lineDur(l).overnight);
    if (night.length) warnings.push(`<li><strong>Passage après minuit</strong> : ${night.map(l => `${esc(nameOf(l.category_id))} (${hhmm(l.start)} → ${hhmm(l.end)} le lendemain, ${fmtMin(lineDur(l).min)})`).join(', ')}</li>`);
    const long = st.lines.filter(l => lineDur(l).min > 12 * 60);
    if (long.length) warnings.push(`<li><strong>Durée inhabituelle (plus de 12 h)</strong> : ${long.map(l => esc(nameOf(l.category_id))).join(', ')}</li>`);
    if (st.date > todayStr()) warnings.push('<li><strong>Date dans le futur</strong></li>');
    if (st.date < addDays(todayStr(), -62)) warnings.push(`<li><strong>Date ancienne</strong> (${dateFr(st.date)})</li>`);
    // Chevauchements : entre les lignes saisies et avec les activités déjà enregistrées
    const mine = (await myActivities(me.id)).filter(a => a.id !== editId && a.date >= addDays(st.date, -1) && a.date <= addDays(st.date, 1));
    const iv = st.lines.map(l => ({ label: `${nameOf(l.category_id)} ${hhmm(l.start)}–${hhmm(l.end)}`, r: interval(st.date, l.start, l.end) }));
    const ex = await Promise.all(mine.map(async a => ({ label: `${(await catById(a.category_id))?.name || ''} ${hhmm(a.start_time)}–${hhmm(a.end_time)} (déjà enregistrée le ${dateFr(a.date)})`, r: interval(a.date, a.start_time, a.end_time) })));
    const ov = [];
    const hit = (x, y) => x.r[0] < y.r[1] && y.r[0] < x.r[1];
    for (let i = 0; i < iv.length; i++) {
      for (let j = i + 1; j < iv.length; j++) if (hit(iv[i], iv[j])) ov.push(`${esc(iv[i].label)} ⟷ ${esc(iv[j].label)}`);
      for (const e of ex) if (hit(iv[i], e)) ov.push(`${esc(iv[i].label)} ⟷ ${esc(e.label)}`);
    }
    if (ov.length) warnings.unshift(`<li><strong>Horaires qui se chevauchent</strong> (risque de double comptabilisation) :<ul>${ov.map(o => `<li>${o}</li>`).join('')}</ul></li>`);
    if (warnings.length) {
      return confirmBox('Vérifiez vos horaires', `<ul class="warn-list">${warnings.join('')}</ul><p>Voulez-vous corriger ou enregistrer quand même ?</p>`, 'Enregistrer quand même', 'Corriger');
    }
    return true;
  }

  footer.querySelector('#save').onclick = async () => {
    const btn = footer.querySelector('#save');
    if (btn.disabled) return;
    if (!(await validate())) return;
    btn.disabled = true;
    const now = new Date().toISOString();
    try {
      if (editing) {
        const l = st.lines[0]; const d = lineDur(l);
        await S.update('activities', editing.id, cur => ({
          ...cur, date: st.date, category_id: l.category_id, start_time: l.start, end_time: l.end, duration_min: d.min, overnight: d.overnight ? 1 : 0,
          comment: l.comment.trim(), updated_at: now, _status: 'local', _lv: (cur._lv || 0) + 1, _error: null,
        }));
        toast('Modification enregistrée sur le téléphone', 'success');
      } else {
        const batch = uuid();
        await S.putMany('activities', st.lines.map(l => {
          const d = lineDur(l);
          return {
            id: uuid(), batch_id: batch, agent_id: me.id, date: st.date, category_id: l.category_id, start_time: l.start, end_time: l.end,
            duration_min: d.min, overnight: d.overnight ? 1 : 0, comment: l.comment.trim(), deleted: 0, rev: 0,
            created_at: now, updated_at: now, _status: 'local', _lv: 1,
          };
        }));
        toast(`${st.lines.length} activité${st.lines.length > 1 ? 's' : ''} enregistrée${st.lines.length > 1 ? 's' : ''}`, 'success');
      }
      Sync.syncNow();
      go(editing ? 'history?m=' + st.date.slice(0, 7) : 'home');
    } catch (e) { btn.disabled = false; alertBox('Enregistrement impossible', `<p>${esc(e.message)}</p>`); }
  };

  const del = app.querySelector('#del');
  if (del) del.onclick = async () => {
    if (!(await confirmBox('Supprimer cette activité ?', '<p>La suppression sera transmise au chef de centre (elle reste tracée).</p>', 'Supprimer', 'Annuler', true))) return;
    await S.update('activities', editing.id, cur => ({ ...cur, deleted: 1, updated_at: new Date().toISOString(), _status: 'local', _lv: (cur._lv || 0) + 1 }));
    Sync.syncNow();
    toast('Activité supprimée', 'success');
    go('history?m=' + editing.date.slice(0, 7));
  };

  if (!editing && q.get('cat')) addLine(q.get('cat'));
  renderChips(); renderLines();
}

/* ------------------------------------------------------------------ */
/* Mon historique : mois par mois                                      */
/* ------------------------------------------------------------------ */
const STATUS = {
  local: ['st-local', 'Enregistrée localement'],
  pending: ['st-wait', 'En attente de synchronisation'],
  synced: ['st-ok', 'Synchronisée'],
  error: ['st-err', 'Refusée'],
};

async function viewHistory(me, q) {
  let m = q.get('m') || monthStr();
  let mode = q.get('mode') === 'year' ? 'year' : 'month';
  const catsAll = await S.all('categories');
  const cmap = new Map(catsAll.map(c => [c.id, c]));
  const canon = id => { let c = cmap.get(id), g = 0; while (c && c.merged_into && g++ < 10) c = cmap.get(c.merged_into); return c; };
  const mainOf = id => { const c = canon(id); if (!c) return cmap.get('cat-autre'); if (c.kind === 'principale') return c; const p = canon(c.parent_id); return p && p.kind === 'principale' ? p : cmap.get('cat-autre'); };
  const mains = catsAll.filter(c => c.kind === 'principale' && !c.merged_into).sort((a, b) => a.sort_order - b.sort_order);

  app.innerHTML = shell({ title: 'Mon historique', back: '#/home', body: '<div id="hv"></div>' });
  const $v = app.querySelector('#hv');

  async function draw() {
    const all = await myActivities(me.id);
    const y = m.slice(0, 4);
    const nav = mode === 'month'
      ? `<div class="month-nav"><button class="btn-icon" data-nav="-1" aria-label="Mois précédent">${icon('left', 28)}</button>
          <button class="month-label" id="pick">${esc(monthLabel(m))} ${icon('down', 16)}</button>
          <button class="btn-icon" data-nav="1" aria-label="Mois suivant" ${m >= monthStr() ? 'disabled' : ''}>${icon('right', 28)}</button></div>`
      : `<div class="month-nav"><button class="btn-icon" data-nav="-12" aria-label="Année précédente">${icon('left', 28)}</button>
          <span class="month-label">Année ${y}</span>
          <button class="btn-icon" data-nav="12" aria-label="Année suivante" ${y >= monthStr().slice(0, 4) ? 'disabled' : ''}>${icon('right', 28)}</button></div>`;
    const seg = `<div class="seg"><button class="${mode === 'month' ? 'on' : ''}" data-mode="month">Mois</button><button class="${mode === 'year' ? 'on' : ''}" data-mode="year">Année</button></div>`;
    const list = all.filter(a => mode === 'month' ? a.date.startsWith(m) : a.date.startsWith(y));
    const total = list.reduce((s, a) => s + a.duration_min, 0);
    const pend = list.filter(a => a._status !== 'synced').length;
    const byMain = new Map(mains.map(c => [c.id, { c, min: 0, sub: new Map() }]));
    for (const a of list) {
      const mc = mainOf(a.category_id); if (!mc) continue;
      if (!byMain.has(mc.id)) byMain.set(mc.id, { c: mc, min: 0, sub: new Map() });
      const e = byMain.get(mc.id); e.min += a.duration_min;
      const ac = canon(a.category_id);
      if (ac && ac.id !== mc.id) e.sub.set(ac.name, (e.sub.get(ac.name) || 0) + a.duration_min);
    }
    const max = Math.max(1, ...[...byMain.values()].map(x => x.min));
    const breakdown = `<section class="card"><h3 class="card-title">Détail par catégorie</h3>
      ${[...byMain.values()].map(x => `<div class="bar-row ${x.min ? '' : 'zero'}"><div class="bar-lbl"><span>${esc(x.c.name)}</span><strong>${fmtMin(x.min)}</strong></div>
        <div class="bar"><i style="width:${(x.min / max * 100).toFixed(1)}%"></i></div>
        ${x.sub.size ? `<div class="bar-sub">${[...x.sub].map(([n, v]) => `<span>${esc(n)} : ${fmtMin(v)}</span>`).join('')}</div>` : ''}</div>`).join('')}
      </section>`;
    const summary = `<section class="summary">
        <div><span>Total ${mode === 'month' ? 'du mois' : "de l'année"}</span><strong>${fmtMin(total)}</strong></div>
        <div><span>Activités</span><strong>${list.length}</strong></div>
        <div class="${pend ? 'warn' : 'okc'}"><span>${pend ? 'En attente' : 'Synchronisation'}</span><strong>${pend ? pend : icon('check', 26)}</strong></div>
      </section>
      ${pend ? `<p class="notice">${icon('sync', 16)} ${pend} activité(s) pas encore reçue(s) par le serveur. Elles sont en sécurité sur ce téléphone et seront envoyées automatiquement.</p>` : ''}`;

    let detail = '';
    if (mode === 'year') {
      const months = Array.from({ length: 12 }, (_, i) => `${y}-${String(i + 1).padStart(2, '0')}`);
      const vals = months.map(mm => list.filter(a => a.date.startsWith(mm)).reduce((s, a) => s + a.duration_min, 0));
      const mx = Math.max(1, ...vals);
      detail = `<section class="card"><h3 class="card-title">Heures par mois</h3>
        ${months.map((mm, i) => `<button class="bar-row as-link" data-month="${mm}"><div class="bar-lbl"><span>${cap(MONTHS[i])}</span><strong>${fmtMin(vals[i])}</strong></div><div class="bar"><i style="width:${(vals[i] / mx * 100).toFixed(1)}%"></i></div></button>`).join('')}</section>`;
    } else {
      const days = [...new Set(list.map(a => a.date))].sort().reverse();
      detail = days.length ? days.map(d => {
        const items = list.filter(a => a.date === d).sort((a, b) => a.start_time.localeCompare(b.start_time));
        return `<section class="day"><h4><span>${esc(dateShort(d))}</span><span>${fmtMin(items.reduce((s, a) => s + a.duration_min, 0))}</span></h4>
          ${items.map(a => {
            const [cls, lbl] = STATUS[a._status] || STATUS.local;
            const c = canon(a.category_id); const mc = mainOf(a.category_id);
            return `<a class="act" href="#/edit/${esc(a.id)}">
              <div class="act-main"><strong>${esc(c?.name || '?')}</strong>${mc && c && mc.id !== c.id ? `<small>${esc(mc.name)}</small>` : ''}
                <span class="act-time">${hhmm(a.start_time)} → ${hhmm(a.end_time)}${a.overnight ? ' <em>(+1 j)</em>' : ''}</span>
                ${a.comment ? `<span class="act-cm">« ${esc(a.comment)} »</span>` : ''}
                <span class="status ${cls}">${lbl}${a._status === 'error' && a._error ? ' : ' + esc(a._error) : ''}</span>
                ${a.updated_by === 'admin' ? '<span class="status st-admin">Corrigée par le chef de centre</span>' : ''}</div>
              <div class="act-dur">${fmtMin(a.duration_min)}</div></a>`;
          }).join('')}</section>`;
      }).join('') : `<p class="empty">Aucune activité enregistrée pour ${esc(monthLabel(m))}.</p>`;
    }
    $v.innerHTML = `${seg}${nav}${summary}${breakdown}${detail}
      <div class="actions-col">
        ${mode === 'month' ? `<a class="btn btn-secondary btn-block" href="#/new">${icon('plus')} Ajouter une activité</a>` : ''}
        <a class="btn btn-outline btn-block" href="#/reports?new=1">${icon('flag')} Signaler une activité manquante ou une erreur</a>
      </div>`;
  }
  $v.addEventListener('click', async e => {
    const n = e.target.closest('[data-nav]'); if (n && !n.disabled) { m = addMonths(m, Number(n.dataset.nav)); if (m > monthStr()) m = monthStr(); return draw(); }
    const md = e.target.closest('[data-mode]'); if (md) { mode = md.dataset.mode; return draw(); }
    const mo = e.target.closest('[data-month]'); if (mo) { m = mo.dataset.month; mode = 'month'; return draw(); }
    if (e.target.closest('#pick')) {
      const cy = Number(monthStr().slice(0, 4));
      const years = Array.from({ length: 8 }, (_, i) => cy - i);
      const v = await modal({
        title: 'Choisir un mois',
        body: `<select class="input" id="py">${years.map(yy => `<option ${String(yy) === m.slice(0, 4) ? 'selected' : ''}>${yy}</option>`).join('')}</select>
          <div class="month-grid">${MONTHS.map((n2, i) => `<button type="button" class="chip" data-mm="${String(i + 1).padStart(2, '0')}">${cap(n2.slice(0, 4))}${n2.length > 4 ? '.' : ''}</button>`).join('')}</div>`,
        buttons: [{ label: 'Annuler', value: null }],
        onMount: (w, close) => w.querySelector('.month-grid').onclick = ev => { const b = ev.target.closest('[data-mm]'); if (b) close(`${w.querySelector('#py').value}-${b.dataset.mm}`); },
      });
      if (v) { m = v > monthStr() ? monthStr() : v; draw(); }
    }
  });
  // Rafraîchit l'écran après une synchronisation (statuts mis à jour)
  const off = Sync.onChange(st => { if (!st.running) draw(); });
  cleanup = off;
  draw();
}

/* ------------------------------------------------------------------ */
/* Signalements au chef de centre                                      */
/* ------------------------------------------------------------------ */
async function viewReports(me) {
  app.innerHTML = shell({ title: 'Mes signalements', back: '#/home', body: '<div id="rv"></div>' });
  const $v = app.querySelector('#rv');
  async function draw() {
    const list = (await S.byIndex('reports', 'agent', me.id)).sort((a, b) => b.created_at.localeCompare(a.created_at));
    $v.innerHTML = `<p class="muted">Signalez une activité oubliée, une erreur d'horaires ou tout problème. Le chef de centre pourra corriger et vous répondre.</p>
      <button class="btn btn-primary btn-block" id="newr">${icon('flag')} Nouveau signalement</button>
      ${list.map(r => `<div class="card report">
          <div class="report-head"><small>${esc(dateTimeFr2(r.created_at))}</small>
            <span class="status ${r._pending ? 'st-wait' : r.status === 'traité' ? 'st-ok' : 'st-local'}">${r._pending ? 'En attente d’envoi' : r.status === 'traité' ? 'Traité' : 'Transmis'}</span></div>
          <p>${esc(r.message)}</p>
          ${r.admin_reply ? `<div class="reply"><strong>Réponse du chef de centre :</strong> ${esc(r.admin_reply)}</div>` : ''}
        </div>`).join('') || '<p class="empty">Aucun signalement.</p>'}`;
    $v.querySelector('#newr').onclick = newReport;
    for (const r of list) if (r.admin_reply && !r._seen) await S.put('reports', { ...r, _seen: true });
  }
  async function newReport() {
    const v = await modal({
      title: 'Signaler au chef de centre',
      body: `<label class="lbl">Type</label>
        <select class="input" id="ty"><option>Activité manquante</option><option>Erreur sur une activité</option><option>Heures non prises en compte</option><option>Autre</option></select>
        <label class="lbl">Message</label>
        <textarea class="input" id="ms" rows="5" maxlength="900" placeholder="Ex. : J'ai oublié de saisir la formation du 12/11 de 14h à 17h."></textarea>`,
      buttons: [{ label: 'Annuler', value: null }, { label: 'Envoyer', cls: 'btn-primary', value: w => `${w.querySelector('#ty').value} : ${w.querySelector('#ms').value.trim()}`, validate: w => !!w.querySelector('#ms').value.trim() || (toast('Écrivez un message', 'error'), false) }],
    });
    if (!v) return;
    await S.put('reports', { id: uuid(), agent_id: me.id, message: v, status: 'ouvert', created_at: new Date().toISOString(), _pending: true });
    toast('Signalement enregistré : il sera transmis dès que possible', 'success');
    Sync.syncNow().then(draw);
    draw();
  }
  cleanup = Sync.onChange(st => { if (!st.running) draw(); });
  await draw();
  if (new URLSearchParams(location.hash.split('?')[1] || '').get('new')) newReport();
}
const dateTimeFr2 = iso => new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

boot();
