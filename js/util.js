/* Outils communs : dates, durées, échappement HTML, fenêtres modales, notifications. */

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const uuid = () => (crypto.randomUUID ? crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = crypto.getRandomValues(new Uint8Array(1))[0] & 15; return (c === 'x' ? r : (r & 3) | 8).toString(16); }));

export const pad = n => String(n).padStart(2, '0');
export const dateStr = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const todayStr = () => dateStr(new Date());
export const monthStr = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
export const nowTime = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
export function addDays(ds, n) { const [y, m, d] = ds.split('-').map(Number); return dateStr(new Date(y, m - 1, d + n)); }
export function addMonths(ms, n) { const [y, m] = ms.split('-').map(Number); return monthStr(new Date(y, m - 1 + n, 1)); }

export const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
export const cap = s => s ? s[0].toUpperCase() + s.slice(1) : s;
export const monthLabel = ms => { const [y, m] = ms.split('-'); return `${cap(MONTHS[Number(m) - 1])} ${y}`; };
export function dateLong(ds) {
  const [y, m, d] = ds.split('-').map(Number);
  return cap(new Date(y, m - 1, d).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }));
}
export function dateShort(ds) {
  const [y, m, d] = ds.split('-').map(Number);
  return cap(new Date(y, m - 1, d).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }));
}
export const dateFr = ds => ds ? ds.split('-').reverse().join('/') : '';
export function dateTimeFr(iso) {
  if (!iso) return 'jamais';
  return new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
export function ago(iso) {
  if (!iso) return 'jamais';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "à l'instant";
  if (s < 3600) return `il y a ${Math.floor(s / 60)} min`;
  if (s < 86400) return `il y a ${Math.floor(s / 3600)} h`;
  return `le ${dateTimeFr(iso)}`;
}

export const toMin = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
export const hhmm = t => t ? t.replace(':', 'h') : '--h--';
/** Durée en minutes (null si fin = début). Une fin antérieure au début = passage après minuit. */
export function duration(start, end) {
  if (!start || !end) return null;
  const s = toMin(start), e = toMin(end);
  if (s === e) return null;
  return e > s ? { min: e - s, overnight: false } : { min: e + 1440 - s, overnight: true };
}
export function fmtMin(m) {
  m = Math.round(m || 0);
  const h = Math.floor(m / 60), mm = m % 60;
  return mm ? `${h} h ${pad(mm)}` : `${h} h`;
}
/** Intervalle absolu en minutes (jour julien * 1440) pour détecter les chevauchements, y compris après minuit. */
export function interval(date, start, end) {
  const [y, m, d] = date.split('-').map(Number);
  const base = Math.round(Date.UTC(y, m - 1, d) / 60000);
  const du = duration(start, end);
  const s = base + toMin(start);
  return [s, s + (du ? du.min : 0)];
}

export function normalizeName(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
    .split(' ').map(w => (w.length > 3 ? w.replace(/(s|x)$/, '') : w)).join(' ');
}
function lev(a, b) {
  const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
/** Noms similaires : identiques une fois normalisés, l'un contient l'autre, ou très peu de lettres de différence. */
export function similarity(a, b) {
  const x = normalizeName(a), y = normalizeName(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  if ((x.length >= 4 && y.includes(x)) || (y.length >= 4 && x.includes(y))) return 0.8;
  const d = lev(x, y);
  const r = 1 - d / Math.max(x.length, y.length);
  return d <= 2 && Math.min(x.length, y.length) >= 4 ? Math.max(r, 0.7) : r;
}

/* ---------- Interface ---------- */
export function toast(msg, type = 'info', ms = 3000) {
  let box = document.getElementById('toasts');
  if (!box) { box = document.createElement('div'); box.id = 'toasts'; document.body.appendChild(box); }
  const t = document.createElement('div');
  t.className = `toast toast-${type}`; t.textContent = msg;
  box.appendChild(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, ms);
}

/**
 * Fenêtre modale. buttons : [{label, value, cls}] — renvoie une promesse avec la valeur choisie.
 * onMount(el, close) permet d'ajouter des comportements.
 */
export function modal({ title, body = '', buttons = [{ label: 'OK', value: true, cls: 'btn-primary' }], onMount, dismissValue = null }) {
  return new Promise(resolve => {
    const wrap = document.createElement('div');
    wrap.className = 'modal-wrap';
    wrap.innerHTML = `<div class="modal" role="dialog" aria-modal="true">
      ${title ? `<h2 class="modal-title">${esc(title)}</h2>` : ''}
      <div class="modal-body">${body}</div>
      <div class="modal-actions">${buttons.map((b, i) => `<button type="button" class="btn ${b.cls || 'btn-secondary'}" data-i="${i}">${esc(b.label)}</button>`).join('')}</div>
    </div>`;
    const close = v => { wrap.classList.add('out'); setTimeout(() => wrap.remove(), 150); document.removeEventListener('keydown', onKey); resolve(v); };
    const onKey = e => { if (e.key === 'Escape') close(dismissValue); };
    wrap.addEventListener('click', e => {
      if (e.target === wrap) return close(dismissValue);
      const b = e.target.closest('[data-i]');
      if (b && b.parentElement.classList.contains('modal-actions')) {
        const def = buttons[Number(b.dataset.i)];
        if (def.validate && !def.validate(wrap)) return;
        close(typeof def.value === 'function' ? def.value(wrap) : def.value);
      }
    });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(wrap);
    onMount && onMount(wrap, close);
    const f = wrap.querySelector('input,textarea,select'); if (f && !f.dataset.noautofocus) setTimeout(() => f.focus(), 50);
  });
}
export const confirmBox = (title, body, okLabel = 'Confirmer', cancelLabel = 'Annuler', danger = false) =>
  modal({ title, body, buttons: [{ label: cancelLabel, value: false }, { label: okLabel, value: true, cls: danger ? 'btn-danger' : 'btn-primary' }], dismissValue: false });
export const alertBox = (title, body) => modal({ title, body, buttons: [{ label: 'Compris', value: true, cls: 'btn-primary' }] });

export function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 2000);
}

/* Icônes SVG (traits simples) */
const P = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
  left: '<path d="M15 18l-6-6 6-6"/>',
  right: '<path d="M9 18l6-6-6-6"/>',
  check: '<path d="M20 6L9 17l-5-5"/>',
  cloud: '<path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z"/>',
  cloudoff: '<path d="M2 2l20 20M5.78 5.78A8 8 0 0 0 9 20h9c.65 0 1.27-.12 1.84-.35M22.61 16.95A5 5 0 0 0 18 10h-1.26a8 8 0 0 0-7.05-6M5 5"/>',
  sync: '<path d="M21 2v6h-6M3 22v-6h6M21 13a9 9 0 0 1-15.5 6.2L3 16M3 11a9 9 0 0 1 15.5-6.2L21 8"/>',
  user: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  edit: '<path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/>',
  flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1zM4 22v-7"/>',
  chart: '<path d="M18 20V10M12 20V4M6 20v-6"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
  tag: '<path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><circle cx="7" cy="7" r="1"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  mail: '<path d="M4 4h16v16H4z"/><path d="M22 6l-10 7L2 6"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  alert: '<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0zM12 9v4M12 17h.01"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  x: '<path d="M18 6L6 18M6 6l12 12"/>',
  msg: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  up: '<path d="M18 15l-6-6-6 6"/>', down: '<path d="M6 9l6 6 6-6"/>',
  home: '<path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 22V12h6v10"/>',
};
export const icon = (n, size = 22) => `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[n] || ''}</svg>`;
