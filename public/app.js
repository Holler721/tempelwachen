'use strict';
/* Tempelwache – Oberfläche (reines JavaScript, kein Framework) */

const EMBLEM = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="30" fill="#0b0809" stroke="#c9a45c" stroke-width="2"/><circle cx="32" cy="32" r="25" fill="none" stroke="#7a0f15" stroke-width="1.5"/><path d="M32 9c-9 0-15 7-15 18v15c0 6 6 10 15 12 9-2 15-6 15-12V27C47 16 41 9 32 9z" fill="#b3171f" stroke="#c9a45c" stroke-width="1.5"/><path d="M25 23h14v5h-5v17h-4V28h-5z" fill="#0b0809"/><path d="M32 9v6" stroke="#c9a45c" stroke-width="2" stroke-linecap="round"/></svg>';

const state = { me: null, data: {}, pub: { name: 'Tempelwache', untertitel: 'Wächter des Jedi-Tempels' } };

/* ---------- Helfer ---------- */
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return e;
}
function svgEl(markup, cls) {
  const d = document.createElement('div');
  d.innerHTML = markup; // konstante Markup-Strings, keine Nutzerdaten
  const s = d.firstChild;
  if (cls) s.setAttribute('class', cls);
  return s;
}
const slug = (s) => String(s).toLowerCase().replace(/ß/g, 'ss').replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const badge = (t) => (t ? h('span', { class: 'badge b-' + slug(t) }, t) : '');
const fmtDate = (d) => (d ? new Date(d.length === 10 ? d + 'T00:00:00' : d).toLocaleDateString('de-DE') : '–');
const fmtTime = (d) => (d ? new Date(d).toLocaleString('de-DE') : '–');
const today = () => new Date().toISOString().slice(0, 10);

async function api(method, url, body) {
  const sends = method === 'POST' || method === 'PUT'; // der Server verlangt bei POST/PUT immer JSON (auch Abmelden ohne Inhalt)
  const r = await fetch(url, {
    method, credentials: 'same-origin',
    headers: body || sends ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : (sends ? '{}' : undefined),
  });
  let data = null;
  try { data = await r.json(); } catch { /* leer */ }
  if (!r.ok) {
    if (r.status === 401 && state.me) { state.me = null; render(); }
    if (r.status === 403 && data && data.code === 'must_change' && state.me && !state.me.mustChange) { state.me.mustChange = true; render(); }
    throw new Error((data && data.error) || 'Fehler ' + r.status);
  }
  return data;
}

function toast(msg, err) {
  let box = document.querySelector('.toasts');
  if (!box) { box = h('div', { class: 'toasts' }); document.body.append(box); }
  const t = h('div', { class: 'toast' + (err ? ' err' : '') }, msg);
  box.append(t);
  setTimeout(() => t.remove(), 3800);
}
const fail = (e) => toast(e.message, true);

function confirmBox(text, onYes) {
  openModal('Bestätigung', h('p', null, text), [
    h('button', { class: 'btn ghost', onclick: closeModal }, 'Abbrechen'),
    h('button', { class: 'btn danger', onclick: () => { closeModal(); onYes(); } }, 'Ja, löschen'),
  ]);
}

/* ---------- Modal ---------- */
function closeModal() { document.querySelector('.overlay')?.remove(); }
function openModal(title, body, buttons) {
  closeModal();
  const ov = h('div', { class: 'overlay', onmousedown: (e) => { if (e.target === ov) closeModal(); } },
    h('div', { class: 'modal', role: 'dialog', 'aria-label': title },
      h('header', null, h('h2', null, title), h('button', { class: 'x', onclick: closeModal, 'aria-label': 'Schließen' }, '×')),
      h('div', { class: 'body' }, body),
      buttons && buttons.length ? h('footer', null, buttons) : null));
  document.body.append(ov);
  return ov;
}

/* Formular-Dialog. fields: {name,label,type,options,full,required,list} */
function formModal({ title, fields, values = {}, submitLabel = 'Speichern', onSubmit, extraButtons = [] }) {
  const inputs = {};
  const grid = h('div', { class: 'formgrid' });
  for (const f of fields) {
    let input;
    const val = values[f.name] ?? f.default ?? '';
    if (f.type === 'textarea') {
      input = h('textarea', { name: f.name }); input.value = val;
    } else if (f.type === 'select') {
      input = h('select', { name: f.name }, (f.options || []).map((o) => {
        const ov = typeof o === 'object' ? o.v : o;
        const ol = typeof o === 'object' ? o.l : o;
        return h('option', { value: ov }, ol);
      }));
      input.value = val;
      if (input.value !== String(val) && input.options.length) input.selectedIndex = 0;
    } else if (f.type === 'checks') {
      const chosen = new Set(Array.isArray(val) ? val : []);
      input = h('div', { class: 'checks' }, (f.options || []).length
        ? f.options.map((o) => h('label', null, h('input', { type: 'checkbox', value: o.v, checked: chosen.has(o.v) || null }), o.l))
        : h('span', { class: 'muted' }, 'Noch keine Einträge vorhanden.'));
    } else {
      input = h('input', { name: f.name, type: f.type || 'text', autocomplete: 'off', list: f.datalist ? 'dl-' + f.name : null });
      input.value = val;
    }
    if (f.required && f.type !== 'checks') input.required = true;
    if (f.disabled) input.disabled = true;
    inputs[f.name] = { input, f };
    grid.append(h('label', { class: 'f' + (f.full ? ' full' : '') }, h('span', null, f.label + (f.required ? ' *' : '')), input,
      f.datalist ? h('datalist', { id: 'dl-' + f.name }, f.datalist.map((o) => h('option', { value: o }))) : null));
  }
  const form = h('form', { novalidate: false }, grid);
  const collect = () => {
    const out = {};
    for (const [name, { input, f }] of Object.entries(inputs)) {
      out[name] = f.type === 'checks' ? [...input.querySelectorAll('input:checked')].map((c) => c.value) : input.value;
    }
    return out;
  };
  const submit = async () => {
    if (!form.reportValidity()) return;
    try { await onSubmit(collect()); closeModal(); } catch (e) { fail(e); }
  };
  form.addEventListener('submit', (e) => { e.preventDefault(); submit(); });
  openModal(title, form, [
    ...extraButtons,
    h('button', { class: 'btn ghost', type: 'button', onclick: closeModal }, 'Abbrechen'),
    h('button', { class: 'btn', type: 'button', onclick: submit }, submitLabel),
  ]);
  setTimeout(() => form.querySelector('input,select,textarea')?.focus(), 30);
}

/* ---------- Daten ---------- */
const COLLECTIONS = ['akten', 'regeln', 'personen', 'wachen', 'fortbildungen', 'ankuendigungen'];
async function loadAll() {
  const results = await Promise.all(COLLECTIONS.map((c) => api('GET', '/api/' + c)));
  COLLECTIONS.forEach((c, i) => { state.data[c] = results[i]; });
}
async function reload(view) { await loadAll(); renderView(view); }
const can = (col, what) => !!state.me?.perms?.[col]?.[what];
const personName = (id) => state.data.personen.find((p) => p.id === id)?.name;
// TW-Nummer steht überall vorn; der Name folgt nur, wenn er sichtbar ist (echte Kontonamen sieht nur die Tempelwachen Leitung aufwärts)
const wLabel = (w) => (w.twNummer ? w.twNummer + (w.name && w.name !== w.twNummer ? ' · ' + w.name : '') : w.name);
// Standard-Sortierung überall: höchster Rang zuerst, innerhalb eines Rangs nach TW-Nummer bzw. Name
const rankIdx = (list, r) => list.indexOf(r);
const wSort = (a, b) => rankIdx(state.me.enums.wachenRang, b.rang) - rankIdx(state.me.enums.wachenRang, a.rang)
  || String(a.twNummer || '').localeCompare(String(b.twNummer || ''), 'de', { numeric: true }) || a.name.localeCompare(b.name, 'de');
const pRank = (r) => (r === 'Sonstige' ? -1 : rankIdx(state.me.enums.personRang, r));
const pSort = (a, b) => pRank(b.rang) - pRank(a.rang) || a.name.localeCompare(b.name, 'de');
const wachenName = (id) => { const w = state.data.wachen.find((x) => x.id === id); return w ? wLabel(w) : undefined; };

/* ---------- Tabellen-Baustein ---------- */
function table(cols, rows, onRow, emptyText) {
  if (!rows.length) return h('div', { class: 'tablewrap' }, h('div', { class: 'empty' }, emptyText || 'Keine Einträge vorhanden.'));
  return h('div', { class: 'tablewrap' }, h('table', null,
    h('thead', null, h('tr', null, cols.map((c) => h('th', null, c.label)))),
    h('tbody', null, rows.map((r) => h('tr', { class: onRow ? 'click' : null, onclick: onRow ? () => onRow(r) : null },
      cols.map((c) => h('td', { class: c.cls }, c.get(r))))))));
}
function searchBar({ placeholder, onChange, filter, newBtn }) {
  const q = h('input', { class: 'grow', type: 'search', placeholder: placeholder || 'Suchen …', oninput: () => onChange(q.value, sel?.value) });
  const sel = filter ? h('select', { style: 'width:auto', onchange: () => onChange(q.value, sel.value) },
    h('option', { value: '' }, filter.label), filter.options.map((o) => h('option', { value: o }, o))) : null;
  return h('div', { class: 'toolbar' }, q, sel, newBtn);
}
const matches = (obj, q, keys) => !q || keys.some((k) => String(obj[k] ?? '').toLowerCase().includes(q.toLowerCase()));
function pageHead(title, sub, right) {
  return h('div', { class: 'pagehead' }, h('div', null, h('h1', null, title), sub ? h('p', null, sub) : null), right);
}
function detail(rows) {
  return h('dl', { class: 'kv' }, rows.filter((r) => r).map(([k, v]) => [h('dt', null, k), h('dd', null, v || '–')]));
}
function metaLine(r) {
  return h('p', { class: 'muted', style: 'font-size:12px;margin:0' },
    `Angelegt ${fmtTime(r.created)}${r.createdBy ? ' von ' + r.createdBy : ''}` + (r.updated ? ` · Zuletzt bearbeitet ${fmtTime(r.updated)} von ${r.updatedBy}` : ''));
}
function delBtn(col, rec, label, view) {
  return can(col, 'del') ? h('button', { class: 'btn danger', onclick: () => confirmBox(`„${label}“ wirklich löschen?`, async () => {
    try { await api('DELETE', `/api/${col}/${rec.id}`); toast('Gelöscht'); await reload(view); } catch (e) { fail(e); }
  }) }, 'Löschen') : null;
}
function editBtn(col, fn) { return can(col, 'update') ? h('button', { class: 'btn', onclick: fn }, 'Bearbeiten') : null; }

/* ================================================================== */
/* Ansichten                                                           */
/* ================================================================== */
const VIEWS = {};

/* ---------- Start ---------- */
VIEWS.start = () => {
  const d = state.data, s = state.me.settings;
  const open = d.akten.filter((a) => ['Offen', 'Festgenommen', 'In Haft'].includes(a.status)).length;
  const stats = [
    ['Offene Akten', open], ['Inhaftiert', d.personen.filter((p) => p.status === 'In Haft').length],
    ['Gesuchte Personen', d.personen.filter((p) => p.status === 'Gesucht').length],
    ['Wachen im Dienst', d.wachen.filter((w) => w.status === 'Im Dienst').length],
    ['Geplante Fortbildungen', d.fortbildungen.filter((f) => f.status === 'Geplant').length],
  ];
  const latest = [...d.akten].sort((a, b) => (b.created || '').localeCompare(a.created || '')).slice(0, 6);
  const wanted = d.personen.filter((p) => p.status === 'Gesucht').sort(pSort);
  const anns = [...d.ankuendigungen].sort((a, b) => (b.created || '').localeCompare(a.created || ''));

  const annForm = () => formModal({
    title: 'Neue Ankündigung', fields: [{ name: 'titel', label: 'Titel', required: true, full: true }, { name: 'text', label: 'Text', type: 'textarea', full: true }],
    onSubmit: async (v) => { await api('POST', '/api/ankuendigungen', v); toast('Ankündigung veröffentlicht'); await reload('start'); },
  });

  return h('div', null,
    pageHead('Start', `Angemeldet als ${state.me.displayName} · ${state.me.label}`),
    h('div', { class: 'banner' }, h('h2', null, s.name), h('p', { style: 'margin:0' }, s.willkommen || s.untertitel)),
    h('div', { class: 'grid stats' }, stats.map(([l, v]) => h('div', { class: 'card stat' }, h('div', { class: 'v' }, v), h('div', { class: 'l' }, l)))),
    h('div', { class: 'grid cols2' },
      h('div', { class: 'card' }, h('h3', null, 'Neueste Strafakten'),
        latest.length ? table([
          { label: 'Aktenzeichen', cls: 'mono', get: (a) => a.aktenzeichen }, { label: 'Person', get: (a) => a.personName },
          { label: 'Vergehen', get: (a) => a.vergehen }, { label: 'Status', get: (a) => badge(a.status) },
        ], latest, () => go('akten')) : h('div', { class: 'empty' }, 'Noch keine Akten angelegt.')),
      h('div', { class: 'grid' },
        h('div', { class: 'card' }, h('h3', null, 'Fahndungsliste'),
          wanted.length ? h('ul', { class: 'list' }, wanted.map((p) => h('li', null, h('span', null, p.name, h('br'), h('small', { class: 'muted' }, p.rang)), badge('Gesucht'))))
            : h('div', { class: 'muted' }, 'Aktuell wird niemand gesucht.')),
        h('div', { class: 'card ann' }, h('h3', null, 'Ankündigungen'),
          can('ankuendigungen', 'create') ? h('p', null, h('button', { class: 'btn sm', onclick: annForm }, '+ Neue Ankündigung')) : null,
          anns.length ? h('ul', { class: 'list' }, anns.slice(0, 5).map((a) => h('li', null,
            h('div', null, h('h4', null, a.titel), h('p', null, a.text), h('small', null, `${fmtDate(a.created)} · ${a.createdBy || ''}`)),
            can('ankuendigungen', 'del') ? h('button', { class: 'btn danger sm', onclick: () => confirmBox('Ankündigung löschen?', async () => {
              try { await api('DELETE', '/api/ankuendigungen/' + a.id); await reload('start'); } catch (e) { fail(e); }
            }) }, '×') : null)))
            : h('div', { class: 'muted' }, 'Keine Ankündigungen.')))));
};

/* ---------- Strafregister ---------- */
function aktenFields(values) {
  const E = state.me.enums;
  return [
    { name: 'personId', label: 'Person (aus Personenregister)', type: 'select', full: true,
      options: [{ v: '', l: '— nicht im Register / freie Eingabe —' }, ...state.data.personen.map((p) => ({ v: p.id, l: p.name }))] },
    { name: 'personName', label: 'Name (falls nicht im Register)', full: true },
    { name: 'vergehen', label: 'Vergehen / Kodexbruch', required: true, full: true },
    { name: 'regelId', label: 'Verstoß gegen Regel', type: 'select', full: true,
      options: [{ v: '', l: '— keine Zuordnung —' }, ...state.data.regeln.map((r) => ({ v: r.id, l: `${r.nummer} – ${r.titel}` }))] },
    { name: 'schwere', label: 'Schweregrad', type: 'select', options: E.schwere },
    { name: 'status', label: 'Status', type: 'select', options: E.aktenStatus },
    { name: 'datum', label: 'Datum', type: 'date', default: today() },
    { name: 'ort', label: 'Ort des Vorfalls' },
    { name: 'wache', label: 'Festnehmende Wache', default: state.me.displayName, full: true },
    { name: 'beschreibung', label: 'Beschreibung des Vorfalls', type: 'textarea', full: true },
    { name: 'strafmass', label: 'Strafmaß / Urteil', type: 'textarea', full: true },
  ];
}
function openAkte(a) {
  const regel = state.data.regeln.find((r) => r.id === a.regelId);
  openModal(`Akte ${a.aktenzeichen}`, h('div', null,
    detail([['Person', a.personName], ['Vergehen', a.vergehen],
      ['Regel', regel ? `${regel.nummer} – ${regel.titel}` : ''], ['Schweregrad', badge(a.schwere)], ['Status', badge(a.status)],
      ['Datum', fmtDate(a.datum)], ['Ort', a.ort], ['Wache', a.wache], ['Beschreibung', a.beschreibung], ['Strafmaß', a.strafmass]]),
    metaLine(a)),
  [delBtn('akten', a, a.aktenzeichen, 'akten'),
    editBtn('akten', () => editAkte(a))]);
}
function editAkte(a) {
  formModal({ title: `Akte ${a.aktenzeichen} bearbeiten`, fields: aktenFields(a), values: a,
    onSubmit: async (v) => { await api('PUT', '/api/akten/' + a.id, v); toast('Akte gespeichert'); await reload('akten'); } });
}
function newAkte(prefill = {}) {
  formModal({ title: 'Neue Strafakte', fields: aktenFields(), values: prefill, submitLabel: 'Akte anlegen',
    onSubmit: async (v) => { const r = await api('POST', '/api/akten', v); toast('Akte ' + r.aktenzeichen + ' angelegt'); await reload('akten'); } });
}
VIEWS.akten = () => {
  const E = state.me.enums;
  const holder = h('div');
  const draw = (q = '', st = '') => {
    const rows = [...state.data.akten].filter((a) => (!st || a.status === st) && matches(a, q, ['aktenzeichen', 'personName', 'vergehen', 'wache', 'ort']))
      .sort((a, b) => (b.aktenzeichen || '').localeCompare(a.aktenzeichen || ''));
    holder.replaceChildren(table([
      { label: 'Aktenzeichen', cls: 'mono', get: (a) => a.aktenzeichen }, { label: 'Person', get: (a) => a.personName },
      { label: 'Vergehen', get: (a) => a.vergehen }, { label: 'Schwere', get: (a) => badge(a.schwere) },
      { label: 'Status', get: (a) => badge(a.status) }, { label: 'Datum', get: (a) => fmtDate(a.datum) }, { label: 'Wache', get: (a) => a.wache },
    ], rows, openAkte, 'Keine Akten gefunden.'));
  };
  const el = h('div', null,
    pageHead('Strafregister', 'Strafakten zu Festnahmen und Verstößen gegen den Kodex'),
    searchBar({ placeholder: 'Aktenzeichen, Person, Vergehen …', onChange: draw, filter: { label: 'Alle Status', options: E.aktenStatus },
      newBtn: can('akten', 'create') ? h('button', { class: 'btn', onclick: () => newAkte() }, '+ Neue Akte') : null }),
    holder);
  draw();
  return el;
};

/* ---------- Regelwerk ---------- */
function regelFields() {
  const cats = [...new Set(state.data.regeln.map((r) => r.kategorie).filter(Boolean))];
  return [
    { name: 'nummer', label: 'Nummer / Paragraph', required: true }, { name: 'kategorie', label: 'Kategorie', datalist: cats },
    { name: 'titel', label: 'Titel', required: true, full: true },
    { name: 'text', label: 'Wortlaut der Regel', type: 'textarea', full: true },
    { name: 'schwere', label: 'Schweregrad bei Verstoß', type: 'select', options: state.me.enums.schwere },
    { name: 'strafrahmen', label: 'Strafrahmen' },
  ];
}
VIEWS.regeln = () => {
  const holder = h('div');
  const draw = (q = '') => {
    const rows = state.data.regeln.filter((r) => matches(r, q, ['nummer', 'titel', 'text', 'kategorie']));
    holder.replaceChildren();
    if (!rows.length) { holder.append(h('div', { class: 'tablewrap' }, h('div', { class: 'empty' }, state.data.regeln.length ? 'Keine Regel gefunden.' : 'Das Regelwerk ist noch leer.'))); return; }
    const groups = {};
    rows.forEach((r) => { (groups[r.kategorie || 'Allgemein'] ||= []).push(r); });
    for (const cat of Object.keys(groups).sort()) {
      holder.append(h('div', { class: 'catname' }, cat));
      groups[cat].sort((a, b) => a.nummer.localeCompare(b.nummer, 'de', { numeric: true })).forEach((r) => holder.append(
        h('div', { class: 'rule' },
          h('div', { class: 'rh' }, h('span', { class: 'mono' }, r.nummer), h('h3', null, r.titel), badge(r.schwere)),
          h('div', { style: 'white-space:pre-wrap' }, r.text || ''),
          r.strafrahmen ? h('div', { class: 'strafe' }, 'Strafrahmen: ' + r.strafrahmen) : null,
          (can('regeln', 'update') || can('regeln', 'del')) ? h('div', { style: 'margin-top:10px;display:flex;gap:8px' },
            editBtn('regeln', () => formModal({ title: 'Regel bearbeiten', fields: regelFields(), values: r,
              onSubmit: async (v) => { await api('PUT', '/api/regeln/' + r.id, v); toast('Regel gespeichert'); await reload('regeln'); } })),
            delBtn('regeln', r, `${r.nummer} – ${r.titel}`, 'regeln')) : null)));
    }
  };
  const el = h('div', null,
    pageHead('Regelwerk der Jedi', 'Kodex und Tempelordnung, nach denen die Tempelwache handelt'),
    searchBar({ placeholder: 'Regeln durchsuchen …', onChange: draw,
      newBtn: can('regeln', 'create') ? h('button', { class: 'btn', onclick: () => formModal({ title: 'Neue Regel', fields: regelFields(), submitLabel: 'Regel anlegen',
        onSubmit: async (v) => { await api('POST', '/api/regeln', v); toast('Regel angelegt'); await reload('regeln'); } }) }, '+ Neue Regel') : null }),
    holder);
  draw();
  return el;
};

/* ---------- Personenregister ---------- */
function personFields() {
  const E = state.me.enums;
  return [
    { name: 'name', label: 'Name', required: true, full: true }, { name: 'spezies', label: 'Spezies' },
    { name: 'rang', label: 'Rang im Orden', type: 'select', options: E.personRang },
    { name: 'status', label: 'Status', type: 'select', options: E.personStatus }, { name: 'zugehoerigkeit', label: 'Zugehörigkeit (z. B. Zweig, Meister)' },
    { name: 'notizen', label: 'Notizen', type: 'textarea', full: true },
  ];
}
function openPerson(p) {
  const akten = state.data.akten.filter((a) => a.personId === p.id);
  openModal(p.name, h('div', null,
    detail([['Spezies', p.spezies], ['Rang', p.rang], ['Status', badge(p.status)], ['Zugehörigkeit', p.zugehoerigkeit], ['Notizen', p.notizen]]),
    h('h3', { style: 'font-size:14px;color:var(--gold);margin:6px 0 8px' }, `Akten (${akten.length})`),
    akten.length ? table([{ label: 'Aktenzeichen', cls: 'mono', get: (a) => a.aktenzeichen }, { label: 'Vergehen', get: (a) => a.vergehen }, { label: 'Status', get: (a) => badge(a.status) }],
      akten, (a) => openAkte(a)) : h('div', { class: 'muted' }, 'Keine Akten zu dieser Person.'),
    h('div', { style: 'margin-top:12px' }, metaLine(p))),
  [delBtn('personen', p, p.name, 'personen'),
    can('akten', 'create') ? h('button', { class: 'btn ghost', onclick: () => { closeModal(); newAkte({ personId: p.id }); } }, '+ Akte anlegen') : null,
    editBtn('personen', () => formModal({ title: 'Person bearbeiten', fields: personFields(), values: p,
      onSubmit: async (v) => { await api('PUT', '/api/personen/' + p.id, v); toast('Person gespeichert'); await reload('personen'); } }))]);
}
VIEWS.personen = () => {
  const holder = h('div');
  const draw = (q = '', st = '') => {
    const rows = state.data.personen.filter((p) => (!st || p.status === st) && matches(p, q, ['name', 'spezies', 'rang', 'zugehoerigkeit'])).sort(pSort);
    holder.replaceChildren(table([
      { label: 'Name', get: (p) => p.name }, { label: 'Spezies', get: (p) => p.spezies }, { label: 'Rang', get: (p) => p.rang },
      { label: 'Zugehörigkeit', get: (p) => p.zugehoerigkeit }, { label: 'Status', get: (p) => badge(p.status) },
      { label: 'Akten', get: (p) => state.data.akten.filter((a) => a.personId === p.id).length },
    ], rows, openPerson, 'Keine Personen gefunden.'));
  };
  const el = h('div', null,
    pageHead('Personenregister', 'Alle erfassten Mitglieder und Personen des Ordens'),
    searchBar({ placeholder: 'Name, Spezies, Rang …', onChange: draw, filter: { label: 'Alle Status', options: state.me.enums.personStatus },
      newBtn: can('personen', 'create') ? h('button', { class: 'btn', onclick: () => formModal({ title: 'Person erfassen', fields: personFields(), submitLabel: 'Erfassen',
        onSubmit: async (v) => { await api('POST', '/api/personen', v); toast('Person erfasst'); await reload('personen'); } }) }, '+ Person erfassen') : null }),
    holder);
  draw();
  return el;
};

/* ---------- Wachen-Register ---------- */
function wachenFields(w) {
  const E = state.me.enums;
  const linked = !!(w && w.userId);
  return [
    { name: 'name', label: linked ? 'Name (automatisch aus Personal)' : 'Name', required: true, full: true, disabled: linked },
    { name: 'rang', label: linked ? 'Rang (automatisch aus Personal)' : 'Rang', type: 'select', options: E.wachenRang, disabled: linked },
    { name: 'twNummer', label: 'TW-Nummer (leer lassen = automatisch)' }, { name: 'status', label: 'Status', type: 'select', options: E.wachenStatus },
    { name: 'einheit', label: 'Einheit / Posten' }, { name: 'eintritt', label: 'Eintrittsdatum', type: 'date' },
    { name: 'notizen', label: 'Notizen', type: 'textarea', full: true },
  ];
}
/* Fortbildungs-Zuordnung (gemeinsam für Wachen- und Fortbildungs-Ansicht) */
const isDone = (f, wid) => !!(f.abschluesse && f.abschluesse[wid]);
function trainStats(wid) {
  const mine = state.data.fortbildungen.filter((f) => (f.teilnehmer || []).includes(wid));
  return { total: mine.length, done: mine.filter((f) => isDone(f, wid)).length };
}
async function ftAction(fid, wid, action, datum, reopen) {
  try {
    await api('POST', `/api/fortbildungen/${fid}/teilnehmer`, { wacheId: wid, action, datum });
    await loadAll(); renderView(); reopen();
  } catch (e) { fail(e); }
}
function markDone(fid, wid, reopen) {
  formModal({ title: 'Als erledigt markieren', submitLabel: 'Erledigt',
    fields: [{ name: 'datum', label: 'Erledigt am', type: 'date', default: today(), required: true, full: true }],
    onSubmit: async (v) => {
      await api('POST', `/api/fortbildungen/${fid}/teilnehmer`, { wacheId: wid, action: 'erledigt', datum: v.datum });
      await loadAll(); renderView(); setTimeout(reopen, 0); // das Formular schließt sich danach selbst
    } });
}
const doneBadge = (f, wid) => (isDone(f, wid) ? h('span', { class: 'badge b-erledigt' }, 'Erledigt am ' + fmtDate(f.abschluesse[wid].datum)) : h('span', { class: 'badge b-offen' }, 'Offen'));
function addPicker(label, options, onAdd) {
  const sel = h('select', null, options.map((o) => h('option', { value: o.v }, o.l)));
  return h('div', { class: 'inline-add' }, sel, h('button', { class: 'btn sm', onclick: () => sel.value && onAdd(sel.value) }, label));
}

function openWache(w) {
  const reopen = () => { const f = state.data.wachen.find((x) => x.id === w.id); if (f) openWache(f); else closeModal(); };
  const canEdit = can('fortbildungen', 'update');
  const mine = state.data.fortbildungen.filter((f) => (f.teilnehmer || []).includes(w.id)).sort((a, b) => (b.datum || '').localeCompare(a.datum || ''));
  const st = trainStats(w.id);
  const avail = state.data.fortbildungen.filter((f) => !(f.teilnehmer || []).includes(w.id) && f.status !== 'Abgesagt');

  const trainings = h('div', null,
    h('h3', { class: 'sub' }, `Fortbildungen (${st.done} von ${st.total} erledigt)`),
    mine.length ? table([
      { label: 'Fortbildung', get: (f) => f.titel }, { label: 'Datum', get: (f) => fmtDate(f.datum) }, { label: 'Stand', get: (f) => doneBadge(f, w.id) },
      canEdit ? { label: '', get: (f) => h('div', { class: 'actions' },
        isDone(f, w.id) ? h('button', { class: 'btn ghost sm', onclick: () => ftAction(f.id, w.id, 'zurueck', null, reopen) }, 'Zurücksetzen')
          : h('button', { class: 'btn sm', onclick: () => markDone(f.id, w.id, reopen) }, 'Erledigt'),
        h('button', { class: 'btn danger sm', onclick: () => ftAction(f.id, w.id, 'remove', null, reopen), title: 'Fortbildung von dieser Wache entfernen' }, '×')) } : null,
    ].filter(Boolean), mine) : h('div', { class: 'muted' }, 'Dieser Wache sind noch keine Fortbildungen zugeordnet.'),
    canEdit && avail.length ? addPicker('+ Fortbildung hinzufügen', [{ v: '', l: '— Fortbildung wählen —' }, ...avail.map((f) => ({ v: f.id, l: `${f.titel} (${fmtDate(f.datum)})` }))],
      (fid) => ftAction(fid, w.id, 'add', null, reopen)) : null);

  openModal(wLabel(w), h('div', null,
    detail([['TW-Nummer', w.twNummer], ['Rang', w.rang], ['Status', badge(w.status)], ['Einheit', w.einheit], ['Eintritt', fmtDate(w.eintritt)], ['Notizen', w.notizen],
      w.userId ? ['Konto', 'Verknüpft mit dem Personal. Name und Rang werden automatisch übernommen.'] : null]),
    trainings, h('div', { style: 'margin-top:14px' }, metaLine(w))),
  [w.userId ? null : delBtn('wachen', w, wLabel(w), 'wachen'),
    editBtn('wachen', () => formModal({ title: 'Wache bearbeiten', fields: wachenFields(w), values: w,
      onSubmit: async (v) => { await api('PUT', '/api/wachen/' + w.id, v); toast('Wache gespeichert'); await reload('wachen'); } }))]);
}
VIEWS.wachen = () => {
  const holder = h('div');
  const draw = (q = '', st = '') => {
    const rows = state.data.wachen.filter((w) => (!st || w.status === st) && matches(w, q, ['twNummer', 'name', 'rang', 'einheit'])).sort(wSort);
    holder.replaceChildren(table([
      { label: 'TW-Nummer', cls: 'mono', get: (w) => w.twNummer || '–' }, { label: 'Name', get: (w) => (w.name === w.twNummer ? '–' : w.name) }, { label: 'Rang', get: (w) => w.rang },
      { label: 'Einheit', get: (w) => w.einheit }, { label: 'Status', get: (w) => badge(w.status) }, { label: 'Eintritt', get: (w) => fmtDate(w.eintritt) },
      { label: 'Fortbildungen', get: (w) => { const s = trainStats(w.id); return s.total ? `${s.done}/${s.total} erledigt` : '–'; } },
    ], rows, openWache, 'Keine Wachen gefunden.'));
  };
  const el = h('div', null,
    pageHead('Wachen-Register', 'Alle Mitglieder der Tempelwache mit Rang und Einsatzstatus'),
    searchBar({ placeholder: 'Name, Rang, Abzeichen …', onChange: draw, filter: { label: 'Alle Status', options: state.me.enums.wachenStatus },
      newBtn: can('wachen', 'create') ? h('button', { class: 'btn', onclick: () => formModal({ title: 'Wache eintragen', fields: wachenFields(), submitLabel: 'Eintragen',
        onSubmit: async (v) => { await api('POST', '/api/wachen', v); toast('Wache eingetragen'); await reload('wachen'); } }) }, '+ Wache eintragen') : null }),
    holder);
  draw();
  return el;
};

/* ---------- Fortbildungen ---------- */
function fortFields() {
  return [
    { name: 'titel', label: 'Titel', required: true, full: true }, { name: 'ausbilder', label: 'Ausbilder' },
    { name: 'datum', label: 'Datum', type: 'date', default: today() }, { name: 'ort', label: 'Ort' },
    { name: 'status', label: 'Status', type: 'select', options: state.me.enums.fortStatus },
    { name: 'beschreibung', label: 'Inhalt / Beschreibung', type: 'textarea', full: true },
    { name: 'teilnehmer', label: 'Teilnehmer (aus Wachen-Register)', type: 'checks', full: true, options: [...state.data.wachen].sort(wSort).map((w) => ({ v: w.id, l: wLabel(w) })) },
  ];
}
function openFort(f) {
  const reopen = () => { const x = state.data.fortbildungen.find((y) => y.id === f.id); if (x) openFort(x); else closeModal(); };
  const canEdit = can('fortbildungen', 'update');
  const members = (f.teilnehmer || []).map((id) => state.data.wachen.find((w) => w.id === id)).filter(Boolean).sort(wSort);
  const doneCount = members.filter((w) => isDone(f, w.id)).length;
  const avail = state.data.wachen.filter((w) => !(f.teilnehmer || []).includes(w.id)).sort(wSort);
  openModal(f.titel, h('div', null,
    detail([['Status', badge(f.status)], ['Datum', fmtDate(f.datum)], ['Ausbilder', f.ausbilder], ['Ort', f.ort], ['Inhalt', f.beschreibung]]),
    h('h3', { class: 'sub' }, `Teilnehmer (${doneCount} von ${members.length} erledigt)`),
    members.length ? table([
      { label: 'Wache', get: (w) => wLabel(w) }, { label: 'Rang', get: (w) => w.rang }, { label: 'Stand', get: (w) => doneBadge(f, w.id) },
      canEdit ? { label: '', get: (w) => h('div', { class: 'actions' },
        isDone(f, w.id) ? h('button', { class: 'btn ghost sm', onclick: () => ftAction(f.id, w.id, 'zurueck', null, reopen) }, 'Zurücksetzen')
          : h('button', { class: 'btn sm', onclick: () => markDone(f.id, w.id, reopen) }, 'Erledigt'),
        h('button', { class: 'btn danger sm', onclick: () => ftAction(f.id, w.id, 'remove', null, reopen), title: 'Teilnehmer entfernen' }, '×')) } : null,
    ].filter(Boolean), members) : h('div', { class: 'muted' }, 'Noch keine Teilnehmer zugeordnet.'),
    canEdit && avail.length ? addPicker('+ Wache hinzufügen', [{ v: '', l: '— Wache wählen —' }, ...avail.map((w) => ({ v: w.id, l: `${wLabel(w)} (${w.rang})` }))],
      (wid) => ftAction(f.id, wid, 'add', null, reopen)) : null,
    h('div', { style: 'margin-top:14px' }, metaLine(f))),
  [delBtn('fortbildungen', f, f.titel, 'fortbildungen'),
    editBtn('fortbildungen', () => formModal({ title: 'Fortbildung bearbeiten', fields: fortFields(), values: f,
      onSubmit: async (v) => { await api('PUT', '/api/fortbildungen/' + f.id, v); toast('Fortbildung gespeichert'); await reload('fortbildungen'); } }))]);
}
VIEWS.fortbildungen = () => {
  const holder = h('div');
  const draw = (q = '', st = '') => {
    const rows = state.data.fortbildungen.filter((f) => (!st || f.status === st) && matches(f, q, ['titel', 'ausbilder', 'ort'])).sort((a, b) => (b.datum || '').localeCompare(a.datum || ''));
    holder.replaceChildren(table([
      { label: 'Titel', get: (f) => f.titel }, { label: 'Datum', get: (f) => fmtDate(f.datum) }, { label: 'Ausbilder', get: (f) => f.ausbilder },
      { label: 'Ort', get: (f) => f.ort },
      { label: 'Erledigt', get: (f) => { const t = (f.teilnehmer || []).filter((id) => state.data.wachen.some((w) => w.id === id)); return t.length ? `${t.filter((id) => isDone(f, id)).length}/${t.length}` : '–'; } },
      { label: 'Status', get: (f) => badge(f.status) },
    ], rows, openFort, 'Keine Fortbildungen gefunden.'));
  };
  const el = h('div', null,
    pageHead('Fortbildungen', 'Schulungen und Ausbildungen der Tempelwache'),
    searchBar({ placeholder: 'Titel, Ausbilder …', onChange: draw, filter: { label: 'Alle Status', options: state.me.enums.fortStatus },
      newBtn: can('fortbildungen', 'create') ? h('button', { class: 'btn', onclick: () => formModal({ title: 'Neue Fortbildung', fields: fortFields(), submitLabel: 'Anlegen',
        onSubmit: async (v) => { await api('POST', '/api/fortbildungen', v); toast('Fortbildung angelegt'); await reload('fortbildungen'); } }) }, '+ Neue Fortbildung') : null }),
    holder);
  draw();
  return el;
};

/* ---------- Personal (Konten) ---------- */
VIEWS.personal = () => {
  const holder = h('div');
  const logHolder = h('div');
  // einstellbar sind nur die Stufen 1–6 (bis Tempelwachen Leitung) und nur unterhalb der eigenen Stufe; 7 = Owner, 8 = Mace Windu
  const levelOpts = Object.entries(state.me.levels).filter(([k]) => Number(k) <= 6 && Number(k) < state.me.level).map(([k, l]) => ({ v: k, l }));
  const mayTouch = (u) => u.level < 8 && (u.id === state.me.id || u.level < state.me.level);

  const load = async () => {
    try {
      const users = await api('GET', '/api/users');
      holder.replaceChildren(table([
        { label: 'TW-Nummer', get: (u) => u.tw || '–', cls: 'mono' },
        ...(state.me.perms.seeNames ? [{ label: 'Benutzer', get: (u) => u.username, cls: 'mono' }, { label: 'Anzeigename', get: (u) => u.displayName }] : []),
        { label: 'Rechtestufe', get: (u) => u.label },
        { label: 'Art', get: (u) => badge(u.hub ? 'Hub' : 'Lokal') },
        { label: 'Status', get: (u) => badge(!u.active ? 'Gesperrt' : u.hubBlocked ? 'Vom Hub gesperrt' : 'Aktiv') }, { label: 'Letzter Login', get: (u) => fmtTime(u.lastLogin) },
      ], [...users].sort((a, b) => b.level - a.level || String(a.tw || a.username).localeCompare(String(b.tw || b.username), 'de', { numeric: true })), (u) => openUser(u), 'Keine Konten.'));
      const log = await api('GET', '/api/log');
      logHolder.replaceChildren(log.length ? table([{ label: 'Zeit', get: (l) => fmtTime(l.time) }, { label: 'Wer', get: (l) => l.user }, { label: 'Aktion', get: (l) => l.text }], log.slice(0, 60))
        : h('div', { class: 'tablewrap' }, h('div', { class: 'empty' }, 'Noch keine Einträge.')));
    } catch (e) { fail(e); }
  };
  const openUser = (u) => {
    if (u.level >= 8) { toast('Das Mace-Windu-Konto ist unantastbar', true); return; }
    if (!mayTouch(u)) { toast('Keine Berechtigung für dieses Konto', true); return; }
    const isOwner = u.level === 7;
    const locked = isOwner || u.id === state.me.id; // Stufe nicht änderbar
    formModal({
      title: 'Konto: ' + u.username, values: { displayName: u.displayName, level: String(u.level), active: u.active ? '1' : '0', password: '' },
      fields: [
        ...(state.me.perms.seeNames ? [{ name: 'displayName', label: u.hub ? 'Anzeigename (kommt vom Hub)' : 'Anzeigename', full: true, disabled: u.hub }] : []),
        { name: 'level', label: 'Rechtestufe', type: 'select', options: locked ? [{ v: String(u.level), l: state.me.levels[u.level] }] : levelOpts },
        { name: 'active', label: 'Zugang', type: 'select', options: [{ v: '1', l: 'Aktiv' }, { v: '0', l: 'Gesperrt' }] },
        ...(u.hub ? [] : [{ name: 'password', label: 'Neues Startpasswort setzen (leer lassen = unverändert)', type: 'password', full: true }]),
      ],
      onSubmit: async (v) => {
        const body = { level: Number(v.level), active: v.active === '1' };
        if (!u.hub && state.me.perms.seeNames) body.displayName = v.displayName;
        if (v.password) body.password = v.password;
        await api('PUT', '/api/users/' + u.id, body); toast('Konto gespeichert'); await load();
      },
      extraButtons: locked || (u.hub && state.me.level < 7) ? [] : [h('button', { class: 'btn danger', type: 'button', onclick: () => { closeModal(); confirmBox(`Konto „${u.username}“ löschen?` + (u.hub ? ' Es kommt vom Hub und wird bei der nächsten Anmeldung oder Synchronisierung neu angelegt, solange der Hub-Zugang bestehen bleibt.' : ''), async () => {
        try { await api('DELETE', '/api/users/' + u.id); toast('Konto gelöscht'); await load(); } catch (e) { fail(e); }
      }); } }, 'Löschen')],
    });
  };
  const newUser = () => formModal({
    title: 'Neues Konto', submitLabel: 'Konto anlegen', values: { level: '2' },
    fields: [
      { name: 'username', label: 'Benutzername', required: true }, { name: 'displayName', label: 'Anzeigename' },
      { name: 'level', label: 'Rechtestufe', type: 'select', options: levelOpts },
      { name: 'password', label: 'Startpasswort (min. 8 Zeichen)', type: 'password', required: true },
    ],
    onSubmit: async (v) => { await api('POST', '/api/users', { ...v, level: Number(v.level) }); toast('Konto angelegt'); await load(); },
  });

  const legend = h('div', { class: 'card', style: 'margin-bottom:18px' }, h('h3', null, 'Rechtestufen'),
    h('ul', { class: 'list' },
      [['Anwärter', 'Nur lesen'], ['Tempelwache', 'Akten und Personen anlegen und bearbeiten'], ['Erfahrene Tempelwache', 'Wie Tempelwache, keine zusätzlichen Rechte'],
        ['Hohe Kammer', '+ Wachen, Fortbildungen, Ankündigungen und Regelwerk verwalten, Einträge löschen, Personal und Protokoll (sieht nur TW-Nummern, keine Kontonamen)'],
        ['Ordens Leitung', 'Kann alles, auch Seiteneinstellungen (keine TW-Nummer, sieht keine Kontonamen)'],
        ['Tempelwachen Leitung', 'Kann alles, steht über der Ordens Leitung und sieht als Einzige (neben dem Owner) die echten Kontonamen'],
        ['Owner', 'Über der Tempelwachen Leitung (nicht einstellbar)'], ['Mace Windu', 'Über allem, unantastbar (nicht einstellbar)']].map(([a, b]) => h('li', null, h('strong', null, a), h('span', { class: 'muted' }, b)))));

  load();
  return h('div', null,
    pageHead('Personal', 'Konten der Wache: wer Zugriff hat und was er darf. Hub-Konten: Name und Passwort kommen vom Jedi Hub, die Stufe vergebt ihr hier (neue Hub-Konten starten als Anwärter).', h('button', { class: 'btn', onclick: newUser }, '+ Neues Konto')),
    legend, holder,
    h('div', { class: 'catname' }, 'Protokoll'), logHolder);
};

/* ---------- Einstellungen ---------- */
VIEWS.einstellungen = () => {
  const theme = localStorage.getItem('tw_theme') || 'crimson';
  const themeSel = h('select', { onchange: () => { localStorage.setItem('tw_theme', themeSel.value); applyTheme(); } },
    [['crimson', 'Karmesin (Standard)'], ['gold', 'Gold'], ['obsidian', 'Obsidian']].map(([v, l]) => h('option', { value: v, selected: v === theme || null }, l)));

  const nameIn = h('input', { value: state.me.displayName });
  const oldPw = h('input', { type: 'password', autocomplete: 'current-password' });
  const newPw = h('input', { type: 'password', autocomplete: 'new-password' });

  const cards = [
    h('div', { class: 'card' }, h('h3', null, 'Darstellung'),
      h('label', { class: 'f' }, h('span', null, 'Farbschema (nur in diesem Browser)'), themeSel)),
    h('div', { class: 'card' }, h('h3', null, 'Mein Konto'),
      h('p', { class: 'muted', style: 'margin-top:0' }, `Benutzername: ${state.me.username} · ${state.me.label}`),
      (state.me.level >= 8 || state.me.hub) ? h('p', { class: 'muted' }, state.me.hub ? 'Der Name dieses Kontos wird im Jedi Hub verwaltet.' : 'Das Mace-Windu-Konto ist unantastbar, der Name ist fest.') : [
        h('label', { class: 'f' }, h('span', null, 'Anzeigename'), nameIn),
        h('button', { class: 'btn', onclick: async () => {
          try { const keep = state.me.settings; state.me = await api('PUT', '/api/profile', { displayName: nameIn.value }); state.me.settings = keep; toast('Name gespeichert'); render(); } catch (e) { fail(e); }
        } }, 'Namen speichern')]),
    h('div', { class: 'card' }, h('h3', null, 'Passwort ändern'),
      state.me.hub ? h('p', { class: 'muted', style: 'margin-top:0' }, 'Das Passwort gilt im ganzen Jedi Hub und wird dort gespeichert. Ändern geht nur, wenn der Hub erreichbar ist (kann bis zu einer Minute dauern).') : null,
      h('label', { class: 'f' }, h('span', null, 'Aktuelles Passwort'), oldPw),
      h('label', { class: 'f' }, h('span', null, 'Neues Passwort (min. 8 Zeichen)'), newPw),
      h('button', { class: 'btn', onclick: async () => {
        try { await api('POST', '/api/password', { old: oldPw.value, new: newPw.value }); oldPw.value = newPw.value = ''; toast('Passwort geändert'); } catch (e) { fail(e); }
      } }, 'Passwort ändern')),
  ];

  if (state.me.perms.editSettings) {
    const s = state.me.settings;
    const n = h('input', { value: s.name }), u = h('input', { value: s.untertitel }), w = h('textarea'); w.value = s.willkommen || '';
    cards.push(h('div', { class: 'card' }, h('h3', null, 'Seite (nur Owner)'),
      h('label', { class: 'f' }, h('span', null, 'Name der Seite'), n),
      h('label', { class: 'f' }, h('span', null, 'Untertitel'), u),
      h('label', { class: 'f' }, h('span', null, 'Begrüßungstext auf der Startseite'), w),
      h('button', { class: 'btn', onclick: async () => {
        try { state.me.settings = await api('PUT', '/api/settings', { name: n.value, untertitel: u.value, willkommen: w.value }); toast('Einstellungen gespeichert'); render(); } catch (e) { fail(e); }
      } }, 'Speichern')));
  }
  return h('div', null, pageHead('Einstellungen', 'Darstellung, Konto und Seite'), h('div', { class: 'grid', style: 'grid-template-columns:repeat(auto-fit,minmax(320px,1fr));align-items:start' }, cards));
};

/* ================================================================== */
/* Rahmen: Login, Navigation, Router                                   */
/* ================================================================== */
const NAV = [
  { group: 'Allgemein', items: [['start', 'Start', '⌂']] },
  { group: 'Tempelwache', items: [['akten', 'Strafregister', '⚖'], ['regeln', 'Regelwerk der Jedi', '❖'], ['personen', 'Personenregister', '☰'], ['wachen', 'Wachen-Register', '⛨'], ['fortbildungen', 'Fortbildungen', '✦']] },
  { group: 'Verwaltung', items: [['personal', 'Personal', '♜', 4], ['einstellungen', 'Einstellungen', '⚙']] },
];

function applyTheme() { document.documentElement.setAttribute('data-theme', localStorage.getItem('tw_theme') || 'crimson'); }
function currentView() { const v = location.hash.replace(/^#\/?/, ''); return VIEWS[v] ? v : 'start'; }
function go(v) { location.hash = '#/' + v; }

function renderLogin() {
  const err = h('p', { class: 'err-msg' });
  const user = h('input', { autocomplete: 'username', required: true, autofocus: true });
  const pass = h('input', { type: 'password', autocomplete: 'current-password', required: true });
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault(); err.textContent = '';
    try { state.me = await api('POST', '/api/login', { username: user.value, password: pass.value }); if (!state.me.mustChange) await loadAll(); render(); } catch (x) { err.textContent = x.message; }
  } },
  h('label', { class: 'f' }, h('span', null, 'Benutzername'), user), h('label', { class: 'f' }, h('span', null, 'Passwort'), pass), err,
  h('button', { class: 'btn', type: 'submit' }, 'Eintreten'));
  return h('div', { class: 'login' }, h('div', { class: 'box' }, svgEl(EMBLEM), h('h1', null, state.pub.name), h('p', { class: 'sub' }, state.pub.untertitel), form,
    state.pub.hubUrl ? h('p', { style: 'margin:18px 0 0' }, h('a', { href: state.pub.hubUrl }, 'Anmeldung über den Jedi Hub')) : null));
}

/* Startpasswort / Einmal-Passwort: erst ein eigenes Passwort wählen, dann geht es weiter */
function renderForcedPassword() {
  const err = h('p', { class: 'err-msg' });
  const old = h('input', { type: 'password', autocomplete: 'current-password', required: true, autofocus: true });
  const n1 = h('input', { type: 'password', autocomplete: 'new-password', required: true, minlength: 8 });
  const n2 = h('input', { type: 'password', autocomplete: 'new-password', required: true, minlength: 8 });
  const btn = h('button', { class: 'btn', type: 'submit' }, 'Passwort speichern');
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault(); err.textContent = '';
    if (n1.value !== n2.value) { err.textContent = 'Die beiden neuen Passwörter sind nicht gleich.'; return; }
    btn.disabled = true; btn.textContent = 'Bitte warten …';
    try { state.me = await api('POST', '/api/password', { old: old.value, new: n1.value }); await loadAll(); toast('Passwort gespeichert'); render(); }
    catch (x) { err.textContent = x.message; btn.disabled = false; btn.textContent = 'Passwort speichern'; }
  } },
  h('label', { class: 'f' }, h('span', null, 'Aktuelles Passwort (Startpasswort)'), old),
  h('label', { class: 'f' }, h('span', null, 'Neues Passwort (min. 8 Zeichen)'), n1),
  h('label', { class: 'f' }, h('span', null, 'Neues Passwort wiederholen'), n2), err, btn);
  return h('div', { class: 'login' }, h('div', { class: 'box' }, svgEl(EMBLEM), h('h1', null, 'Eigenes Passwort'),
    h('p', { class: 'sub' }, `Hallo ${state.me.displayName}, bitte wähle jetzt dein eigenes Passwort`), form,
    h('p', { style: 'margin:18px 0 0' }, h('a', { href: '#', onclick: async (e) => { e.preventDefault(); try { await api('POST', '/api/logout'); } catch { /* egal */ } state.me = null; render(); } }, 'Abmelden'))));
}

function renderShell() {
  const view = currentView();
  const side = h('aside', { class: 'sidebar', id: 'sidebar' },
    h('div', { class: 'brand' }, svgEl(EMBLEM), h('div', null, h('div', { class: 't' }, state.me.settings.name), h('div', { class: 's' }, state.me.settings.untertitel))),
    h('nav', { class: 'nav' }, NAV.map((g) => {
      const items = g.items.filter((i) => !i[3] || state.me.level >= i[3]);
      return items.length ? [h('h4', null, g.group), items.map(([id, label, ic]) => h('a', { href: '#/' + id, class: id === view ? 'active' : null, onclick: () => side.classList.remove('open') }, h('span', { class: 'ic' }, ic), label))] : null;
    }), state.me.hubUrl ? [h('h4', null, 'Jedi Hub'), h('a', { href: state.me.hubUrl }, h('span', { class: 'ic' }, '↩'), 'Zurück zum Hub')] : null),
    h('div', { class: 'userbox' }, h('div', { class: 'avatar' }, state.me.displayName.slice(0, 1).toUpperCase()),
      h('div', null, h('div', { class: 'n' }, state.me.displayName), h('div', { class: 'r' }, state.me.label)),
      h('button', { class: 'btn ghost sm', onclick: async () => { try { await api('POST', '/api/logout'); } catch { /* egal */ } state.me = null; render(); }, title: 'Abmelden' }, 'Abmelden')));
  const top = h('div', { class: 'topbar' }, h('button', { class: 'btn ghost sm', onclick: () => side.classList.toggle('open'), 'aria-label': 'Menü' }, '☰'), h('span', { class: 't' }, state.me.settings.name));
  return h('div', { class: 'shell' }, side, h('div', { class: 'main' }, top, h('main', { class: 'content', id: 'view' })));
}

function renderView(view) {
  const target = document.getElementById('view');
  if (!target) return render();
  document.title = state.me.settings.name;
  target.replaceChildren(VIEWS[view || currentView()]());
  document.querySelectorAll('.nav a').forEach((a) => a.classList.toggle('active', a.getAttribute('href') === '#/' + (view || currentView())));
}

function render() {
  const app = document.getElementById('app');
  applyTheme();
  closeModal();
  if (!state.me) { app.replaceChildren(renderLogin()); return; }
  if (state.me.mustChange) { app.replaceChildren(renderForcedPassword()); return; }
  if (currentView() === 'personal' && state.me.level < 4) { go('start'); return; }
  app.replaceChildren(renderShell());
  renderView();
}

window.addEventListener('hashchange', () => { if (state.me) { closeModal(); renderView(); } });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

(async function boot() {
  applyTheme();
  try { state.pub = await api('GET', '/api/public'); } catch { /* Standardwerte */ }
  try { state.me = await api('GET', '/api/me'); if (!state.me.mustChange) await loadAll(); } catch { state.me = null; }
  render();
})();
