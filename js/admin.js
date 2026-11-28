/**
 * Espace chef de centre : personnel, activités, enregistrements, statistiques, bilans, exports, réglages.
 * Nécessite une connexion au serveur central (les données de tous les agents y sont centralisées).
 */
import * as S from './store.js';
import { call } from './sync.js';
import { pinRecord } from './crypto.js';
import {
  esc, todayStr, monthStr, addMonths, monthLabel, dateFr, dateTimeFr, ago, hhmm, duration, fmtMin, toast, modal, confirmBox,
  alertBox, download, icon, MONTHS, cap, similarity,
} from './util.js';

const TOKEN = 'admin_token';
const getToken = () => sessionStorage.getItem(TOKEN);
const H = min => fmtMin(min);

async function api(path, { method = 'GET', body } = {}) {
  try { return await call('admin', { token: getToken() || '', method, path, body }, 60000); }
  catch (e) {
    if (e.status === 401) { sessionStorage.removeItem(TOKEN); location.hash = '#/admin'; throw new Error('Session expirée : reconnectez-vous.'); }
    if (e.network) throw new Error('Pas de connexion au serveur. L’espace chef de centre nécessite du réseau.');
    throw e;
  }
}
async function dl(kind, period, agent, filename) {
  try {
    toast('Génération en cours…', 'info', 2500);
    const X = await import('./exports.js');
    await (kind === 'pdf' ? X.exportPdf : X.exportXlsx)(api, period, agent || null, filename);
  } catch (e) { console.error(e); toast(e.message, 'error', 5000); }
}

const TABS = [
  ['dashboard', 'Tableau de bord', 'chart'],
  ['bilans', 'Bilans', 'file'],
  ['records', 'Enregistrements', 'list'],
  ['agents', 'Personnel', 'users'],
  ['categories', 'Activités', 'tag'],
  ['reports', 'Signalements', 'flag'],
  ['settings', 'Réglages', 'gear'],
];

let root;
export async function render(el, parts, q) {
  root = el;
  if (!getToken()) return loginView();
  const tab = parts[0] || 'dashboard';
  el.innerHTML = `<header class="topbar admin-bar">
      <a class="topbar-btn" href="#/" aria-label="Quitter">${icon('home', 24)}</a>
      <h1 class="topbar-title">Chef de centre</h1>
      <div class="topbar-right"><button class="topbar-btn" id="alogout" aria-label="Déconnexion">${icon('logout')}</button></div>
    </header>
    <nav class="tabs">${TABS.map(([k, l, ic]) => `<a href="#/admin/${k}" class="${k === tab ? 'on' : ''}">${icon(ic, 18)}<span>${l}</span></a>`).join('')}</nav>
    <main class="screen admin" id="av"><div class="center"><div class="spinner"></div></div></main>`;
  el.querySelector('#alogout').onclick = () => { sessionStorage.removeItem(TOKEN); location.hash = '#/'; };
  el.querySelector('.tabs .on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  const v = el.querySelector('#av');
  const views = { dashboard, bilans, records, agents, categories, reports, settings };
  try { await (views[tab] || dashboard)(v, q); }
  catch (e) { v.innerHTML = `<div class="card error-card"><h2>Erreur</h2><p>${esc(e.message)}</p><button class="btn btn-primary" id="retry">Réessayer</button></div>`; v.querySelector('#retry').onclick = () => location.reload(); }
}

function loginView() {
  root.innerHTML = `<header class="topbar"><a class="topbar-btn" href="#/" aria-label="Retour">${icon('back', 26)}</a><h1 class="topbar-title">Espace chef de centre</h1><div class="topbar-right"></div></header>
    <main class="screen"><form class="card" id="lf">
      <div class="center">${icon('lock', 40)}</div>
      <p class="muted center">Accès réservé au chef de centre et aux administrateurs.</p>
      <label class="lbl" for="pw">Mot de passe</label>
      <input class="input" id="pw" type="password" autocomplete="current-password" required>
      <button class="btn btn-primary btn-block">Se connecter</button>
    </form></main>`;
  root.querySelector('#lf').onsubmit = async e => {
    e.preventDefault();
    try {
      const btn = root.querySelector('#lf button'); btn.disabled = true; btn.textContent = 'Connexion…';
      let d;
      try { d = await call('admin_login', { password: root.querySelector('#pw').value }); }
      catch (er) { btn.disabled = false; btn.textContent = 'Se connecter'; throw er.network ? new Error('Pas de connexion au serveur.') : er; }
      sessionStorage.setItem(TOKEN, d.token);
      // Configure aussi ce téléphone pour le centre (si ce n'est pas déjà fait)
      if (!(await S.kvGet('centre_key'))) await S.kvSet('centre_key', d.centre_key);
      location.hash = '#/admin/dashboard';
    } catch (err) { toast(err.message, 'error'); }
  };
}

/* ---------------- Sélecteur de période ---------------- */
function periodPicker(period, years) {
  const isYear = /^\d{4}$/.test(period);
  const y = period.slice(0, 4);
  return `<div class="period">
    <div class="seg"><button class="${!isYear ? 'on' : ''}" data-pmode="month">Mois</button><button class="${isYear ? 'on' : ''}" data-pmode="year">Année</button></div>
    <div class="month-nav">
      <button class="btn-icon" data-pnav="-1" aria-label="Précédent">${icon('left', 26)}</button>
      ${isYear ? `<select class="input input-sm" data-py>${years.map(yy => `<option ${yy === y ? 'selected' : ''}>${yy}</option>`).join('')}</select>`
        : `<input type="month" class="input input-sm" data-pm value="${period}" max="${monthStr()}">`}
      <button class="btn-icon" data-pnav="1" aria-label="Suivant">${icon('right', 26)}</button>
    </div></div>`;
}
function bindPeriod(v, get, set) {
  v.querySelectorAll('[data-pmode]').forEach(b => b.onclick = () => { const p = get(); set(b.dataset.pmode === 'year' ? p.slice(0, 4) : (p.length === 4 ? (p === monthStr().slice(0, 4) ? monthStr() : `${p}-12`) : p)); });
  v.querySelectorAll('[data-pnav]').forEach(b => b.onclick = () => { const p = get(); const n = Number(b.dataset.pnav); set(p.length === 4 ? String(Number(p) + n) : addMonths(p, n)); });
  const pm = v.querySelector('[data-pm]'); if (pm) pm.onchange = () => pm.value && set(pm.value);
  const py = v.querySelector('[data-py]'); if (py) py.onchange = () => set(py.value);
}
const periodName = p => p.length === 4 ? `Année ${p}` : monthLabel(p);

function bars(rows, total) {
  const max = Math.max(1, ...rows.map(r => r.minutes));
  return rows.map(r => `<div class="bar-row ${r.minutes ? '' : 'zero'}"><div class="bar-lbl"><span>${esc(r.name)}</span><strong>${H(r.minutes)}${total ? ` <small>${Math.round(r.minutes * 100 / total)} %</small>` : ''}</strong></div>
    <div class="bar"><i style="width:${(r.minutes / max * 100).toFixed(1)}%"></i></div>
    ${r.details && r.details.length ? `<div class="bar-sub">${r.details.map(d => `<span>${esc(d.name)} : ${H(d.minutes)}</span>`).join('')}</div>` : ''}</div>`).join('');
}
function columnChart(items) {           // histogramme mensuel en SVG
  const W = 340, Hh = 160, pad = 22, bw = (W - pad) / items.length;
  const max = Math.max(60, ...items.map(i => i.value));
  return `<svg class="colchart" viewBox="0 0 ${W} ${Hh + 30}" role="img" aria-label="Heures par mois">
    ${[0, 0.5, 1].map(f => `<line x1="${pad}" x2="${W}" y1="${Hh - f * Hh + 5}" y2="${Hh - f * Hh + 5}" class="grid"/><text x="${pad - 4}" y="${Hh - f * Hh + 9}" class="ax" text-anchor="end">${Math.round(max * f / 60)}</text>`).join('')}
    ${items.map((it, i) => { const h = it.value / max * Hh; return `<rect x="${pad + i * bw + 3}" y="${Hh - h + 5}" width="${bw - 6}" height="${h}" rx="3" class="${it.on ? 'col on' : 'col'}"><title>${esc(it.label)} : ${H(it.value)}</title></rect>
      <text x="${pad + i * bw + bw / 2}" y="${Hh + 22}" class="ax" text-anchor="middle">${esc(it.short)}</text>`; }).join('')}
  </svg>`;
}

/* ---------------- Tableau de bord ---------------- */
async function dashboard(v) {
  let period = sessionStorage.getItem('adm_period') || monthStr();
  const years = await api('/years');
  async function draw() {
    sessionStorage.setItem('adm_period', period);
    const isYear = period.length === 4;
    const [rep, agentsList, reps, cmp] = await Promise.all([
      api(`/report?period=${period}`), api('/agents'), api('/reports'),
      api(`/compare?year=${period.slice(0, 4)}`),
    ]);
    let compare = '';
    if (!isYear) {
      const prev = await api(`/report?period=${addMonths(period, -1)}`);
      compare = `<section class="card"><h3 class="card-title">Comparaison avec ${esc(monthLabel(addMonths(period, -1)))}</h3>
        <table class="tbl"><thead><tr><th>Catégorie</th><th class="r">Ce mois</th><th class="r">Mois préc.</th><th class="r">Écart</th></tr></thead><tbody>
        ${rep.rows.map(r => { const p = prev.byMain[r.id] || 0; const d = r.minutes - p; return `<tr><td>${esc(r.name)}</td><td class="r">${H(r.minutes)}</td><td class="r">${H(p)}</td><td class="r ${d > 0 ? 'pos' : d < 0 ? 'neg' : ''}">${d > 0 ? '+' : d < 0 ? '−' : ''}${H(Math.abs(d))}</td></tr>`; }).join('')}
        <tr class="tot"><td>Total</td><td class="r">${H(rep.totalMin)}</td><td class="r">${H(prev.totalMin)}</td><td class="r">${rep.totalMin - prev.totalMin >= 0 ? '+' : '−'}${H(Math.abs(rep.totalMin - prev.totalMin))}</td></tr>
        </tbody></table></section>`;
    }
    const openReports = reps.filter(r => r.status === 'ouvert').length;
    const prov = rep.agents.filter(a => a.provisional && a.count).length;
    v.innerHTML = `${periodPicker(period, years)}
      ${openReports ? `<a class="notice notice-red" href="#/admin/reports">${icon('flag', 16)} ${openReports} signalement(s) d'agent à traiter</a>` : ''}
      <div class="kpis">
        <div class="kpi"><span>Agents actifs</span><strong>${agentsList.filter(a => a.active).length}</strong></div>
        <div class="kpi"><span>Activités</span><strong>${rep.count}</strong></div>
        <div class="kpi kpi-red"><span>Total heures</span><strong>${H(rep.totalMin)}</strong></div>
      </div>
      ${prov ? `<p class="notice">${icon('sync', 16)} Bilan susceptible d'évoluer : ${prov} agent(s) n'ont pas synchronisé depuis la fin de la période.</p>` : ''}
      <section class="card"><h3 class="card-title">Répartition des heures — ${esc(periodName(period))}</h3>${bars(rep.rows, rep.totalMin)}</section>
      <section class="card"><h3 class="card-title">Heures par mois — ${period.slice(0, 4)}</h3>
        ${columnChart(cmp.months.map((m, i) => ({ label: m.label, short: cap(MONTHS[i]).slice(0, 1), value: m.totalMin, on: m.month === period })))}
        <p class="hint">Touchez « Année » pour le bilan annuel complet.</p></section>
      ${compare}
      <section class="card"><h3 class="card-title">Heures par agent</h3>
        ${bars(rep.agents.map(a => ({ name: a.name + (a.provisional && a.count ? ' *' : ''), minutes: a.totalMin })).sort((a, b) => b.minutes - a.minutes))}
        ${prov ? '<p class="hint">* bilan provisoire (synchronisation à confirmer)</p>' : ''}</section>`;
    bindPeriod(v, () => period, p => { period = p; draw(); });
  }
  await draw();
}

/* ---------------- Bilans ---------------- */
async function bilans(v) {
  let period = sessionStorage.getItem('adm_period') || monthStr();
  let agent = sessionStorage.getItem('adm_bilan_agent') || '';
  const [years, agentsList] = await Promise.all([api('/years'), api('/agents')]);
  async function draw() {
    sessionStorage.setItem('adm_period', period); sessionStorage.setItem('adm_bilan_agent', agent);
    const rep = await api(`/report?period=${period}${agent ? `&agent=${agent}` : ''}`);
    const a = agent ? rep.agents[0] : null;
    const rows = a ? a.rows : rep.rows;
    const total = a ? a.totalMin : rep.totalMin;
    const snaps = !agent ? await api('/snapshots') : [];
    v.innerHTML = `${periodPicker(period, years)}
      <select class="input" id="ag"><option value="">Bilan général du centre</option>
        ${agentsList.map(x => `<option value="${x.id}" ${x.id === agent ? 'selected' : ''}>${esc(x.last_name.toUpperCase())} ${esc(x.first_name)}${x.active ? '' : ' (inactif)'}</option>`).join('')}</select>
      <section class="card bilan">
        <h3 class="bilan-title">${a ? `AGENT : ${esc(a.name)}` : esc(rep.centre_name || 'Centre')}</h3>
        <p class="bilan-sub">${period.length === 4 ? 'ANNÉE' : 'MOIS'} : ${esc(rep.label)}</p>
        ${(a ? a.provisional : rep.agents.some(x => x.provisional && x.count)) ? `<p class="notice">${icon('sync', 16)} Bilan provisoire : ${a ? `dernière synchronisation de l'agent ${esc(ago(a.lastSync))}` : 'certains agents n’ont pas encore synchronisé après la fin de la période'}. Des activités peuvent être encore en attente sur un téléphone — actualisez après synchronisation.</p>` : `<p class="notice notice-ok">${icon('check', 16)} Toutes les synchronisations sont postérieures à la fin de la période.</p>`}
        <table class="tbl"><thead><tr><th>Activité</th><th class="r">Temps réalisé</th></tr></thead><tbody>
          ${rows.map(r => `<tr><td><strong>${esc(r.name)}</strong></td><td class="r">${H(r.minutes)}</td></tr>${r.details.map(d => `<tr class="sub"><td>↳ ${esc(d.name)}</td><td class="r">${H(d.minutes)}</td></tr>`).join('')}`).join('')}
          <tr class="tot"><td>TOTAL</td><td class="r">${H(total)}</td></tr></tbody></table>
        <p class="hint">${a ? a.count : rep.count} activité(s) · calculé le ${esc(dateTimeFr(rep.generated_at))}</p>
        <div class="btn-row">
          <button class="btn btn-primary" id="pdf">${icon('file', 18)} PDF</button>
          <button class="btn btn-secondary" id="xls">${icon('file', 18)} Excel</button>
          <button class="btn btn-outline" id="ref">${icon('sync', 18)} Actualiser</button>
        </div>
      </section>
      ${!agent ? `<section class="card"><h3 class="card-title">Bilans par agent</h3>
        <table class="tbl"><thead><tr><th>Agent</th><th class="r">Heures</th><th class="r">Nb</th><th></th></tr></thead><tbody>
        ${rep.agents.map(x => `<tr><td>${esc(x.name)}${x.provisional && x.count ? ' <span class="status st-wait">provisoire</span>' : ''}</td><td class="r">${H(x.totalMin)}</td><td class="r">${x.count}</td>
          <td class="r"><button class="btn-icon sm" data-open="${x.id}" aria-label="Voir">${icon('right', 18)}</button><button class="btn-icon sm" data-pdf="${x.id}" aria-label="PDF">${icon('file', 18)}</button></td></tr>`).join('')}
        </tbody></table></section>
      <section class="card"><h3 class="card-title">Bilans des mois précédents</h3>
        ${snaps.length ? `<table class="tbl"><thead><tr><th>Mois</th><th class="r">Heures</th><th class="r">Activités</th></tr></thead><tbody>
          ${snaps.map(s => `<tr><td><button class="link" data-month="${s.month}">${esc(s.label)}</button></td><td class="r">${H(s.totalMin)}</td><td class="r">${s.count}</td></tr>`).join('')}
        </tbody></table><p class="hint">Recalculés automatiquement : une synchronisation tardive est toujours prise en compte.</p>` : '<p class="muted">Aucun mois terminé pour le moment.</p>'}</section>` : ''}`;
    bindPeriod(v, () => period, p => { period = p; draw(); });
    v.querySelector('#ag').onchange = e => { agent = e.target.value; draw(); };
    const nameOf = id => { const x = agentsList.find(y => y.id === id); return x ? `${x.last_name}-${x.first_name}`.toLowerCase().normalize('NFD').replace(/[^a-z-]/g, '') : 'agent'; };
    v.querySelector('#pdf').onclick = () => dl('pdf', period, agent, `bilan-${period}-${agent ? nameOf(agent) : 'centre'}.pdf`);
    v.querySelector('#xls').onclick = () => dl('xlsx', period, agent, `activites-${period}-${agent ? nameOf(agent) : 'centre'}.xlsx`);
    v.querySelector('#ref').onclick = () => draw().then(() => toast('Bilan actualisé', 'success'));
    v.querySelectorAll('[data-open]').forEach(b => b.onclick = () => { agent = b.dataset.open; draw(); });
    v.querySelectorAll('[data-pdf]').forEach(b => b.onclick = () => dl('pdf', period, b.dataset.pdf, `bilan-${period}-${nameOf(b.dataset.pdf)}.pdf`));
    v.querySelectorAll('[data-month]').forEach(b => b.onclick = () => { period = b.dataset.month; draw(); });
  }
  await draw();
}

/* ---------------- Enregistrements ---------------- */
async function records(v, q) {
  const [agentsList, cats] = await Promise.all([api('/agents'), api('/categories')]);
  const live = cats.filter(c => !c.merged_into);
  const mains = live.filter(c => c.kind === 'principale');
  const f = JSON.parse(sessionStorage.getItem('adm_filters') || 'null') || { agent: '', from: `${monthStr()}-01`, to: todayStr(), category: '', q: '', deleted: false };
  if (q.get('agent')) f.agent = q.get('agent');
  const catOptions = (sel, withMain = true) => `${withMain ? mains.map(m => `<option value="${m.id}" ${m.id === sel ? 'selected' : ''}>${esc(m.name)}</option>`).join('') : ''}
    <optgroup label="Activités libres">${live.filter(c => c.kind !== 'principale').map(c => `<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</optgroup>`;
  v.innerHTML = `<form class="card filters" id="ff">
      <select class="input" name="agent"><option value="">Tous les agents</option>${agentsList.map(a => `<option value="${a.id}" ${a.id === f.agent ? 'selected' : ''}>${esc(a.last_name.toUpperCase())} ${esc(a.first_name)}</option>`).join('')}</select>
      <div class="two"><label><span class="lbl">Du</span><input class="input" type="date" name="from" value="${f.from}"></label><label><span class="lbl">Au</span><input class="input" type="date" name="to" value="${f.to}"></label></div>
      <select class="input" name="category"><option value="">Toutes les catégories</option>${catOptions(f.category)}</select>
      <input class="input" name="q" placeholder="Rechercher (nom, commentaire)" value="${esc(f.q)}">
      <label class="check"><input type="checkbox" name="deleted" ${f.deleted ? 'checked' : ''}> Inclure les activités supprimées</label>
      <div class="btn-row"><button class="btn btn-primary">${icon('search', 18)} Rechercher</button><button type="button" class="btn btn-secondary" id="addact">${icon('plus', 18)} Ajouter</button></div>
    </form><div id="res"></div>`;
  const $r = v.querySelector('#res');
  async function load() {
    sessionStorage.setItem('adm_filters', JSON.stringify(f));
    const p = new URLSearchParams({ agent: f.agent, from: f.from, to: f.to, category: f.category, q: f.q, deleted: f.deleted ? '1' : '0' });
    const rows = await api(`/activities?${p}`);
    const tot = rows.filter(r => !r.deleted).reduce((s, r) => s + r.duration_min, 0);
    $r.innerHTML = `<p class="muted">${rows.length} activité(s) · ${H(tot)}</p>
      ${rows.map(r => `<button class="act admin-act ${r.deleted ? 'deleted' : ''}" data-id="${r.id}">
        <div class="act-main"><strong>${esc(r.last_name.toUpperCase())} ${esc(r.first_name)}</strong>
          <span>${esc(dateFr(r.date))} · ${esc(r.category_name || '?')}${r.main_name && r.main_name !== r.category_name ? ` <small>(${esc(r.main_name)})</small>` : ''}</span>
          <span class="act-time">${hhmm(r.start_time)} → ${hhmm(r.end_time)}${r.overnight ? ' (+1 j)' : ''}</span>
          ${r.comment ? `<span class="act-cm">« ${esc(r.comment)} »</span>` : ''}
          <span>${r.deleted ? '<span class="status st-err">Supprimée</span>' : ''}${r.updated_by === 'admin' ? '<span class="status st-admin">Corrigée</span>' : ''}${r.audit_count > 1 ? `<span class="status st-local">${r.audit_count - 1} modif.</span>` : ''}</span></div>
        <div class="act-dur">${H(r.duration_min)}</div></button>`).join('') || '<p class="empty">Aucun résultat.</p>'}`;
    $r.querySelectorAll('[data-id]').forEach(b => b.onclick = () => editActivity(rows.find(x => x.id === b.dataset.id)));
  }
  async function editActivity(a) {
    const hist = await api(`/audit?entity_id=${a.id}`);
    const labelAct = { create: 'Création', update: "Modification par l'agent", correction: 'Correction', delete: 'Suppression', restore: 'Restauration', 'conflit-refuse': 'Modification refusée (conflit)', 'create-admin': 'Ajout par le chef de centre' };
    const desc = j => { try { const o = JSON.parse(j); return o ? `${dateFr(o.date)} ${hhmm(o.start_time)}–${hhmm(o.end_time)} ${cats.find(c => c.id === o.category_id)?.name || ''}${o.comment ? ` « ${o.comment} »` : ''}${o.deleted ? ' [supprimée]' : ''}` : ''; } catch { return ''; } };
    const res = await modal({
      title: `${a.first_name} ${a.last_name.toUpperCase()}`,
      body: `<label class="lbl">Date</label><input class="input" type="date" id="d" value="${a.date}">
        <label class="lbl">Activité</label><select class="input" id="c">${catOptions(a.category_id)}</select>
        <div class="two"><label><span class="lbl">Début</span><input class="input" type="time" id="s" value="${a.start_time}"></label><label><span class="lbl">Fin</span><input class="input" type="time" id="e" value="${a.end_time}"></label></div>
        <p class="hint" id="du"></p>
        <label class="lbl">Commentaire</label><textarea class="input" id="cm" rows="2">${esc(a.comment || '')}</textarea>
        <label class="lbl">Motif de la correction (tracé)</label><input class="input" id="nt" placeholder="Ex. : erreur d'horaire signalée par l'agent">
        <details class="hist"><summary>Historique des modifications (${hist.length})</summary>
          ${hist.map(h => `<div class="hist-item"><small>${esc(dateTimeFr(h.at))} — <strong>${esc(h.author_name)}</strong></small><div>${esc(labelAct[h.action] || h.action)}${h.note ? ` : ${esc(h.note)}` : ''}</div>
            ${h.before_json ? `<div class="muted">Avant : ${esc(desc(h.before_json))}</div>` : ''}${h.after_json ? `<div class="muted">Après : ${esc(desc(h.after_json))}</div>` : ''}</div>`).join('')}
        </details>`,
      buttons: [
        { label: a.deleted ? 'Restaurer' : 'Supprimer', value: 'del', cls: a.deleted ? 'btn-secondary' : 'btn-danger' },
        { label: 'Annuler', value: null },
        { label: 'Enregistrer', value: w => ({ date: w.querySelector('#d').value, category_id: w.querySelector('#c').value, start_time: w.querySelector('#s').value, end_time: w.querySelector('#e').value, comment: w.querySelector('#cm').value, _note: w.querySelector('#nt').value }), cls: 'btn-primary' },
      ],
      onMount: w => {
        const up = () => { const d = duration(w.querySelector('#s').value, w.querySelector('#e').value); w.querySelector('#du').textContent = d ? `Durée : ${H(d.min)}${d.overnight ? ' (après minuit)' : ''}` : 'Horaires incohérents'; };
        w.querySelectorAll('#s,#e').forEach(i => i.oninput = up); up();
        w.querySelector('#d').dataset.noautofocus = '1';
      },
    });
    if (!res) return;
    try {
      if (res === 'del') {
        if (!a.deleted && !(await confirmBox('Supprimer cette activité ?', '<p>Elle sera retirée des bilans (suppression tracée et réversible).</p>', 'Supprimer', 'Annuler', true))) return;
        await api(`/activities/${a.id}`, { method: 'PUT', body: { deleted: a.deleted ? 0 : 1 } });
      } else await api(`/activities/${a.id}`, { method: 'PUT', body: res });
      toast('Enregistré', 'success'); load();
    } catch (e) { toast(e.message, 'error'); }
  }
  v.querySelector('#ff').onsubmit = e => {
    e.preventDefault(); const fd = new FormData(e.target);
    Object.assign(f, { agent: fd.get('agent'), from: fd.get('from'), to: fd.get('to'), category: fd.get('category'), q: fd.get('q'), deleted: !!fd.get('deleted') });
    load();
  };
  v.querySelector('#addact').onclick = async () => {
    const res = await modal({
      title: 'Ajouter une activité pour un agent',
      body: `<select class="input" id="ag">${agentsList.filter(a => !a.anonymized).map(a => `<option value="${a.id}" ${a.id === f.agent ? 'selected' : ''}>${esc(a.last_name.toUpperCase())} ${esc(a.first_name)}</option>`).join('')}</select>
        <label class="lbl">Date</label><input class="input" type="date" id="d" value="${todayStr()}">
        <label class="lbl">Activité</label><select class="input" id="c">${catOptions('')}</select>
        <div class="two"><label><span class="lbl">Début</span><input class="input" type="time" id="s"></label><label><span class="lbl">Fin</span><input class="input" type="time" id="e"></label></div>
        <label class="lbl">Commentaire</label><input class="input" id="cm">
        <label class="lbl">Motif (tracé)</label><input class="input" id="nt" placeholder="Ex. : oubli signalé par l'agent">`,
      buttons: [{ label: 'Annuler', value: null }, { label: 'Ajouter', cls: 'btn-primary', value: w => ({ agent_id: w.querySelector('#ag').value, date: w.querySelector('#d').value, category_id: w.querySelector('#c').value, start_time: w.querySelector('#s').value, end_time: w.querySelector('#e').value, comment: w.querySelector('#cm').value, _note: w.querySelector('#nt').value }) }],
    });
    if (!res) return;
    try { await api('/activities', { method: 'POST', body: res }); toast('Activité ajoutée', 'success'); load(); } catch (e) { toast(e.message, 'error'); }
  };
  await load();
}

/* ---------------- Personnel ---------------- */
async function agents(v) {
  const list = await api('/agents');
  v.innerHTML = `<button class="btn btn-primary btn-block" id="add">${icon('plus')} Ajouter un agent</button>
    <p class="hint">Les agents désactivés n'apparaissent plus dans la liste des téléphones, mais leur historique est conservé. L'anonymisation efface les données personnelles en conservant les heures dans les statistiques.</p>
    ${list.map(a => `<div class="card agent-card ${a.active ? '' : 'inactive'}">
      <div class="agent-card-head"><span class="avatar">${esc((a.first_name[0] || '') + (a.last_name[0] || ''))}</span>
        <div><strong>${esc(a.last_name.toUpperCase())} ${esc(a.first_name)}</strong><small>${esc([a.grade, a.matricule].filter(Boolean).join(' · '))}</small></div>
        <span class="status ${a.anonymized ? 'st-local' : a.active ? 'st-ok' : 'st-err'}">${a.anonymized ? 'Anonymisé' : a.active ? 'Actif' : 'Désactivé'}</span></div>
      <p class="muted small">${a.activities} activité(s) · dernière synchro : ${esc(ago(a.last_sync))}</p>
      ${a.anonymized ? '' : `<div class="btn-row wrap">
        <button class="btn btn-small btn-secondary" data-edit="${a.id}">${icon('edit', 16)} Modifier</button>
        <button class="btn btn-small btn-secondary" data-pin="${a.id}">${icon('lock', 16)} Code PIN</button>
        <button class="btn btn-small btn-outline" data-toggle="${a.id}">${a.active ? 'Désactiver' : 'Réactiver'}</button>
        <a class="btn btn-small btn-outline" href="#/admin/records?agent=${a.id}">Activités</a>
        ${a.activities ? `<button class="btn btn-small btn-danger-outline" data-anon="${a.id}">Anonymiser</button>` : `<button class="btn btn-small btn-danger-outline" data-del="${a.id}">Supprimer</button>`}
      </div>`}
    </div>`).join('')}`;
  const form = (a = {}) => `<label class="lbl">Nom</label><input class="input" id="ln" value="${esc(a.last_name || '')}" autocapitalize="characters">
    <label class="lbl">Prénom</label><input class="input" id="fn" value="${esc(a.first_name || '')}">
    <label class="lbl">Grade (facultatif)</label><input class="input" id="gr" value="${esc(a.grade || '')}">
    <label class="lbl">Matricule (facultatif)</label><input class="input" id="mt" value="${esc(a.matricule || '')}">
    ${a.id ? '' : '<label class="lbl">Code PIN initial (4 à 6 chiffres)</label><input class="input" id="pn" inputmode="numeric" maxlength="6"><p class="hint">Communiquez-le à l’agent ; il pourra le changer depuis son espace.</p>'}`;
  const read = w => ({ last_name: w.querySelector('#ln').value, first_name: w.querySelector('#fn').value, grade: w.querySelector('#gr').value, matricule: w.querySelector('#mt').value, pin: w.querySelector('#pn')?.value });
  v.querySelector('#add').onclick = async () => {
    const r = await modal({ title: 'Nouvel agent', body: form(), buttons: [{ label: 'Annuler', value: null }, { label: 'Créer', cls: 'btn-primary', value: read }] });
    if (!r) return;
    if (!/^\d{4,6}$/.test(r.pin || '')) return toast('Code PIN initial : 4 à 6 chiffres.', 'error');
    try { const { pin, ...rest } = r; await api('/agents', { method: 'POST', body: { ...rest, pinRecord: await pinRecord(pin) } }); toast('Agent ajouté', 'success'); agents(v); } catch (e) { toast(e.message, 'error'); }
  };
  v.onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    const id = b.dataset.edit || b.dataset.pin || b.dataset.toggle || b.dataset.anon || b.dataset.del; if (!id) return;
    const a = list.find(x => x.id === id);
    try {
      if (b.dataset.edit) {
        const r = await modal({ title: "Modifier l'agent", body: form(a), buttons: [{ label: 'Annuler', value: null }, { label: 'Enregistrer', cls: 'btn-primary', value: read }] });
        if (!r) return; delete r.pin; await api(`/agents/${id}`, { method: 'PUT', body: r });
      } else if (b.dataset.pin) {
        const r = await modal({ title: `Nouveau code PIN — ${a.first_name}`, body: '<input class="input" id="p" inputmode="numeric" maxlength="6" placeholder="4 à 6 chiffres">', buttons: [{ label: 'Annuler', value: null }, { label: 'Enregistrer', cls: 'btn-primary', value: w => w.querySelector('#p').value }] });
        if (!r) return;
        if (!/^\d{4,6}$/.test(r)) return toast('Code PIN : 4 à 6 chiffres.', 'error');
        await api(`/agents/${id}/pin`, { method: 'POST', body: { pinRecord: await pinRecord(r) } });
      } else if (b.dataset.toggle) {
        await api(`/agents/${id}`, { method: 'PUT', body: { active: !a.active } });
      } else if (b.dataset.anon) {
        if (!(await confirmBox('Anonymiser cet agent ?', `<p>Le nom de <strong>${esc(a.first_name)} ${esc(a.last_name)}</strong>, son grade, son matricule et ses commentaires seront définitivement effacés. Ses heures restent comptées dans les statistiques du centre. <strong>Action irréversible.</strong></p>`, 'Anonymiser', 'Annuler', true))) return;
        await api(`/agents/${id}/anonymize`, { method: 'POST' });
      } else if (b.dataset.del) {
        if (!(await confirmBox('Supprimer cet agent ?', '<p>Aucune activité enregistrée : l’agent sera supprimé définitivement.</p>', 'Supprimer', 'Annuler', true))) return;
        await api(`/agents/${id}`, { method: 'DELETE' });
      }
      toast('Enregistré', 'success'); agents(v);
    } catch (err) { toast(err.message, 'error', 5000); }
  };
}

/* ---------------- Catégories et activités ---------------- */
async function categories(v) {
  const cats = await api('/categories');
  const live = cats.filter(c => !c.merged_into);
  const mains = live.filter(c => c.kind === 'principale');
  const free = live.filter(c => c.kind !== 'principale').sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  const merged = cats.filter(c => c.merged_into);
  const similarOf = c => live.filter(o => o.id !== c.id && similarity(o.name, c.name) >= 0.7);
  v.innerHTML = `<section class="card"><h3 class="card-title">Catégories principales</h3>
      <p class="hint">Elles structurent les bilans. L'ordre ci-dessous est celui affiché aux agents. ✕ masque une catégorie (historique conservé) ; la corbeille supprime une catégorie jamais utilisée.</p>
      ${mains.map((c, i) => `<div class="cat-row ${c.active ? '' : 'inactive'}">
        <div><strong>${esc(c.name)}</strong><small>${c.usage} utilisation(s)${c.active ? '' : ' · masquée'}</small></div>
        <div class="cat-tools">
          <button class="btn-icon sm" data-up="${c.id}" ${i === 0 ? 'disabled' : ''} aria-label="Monter">${icon('up', 18)}</button>
          <button class="btn-icon sm" data-down="${c.id}" ${i === mains.length - 1 ? 'disabled' : ''} aria-label="Descendre">${icon('down', 18)}</button>
          <button class="btn-icon sm" data-ren="${c.id}" aria-label="Renommer">${icon('edit', 18)}</button>
          ${c.id !== 'cat-autre' ? `<button class="btn-icon sm" data-act="${c.id}" aria-label="${c.active ? 'Masquer' : 'Afficher'}" title="${c.active ? 'Masquer' : 'Afficher'}">${c.active ? icon('x', 18) : icon('check', 18)}</button>` : ''}
          ${c.id !== 'cat-autre' && !c.usage ? `<button class="btn-icon sm" data-del="${c.id}" aria-label="Supprimer définitivement" title="Supprimer (jamais utilisée)">${icon('trash', 18)}</button>` : ''}
        </div></div>`).join('')}
      <button class="btn btn-outline btn-block" id="addmain">${icon('plus')} Ajouter une catégorie principale</button></section>
    <section class="card"><h3 class="card-title">Activités ajoutées (${free.length})</h3>
      <p class="hint">Activités créées librement par les agents ou par vous. Rattachez-les à une catégorie principale pour les bilans, et fusionnez les doublons.</p>
      ${free.map(c => { const sim = similarOf(c); return `<div class="cat-row ${c.active ? '' : 'inactive'}">
        <div><strong>${esc(c.name)}</strong>
          <small>Par ${esc(c.created_by_name)} le ${esc(dateFr(c.created_at.slice(0, 10)))} · ${c.usage} utilisation(s)${c.active ? '' : ' · masquée'}</small>
          <select class="input input-sm" data-parent="${c.id}">${mains.map(m => `<option value="${m.id}" ${m.id === (c.parent_id || 'cat-autre') ? 'selected' : ''}>→ ${esc(m.name)}</option>`).join('')}</select>
          ${sim.length ? `<small class="txt-warn">${icon('alert', 12)} Doublon possible : ${sim.map(s => esc(s.name)).join(', ')}</small>` : ''}
        </div>
        <div class="cat-tools col">
          <button class="btn btn-small btn-secondary" data-ren="${c.id}">Renommer</button>
          <button class="btn btn-small btn-secondary" data-merge="${c.id}">Fusionner</button>
          <button class="btn btn-small btn-outline" data-promote="${c.id}">→ Principale</button>
          <button class="btn btn-small btn-outline" data-act="${c.id}">${c.active ? 'Masquer' : 'Afficher'}</button>
          ${!c.usage ? `<button class="btn btn-small btn-danger-outline" data-del="${c.id}">Supprimer</button>` : ''}
        </div></div>`; }).join('') || '<p class="muted">Aucune activité ajoutée pour le moment.</p>'}
      <button class="btn btn-outline btn-block" id="addfree">${icon('plus')} Ajouter une activité</button></section>
    ${merged.length ? `<section class="card"><h3 class="card-title">Doublons fusionnés</h3>${merged.map(c => `<div class="muted small">« ${esc(c.name)} » → « ${esc(cats.find(x => x.id === c.merged_into)?.name || '?')} »</div>`).join('')}</section>` : ''}`;
  const ask = (title, val = '') => modal({ title, body: `<input class="input" id="n" maxlength="60" value="${esc(val)}">`, buttons: [{ label: 'Annuler', value: null }, { label: 'Enregistrer', cls: 'btn-primary', value: w => w.querySelector('#n').value.trim() }] });
  const reload = () => categories(v);
  const run = async fn => { try { await fn(); toast('Enregistré', 'success'); reload(); } catch (e) { toast(e.message, 'error', 5000); } };
  v.querySelector('#addmain').onclick = async () => { const n = await ask('Nouvelle catégorie principale'); if (n) run(() => api('/categories', { method: 'POST', body: { name: n, kind: 'principale' } })); };
  v.querySelector('#addfree').onclick = async () => { const n = await ask('Nouvelle activité (rattachée à « Autre »)'); if (n) run(() => api('/categories', { method: 'POST', body: { name: n, kind: 'libre' } })); };
  v.onchange = e => { const s = e.target.closest('[data-parent]'); if (s) run(() => api(`/categories/${s.dataset.parent}`, { method: 'PUT', body: { parent_id: s.value } })); };
  v.onclick = async e => {
    const b = e.target.closest('button'); if (!b || b.id) return;
    const d = b.dataset;
    if (d.up || d.down) return run(() => api(`/categories/${d.up || d.down}/move`, { method: 'POST', body: { dir: d.up ? 'up' : 'down' } }));
    if (d.ren) { const c = cats.find(x => x.id === d.ren); const n = await ask('Renommer', c.name); if (n && n !== c.name) run(() => api(`/categories/${c.id}`, { method: 'PUT', body: { name: n } })); }
    if (d.del) {
      const c = cats.find(x => x.id === d.del);
      if (await confirmBox('Supprimer définitivement ?', `<p>« ${esc(c.name)} » n'a jamais été utilisée : elle sera supprimée de la liste de tous les téléphones.</p>`, 'Supprimer', 'Annuler', true)) run(() => api(`/categories/${c.id}`, { method: 'DELETE' }));
      return;
    }
    if (d.act) { const c = cats.find(x => x.id === d.act); run(() => api(`/categories/${c.id}`, { method: 'PUT', body: { active: !c.active } })); }
    if (d.promote) { if (await confirmBox('Promouvoir en catégorie principale ?', '<p>Elle apparaîtra comme une catégorie à part entière dans les bilans.</p>')) run(() => api(`/categories/${d.promote}`, { method: 'PUT', body: { kind: 'principale' } })); }
    if (d.merge) {
      const c = cats.find(x => x.id === d.merge);
      const sim = similarOf(c).map(s => s.id);
      const into = await modal({
        title: `Fusionner « ${c.name} »`,
        body: `<p class="muted">Toutes les heures saisies sous ce nom seront regroupées dans l'activité choisie. Les téléphones seront mis à jour automatiquement.</p>
          <select class="input" id="t">${live.filter(o => o.id !== c.id).sort((a, b) => (sim.includes(b.id) - sim.includes(a.id))).map(o => `<option value="${o.id}">${esc(o.name)}${o.kind === 'principale' ? ' (catégorie principale)' : ''}${sim.includes(o.id) ? ' — similaire' : ''}</option>`).join('')}</select>`,
        buttons: [{ label: 'Annuler', value: null }, { label: 'Fusionner', cls: 'btn-primary', value: w => w.querySelector('#t').value }],
      });
      if (into) run(() => api(`/categories/${c.id}/merge`, { method: 'POST', body: { into } }));
    }
  };
}

/* ---------------- Signalements ---------------- */
async function reports(v) {
  const list = await api('/reports');
  v.innerHTML = list.length ? list.map(r => `<div class="card report ${r.status === 'traité' ? 'inactive' : ''}">
      <div class="report-head"><strong>${esc(r.last_name.toUpperCase())} ${esc(r.first_name)}</strong>
        <span class="status ${r.status === 'traité' ? 'st-ok' : 'st-wait'}">${r.status === 'traité' ? 'Traité' : 'À traiter'}</span></div>
      <small class="muted">${esc(dateTimeFr(r.created_at))}${r.act_date ? ` · activité du ${esc(dateFr(r.act_date))} ${hhmm(r.act_start)}–${hhmm(r.act_end)}` : ''}</small>
      <p>${esc(r.message)}</p>
      ${r.admin_reply ? `<div class="reply"><strong>Votre réponse :</strong> ${esc(r.admin_reply)}</div>` : ''}
      <div class="btn-row wrap"><button class="btn btn-small btn-primary" data-reply="${r.id}">Répondre / traiter</button>
        <a class="btn btn-small btn-outline" href="#/admin/records?agent=${r.agent_id}">Voir ses activités</a></div>
    </div>`).join('') : '<p class="empty">Aucun signalement.</p>';
  v.onclick = async e => {
    const b = e.target.closest('[data-reply]'); if (!b) return;
    const r = list.find(x => x.id === b.dataset.reply);
    const res = await modal({
      title: 'Réponse à l’agent',
      body: `<textarea class="input" id="t" rows="4" placeholder="Ex. : Activité ajoutée, merci.">${esc(r.admin_reply || '')}</textarea>
        <label class="check"><input type="checkbox" id="done" ${r.status === 'traité' ? 'checked' : ''} checked> Marquer comme traité</label>`,
      buttons: [{ label: 'Annuler', value: null }, { label: 'Envoyer', cls: 'btn-primary', value: w => ({ admin_reply: w.querySelector('#t').value, status: w.querySelector('#done').checked ? 'traité' : 'ouvert' }) }],
    });
    if (!res) return;
    try { await api(`/reports/${r.id}`, { method: 'PUT', body: res }); toast('Réponse enregistrée (visible par l’agent après synchronisation)', 'success'); reports(v); } catch (err) { toast(err.message, 'error'); }
  };
}

/* ---------------- Réglages ---------------- */
async function settings(v) {
  const [s, sync, auditRows] = await Promise.all([api('/settings'), api('/sync-status'), api('/audit?limit=100')]);
  s.url = `${location.origin}${location.pathname}?c=${s.centre_key}`;
  s.qr_svg = await qrSvg(s.url);
  v.innerHTML = `<section class="card print-area">
      <h3 class="card-title">QR code du centre</h3>
      <p class="hint no-print">À imprimer et afficher dans le centre. Il est identique pour tous les agents.</p>
      <div class="qr">${s.qr_svg}</div>
      <p class="center print-title"><strong>${esc(s.centre_name)}</strong><br>Scannez pour enregistrer vos activités</p>
      <p class="center small">Code du centre : <code>${esc(s.centre_key)}</code></p>
      <p class="center small no-print"><code class="url">${esc(s.url)}</code></p>
      <div class="btn-row no-print"><button class="btn btn-primary" id="print">Imprimer</button><button class="btn btn-secondary" id="copy">${icon('copy', 16)} Copier le lien</button></div>
    </section>
    <section class="card no-print"><h3 class="card-title">Centre</h3>
      <label class="lbl">Nom du centre</label><input class="input" id="cn" value="${esc(s.centre_name)}">
      <button class="btn btn-secondary" id="savecn">Enregistrer</button></section>
    <section class="card no-print"><h3 class="card-title">Mot de passe chef de centre</h3>
      <input class="input" type="password" id="cur" placeholder="Mot de passe actuel" autocomplete="current-password">
      <input class="input" type="password" id="np" placeholder="Nouveau mot de passe (8 caractères min.)" autocomplete="new-password">
      <button class="btn btn-secondary" id="savepw">Changer le mot de passe</button></section>
    <section class="card no-print"><h3 class="card-title">Données et sauvegardes</h3>
      <p class="hint">Toutes les données sont dans votre tableau Google Sheets. Google conserve l'historique des versions (Fichier &gt; Historique des versions) ; pour une copie de sécurité : Fichier &gt; Créer une copie, ou Fichier &gt; Télécharger.</p>
      <div class="btn-row wrap"><a class="btn btn-secondary" href="${esc(s.sheet_url)}" target="_blank" rel="noopener">${icon('file', 16)} Ouvrir le Google Sheet</a>
      <button class="btn btn-secondary" id="xall">${icon('file', 16)} Export Excel de l'année</button></div></section>
    <section class="card no-print"><h3 class="card-title">Synchronisation des téléphones</h3>
      ${sync.length ? `<table class="tbl"><thead><tr><th>Agent</th><th>Dernière synchro</th></tr></thead><tbody>
        ${sync.map(r => `<tr><td>${esc(r.last_name.toUpperCase())} ${esc(r.first_name)}<br><small class="muted">${esc(deviceName(r.user_agent))}</small></td><td>${esc(ago(r.last_sync_at))}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Aucune synchronisation pour le moment.</p>'}</section>
    <section class="card no-print"><h3 class="card-title">Journal des modifications (100 dernières)</h3>
      <div class="journal">${auditRows.map(a => `<div><small>${esc(dateTimeFr(a.at))}</small> <strong>${esc(a.author_name)}</strong> — ${esc(a.entity)} : ${esc(a.action)}${a.note ? ` (${esc(a.note)})` : ''}</div>`).join('')}</div></section>
    <section class="card no-print"><h3 class="card-title">Sécurité</h3>
      <p class="hint">Si le QR code a été diffusé hors du centre, générez-en un nouveau : tous les téléphones devront le scanner à nouveau.</p>
      <button class="btn btn-danger-outline" id="regen">Générer un nouveau QR code</button></section>`;
  v.querySelector('#print').onclick = () => window.print();
  v.querySelector('#copy').onclick = () => navigator.clipboard?.writeText(s.url).then(() => toast('Lien copié', 'success'));
  v.querySelector('#savecn').onclick = async () => { try { await api('/settings', { method: 'PUT', body: { centre_name: v.querySelector('#cn').value } }); await S.kvSet('centre_name', v.querySelector('#cn').value); toast('Enregistré', 'success'); } catch (e) { toast(e.message, 'error'); } };
  v.querySelector('#savepw').onclick = async () => {
    try { await api('/password', { method: 'POST', body: { current: v.querySelector('#cur').value, password: v.querySelector('#np').value } }); sessionStorage.removeItem(TOKEN); await alertBox('Mot de passe modifié', '<p>Reconnectez-vous avec le nouveau mot de passe.</p>'); location.hash = '#/admin'; }
    catch (e) { toast(e.message, 'error'); }
  };
  v.querySelector('#xall').onclick = () => dl('xlsx', todayStr().slice(0, 4), null, `activites-${todayStr().slice(0, 4)}.xlsx`);
  v.querySelector('#regen').onclick = async () => {
    if (!(await confirmBox('Nouveau QR code ?', "<p>L'ancien QR code ne fonctionnera plus. Les activités déjà enregistrées sur les téléphones devront être synchronisées après avoir scanné le nouveau code.</p>", 'Générer', 'Annuler', true))) return;
    try { const r = await api('/centre-key/regenerate', { method: 'POST' }); await S.kvSet('centre_key', r.centre_key); settings(v); } catch (e) { toast(e.message, 'error'); }
  };
}
function deviceName(ua = '') {
  if (/iphone/i.test(ua)) return 'iPhone'; if (/ipad/i.test(ua)) return 'iPad'; if (/android/i.test(ua)) return 'Android';
  if (/windows/i.test(ua)) return 'PC Windows'; if (/mac/i.test(ua)) return 'Mac'; return 'Appareil';
}

/* QR code généré dans le navigateur (bibliothèque qrcode-generator, chargée à la demande) */
function loadScript(src) {
  return new Promise((res, rej) => { const sc = document.createElement('script'); sc.src = src; sc.onload = res; sc.onerror = () => rej(new Error('Chargement impossible : ' + src)); document.head.appendChild(sc); });
}
async function qrSvg(text) {
  if (!window.qrcode) await loadScript('./vendor/qrcode.js');
  const q = window.qrcode(0, 'M'); q.addData(text); q.make();
  return q.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
}
