/**
 * Bilans PDF (jsPDF + autoTable) et exports Excel (SheetJS), générés dans le navigateur
 * à partir des données du serveur central. Bibliothèques chargées uniquement au besoin.
 */
import { fmtMin, dateFr, dateTimeFr } from './util.js';

const RED = [200, 16, 46], DARK = [31, 31, 31], GREY = [107, 107, 107];

function loadScript(src) {
  return new Promise((res, rej) => {
    if (document.querySelector(`script[data-src="${src}"]`)) return res();
    const s = document.createElement('script'); s.src = src; s.dataset.src = src;
    s.onload = res; s.onerror = () => rej(new Error('Chargement impossible : ' + src + ' (connexion nécessaire)'));
    document.head.appendChild(s);
  });
}
async function loadPdf() {
  await loadScript('./vendor/jspdf.umd.min.js');
  await loadScript('./vendor/jspdf.plugin.autotable.min.js');
  return window.jspdf.jsPDF;
}
async function logoData() {
  try {
    const b = await (await fetch('./img/logo-pdf.jpg')).blob();
    return await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); });
  } catch { return null; }
}
/* Les polices standard du PDF ne connaissent pas certains caractères typographiques. */
const t = s => String(s ?? '').replace(/[’‘]/g, "'").replace(/[“”«»]/g, '"').replace(/[–—]/g, '-').replace(/…/g, '...').replace(/[^\x00-\xFF€œŒ]/g, '');
const H = m => fmtMin(m);
const hm = x => x ? x.replace(':', 'h') : '';

function header(doc, title, subtitle, centre, logo) {
  const w = doc.internal.pageSize.getWidth();
  doc.setFillColor(...RED); doc.rect(0, 0, w, 25, 'F');
  if (logo) doc.addImage(logo, 'JPEG', w - 30, 2, 21, 21);
  doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(16); doc.text(t(title), 14, 11);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.text(t(`${centre}  -  ${subtitle}`), 14, 18);
  doc.setTextColor(...DARK);
  return 33;
}
function footer(doc, generated) {
  const n = doc.getNumberOfPages(), w = doc.internal.pageSize.getWidth(), h = doc.internal.pageSize.getHeight();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i); doc.setFontSize(8); doc.setTextColor(...GREY);
    doc.text(t(`Généré le ${dateTimeFr(generated)} - page ${i}/${n}`), w / 2, h - 8, { align: 'center' });
  }
}
const tableStyle = { theme: 'grid', styles: { fontSize: 9, cellPadding: 2, lineColor: [225, 225, 228], lineWidth: 0.1 }, headStyles: { fillColor: DARK, textColor: 255 }, margin: { left: 14, right: 14 } };

function categoryRows(rows, total, withPct) {
  const body = [];
  for (const r of rows) {
    body.push([{ content: t(r.name), styles: { fontStyle: 'bold' } }, { content: H(r.minutes), styles: { fontStyle: 'bold', halign: 'right' } }, ...(withPct ? [{ content: total ? `${Math.round(r.minutes * 100 / total)} %` : '0 %', styles: { halign: 'right' } }] : [])]);
    for (const d of r.details) body.push([{ content: '    ' + t(d.name), styles: { textColor: GREY, fontSize: 8 } }, { content: H(d.minutes), styles: { textColor: GREY, fontSize: 8, halign: 'right' } }, ...(withPct ? [''] : [])]);
  }
  body.push([{ content: 'TOTAL', styles: { fontStyle: 'bold', fillColor: [242, 242, 242] } }, { content: H(total), styles: { fontStyle: 'bold', halign: 'right', fillColor: [242, 242, 242] } }, ...(withPct ? [{ content: '100 %', styles: { halign: 'right', fillColor: [242, 242, 242] } }] : [])]);
  return body;
}

function agentSection(doc, y, rep, a, acts) {
  doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.text(t(`AGENT : ${a.name}${a.grade ? ' - ' + a.grade : ''}`), 14, y);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(10.5); doc.text(t(`PÉRIODE : ${rep.label}`), 14, y + 6);
  doc.setFontSize(8.5); doc.setTextColor(...GREY); doc.text(t(`Dernière synchronisation de l'agent : ${dateTimeFr(a.lastSync)}`), 14, y + 11);
  y += 15;
  if (a.provisional) {
    doc.setTextColor(...RED); doc.setFont('helvetica', 'bold');
    const lines = doc.splitTextToSize(t("BILAN PROVISOIRE : des activités peuvent encore être en attente de synchronisation sur un téléphone. Actualiser le bilan après synchronisation."), 180);
    doc.text(lines, 14, y); y += lines.length * 4 + 2;
  }
  doc.setTextColor(...DARK); doc.setFont('helvetica', 'normal');
  doc.autoTable({ ...tableStyle, startY: y, head: [['Activité', { content: 'Temps réalisé', styles: { halign: 'right' } }]], body: categoryRows(a.rows, a.totalMin, false), columnStyles: { 1: { cellWidth: 40 } } });
  y = doc.lastAutoTable.finalY + 5;
  doc.setFontSize(8.5); doc.setTextColor(...GREY); doc.text(t(`${a.count} activité(s) enregistrée(s).`), 14, y); doc.setTextColor(...DARK);
  y += 6;
  if (acts && acts.length) {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.text(t('Détail des activités'), 14, y); doc.setFont('helvetica', 'normal');
    doc.autoTable({
      ...tableStyle, startY: y + 3,
      head: [['Date', 'Activité', 'Horaires', { content: 'Durée', styles: { halign: 'right' } }, 'Commentaire']],
      body: acts.map(x => [dateFr(x.date), t(x.category_name || ''), `${hm(x.start_time)} - ${hm(x.end_time)}${x.overnight ? ' (+1j)' : ''}`, { content: H(x.duration_min), styles: { halign: 'right' } }, t(x.comment || '')]),
      columnStyles: { 0: { cellWidth: 22 }, 2: { cellWidth: 30 }, 3: { cellWidth: 18 } },
    });
    y = doc.lastAutoTable.finalY + 6;
  }
  // Zone de visa
  if (y > doc.internal.pageSize.getHeight() - 40) { doc.addPage(); y = 20; }
  doc.setFontSize(9); doc.text(t("Visa de l'agent :"), 14, y); doc.text(t('Visa du chef de centre :'), 110, y);
  doc.setDrawColor(190); doc.rect(14, y + 2, 85, 18); doc.rect(110, y + 2, 85, 18);
  return y + 26;
}

export async function exportPdf(api, period, agentId, filename) {
  const jsPDF = await loadPdf();
  const logo = await logoData();
  const rep = await api(`/report?period=${period}${agentId ? `&agent=${agentId}` : ''}`);
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  doc.setProperties({ title: `Bilan ${rep.label}` });
  if (agentId) {
    const a = rep.agents[0];
    const acts = (await api(`/activities?agent=${agentId}&from=${rep.from}&to=${rep.to}`)).slice().reverse();
    const y = header(doc, 'BILAN INDIVIDUEL DES ACTIVITÉS', rep.label, rep.centre_name, logo);
    if (a) agentSection(doc, y, rep, a, acts);
  } else {
    let y = header(doc, 'BILAN GÉNÉRAL DU CENTRE', rep.label, rep.centre_name, logo);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(12);
    doc.text(t(`Total des heures : ${H(rep.totalMin)}   -   ${rep.count} activité(s)   -   ${rep.agents.length} agent(s)`), 14, y);
    y += 5;
    const prov = rep.agents.filter(a => a.provisional && a.count).length;
    if (prov) { doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...RED); doc.text(t(`${prov} agent(s) avec bilan provisoire (synchronisation non confirmée après la fin de la période).`), 14, y); doc.setTextColor(...DARK); y += 4; }
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.text(t('Répartition par catégorie'), 14, y + 4);
    doc.setFont('helvetica', 'normal');
    doc.autoTable({ ...tableStyle, startY: y + 7, head: [['Catégorie', { content: 'Temps', styles: { halign: 'right' } }, { content: 'Part', styles: { halign: 'right' } }]], body: categoryRows(rep.rows, rep.totalMin, true), columnStyles: { 1: { cellWidth: 30 }, 2: { cellWidth: 22 } } });
    y = doc.lastAutoTable.finalY + 8;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.text(t('Heures par agent'), 14, y); doc.setFont('helvetica', 'normal');
    const short = n => t(n.length > 9 ? n.slice(0, 7) + '.' : n);
    const total = ['TOTAL', ...rep.mainCategories.map(m => H(rep.byMain[m.id] || 0)), H(rep.totalMin)].map(c => ({ content: c, styles: { fontStyle: 'bold', fillColor: [242, 242, 242] } }));
    doc.autoTable({
      ...tableStyle, startY: y + 3, styles: { ...tableStyle.styles, fontSize: 8, halign: 'right' },
      head: [['Agent', ...rep.mainCategories.map(m => short(m.name)), 'Total']],
      body: [...rep.agents.map(a => [t(a.name + (a.provisional && a.count ? ' *' : '')), ...rep.mainCategories.map(m => a.byMain[m.id] ? H(a.byMain[m.id]) : '-'), H(a.totalMin)]), total],
      columnStyles: { 0: { halign: 'left', cellWidth: 38 } },
    });
    if (rep.kind === 'year') {
      y = doc.lastAutoTable.finalY + 8;
      doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.text(t('Évolution mensuelle'), 14, y); doc.setFont('helvetica', 'normal');
      const months = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];
      doc.autoTable({ ...tableStyle, startY: y + 3, head: [['Mois', { content: 'Heures', styles: { halign: 'right' } }]], body: months.map((m, i) => [t(m), { content: H(rep.byMonth[`${rep.period}-${String(i + 1).padStart(2, '0')}`] || 0), styles: { halign: 'right' } }]) });
    }
    for (const a of rep.agents.filter(x => x.count)) {
      doc.addPage();
      agentSection(doc, header(doc, 'BILAN INDIVIDUEL DES ACTIVITÉS', rep.label, rep.centre_name, logo), rep, a, null);
    }
  }
  footer(doc, rep.generated_at);
  doc.save(filename);
}

export async function exportXlsx(api, period, agentId, filename) {
  await loadScript('./vendor/xlsx.mini.min.js');
  const XLSX = window.XLSX;
  const rep = await api(`/report?period=${period}${agentId ? `&agent=${agentId}` : ''}`);
  const acts = (await api(`/activities?from=${rep.from}&to=${rep.to}${agentId ? `&agent=${agentId}` : ''}`)).slice().reverse();
  const h = m => Math.round((m || 0) / 60 * 100) / 100;
  const wb = XLSX.utils.book_new();
  const ws1 = XLSX.utils.json_to_sheet(acts.map(a => ({
    Date: dateFr(a.date), Nom: a.last_name, Prénom: a.first_name, Catégorie: a.main_name, Activité: a.category_name,
    Début: a.start_time, Fin: a.end_time, 'Après minuit': a.overnight ? 'oui' : '', 'Durée (min)': a.duration_min, 'Durée (h)': h(a.duration_min),
    Commentaire: a.comment || '', Identifiant: a.id,
  })));
  ws1['!cols'] = [12, 18, 14, 22, 28, 8, 8, 12, 11, 10, 40, 38].map(w => ({ wch: w }));
  XLSX.utils.book_append_sheet(wb, ws1, 'Activités');
  const ws2 = XLSX.utils.json_to_sheet([
    ...rep.agents.map(a => ({ Agent: a.name, ...Object.fromEntries(rep.mainCategories.map(m => [`${m.name} (h)`, h(a.byMain[m.id])])), 'TOTAL (h)': h(a.totalMin), "Nb d'activités": a.count, 'Bilan provisoire': a.provisional ? 'oui' : 'non' })),
    { Agent: 'TOTAL', ...Object.fromEntries(rep.mainCategories.map(m => [`${m.name} (h)`, h(rep.byMain[m.id])])), 'TOTAL (h)': h(rep.totalMin), "Nb d'activités": rep.count },
  ]);
  ws2['!cols'] = [{ wch: 26 }, ...rep.mainCategories.map(() => ({ wch: 16 })), { wch: 10 }, { wch: 14 }, { wch: 15 }];
  XLSX.utils.book_append_sheet(wb, ws2, 'Bilan par agent');
  const rows3 = [];
  for (const r of rep.rows) {
    rows3.push({ Catégorie: r.name, Activité: '(total catégorie)', Heures: h(r.minutes), Minutes: r.minutes });
    for (const d of r.details) rows3.push({ Catégorie: r.name, Activité: d.name, Heures: h(d.minutes), Minutes: d.minutes });
  }
  const ws3 = XLSX.utils.json_to_sheet(rows3); ws3['!cols'] = [{ wch: 26 }, { wch: 30 }, { wch: 10 }, { wch: 10 }];
  XLSX.utils.book_append_sheet(wb, ws3, 'Bilan par catégorie');
  XLSX.writeFile(wb, filename);
}
