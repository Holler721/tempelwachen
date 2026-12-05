'use strict';
/**
 * Tempelwache – Verwaltungsseite der Tempelwachen des Jedi-Ordens.
 * Reines Node.js, keine externen Pakete nötig.
 * Anbindung an den Jedi Hub (Einmal-Anmeldung, Konten-Abgleich): Abschnitt "Hub-Anbindung",
 * Protokoll siehe SSO-ANBINDUNG.md im Repository jedi-hub.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
const TRUST_PROXY = process.env.TRUST_PROXY !== '0';
const SESSION_MS = 1000 * 60 * 60 * 12;
const COOKIE = 'tw_sid';

const HUB_SECRET = process.env.HUB_SSO_SECRET || ''; // in Hub und allen Seiten gleich
const HUB_AUD = 'tempelwache'; // Kennung dieser Seite im Hub
const HUB_URL = (process.env.HUB_URL || '').replace(/\/+$/, '');

/* ------------------------------------------------------------------ */
/* Konstanten                                                          */
/* ------------------------------------------------------------------ */
// 1–6 sind im Personal einstellbar, 7 = Owner, 8 = Mace Windu (unantastbar, über allem)
const LEVELS = { 1: 'Anwärter', 2: 'Tempelwache', 3: 'Erfahrene Tempelwache', 4: 'Hohe Kammer', 5: 'Ordens Leitung', 6: 'Tempelwachen Leitung', 7: 'Owner', 8: 'Mace Windu' };
const ASSIGNABLE = [1, 2, 3, 4, 5, 6];
const MANAGE_LEVEL = 4; // ab Hohe Kammer: Personal und Protokoll
const NAME_LEVELS = [6, 7]; // echte Kontonamen sehen nur Tempelwachen Leitung (6) und der Owner (7); Hohe Kammer, Ordens Leitung und Mace Windu sehen nur TW-Nummern
const seesNames = (level) => NAME_LEVELS.includes(level);
const ORDEN_LEVEL = 5; // ab Ordens Leitung (und damit auch Tempelwachen Leitung darüber): alle Rechte, auch Seiteneinstellungen
const OWNER_LEVEL = 7;
const MACE_LEVEL = 8;
const RESERVED = ['owner', 'mace windu']; // diese Namen gibt es auf allen Seiten nur lokal, der Hub übernimmt sie nie
const RANG_BY_LEVEL = { 1: 'Anwärter', 2: 'Tempelwache', 3: 'Erfahrene Tempelwache', 4: 'Hohe Kammer', 6: 'Tempelwachen Leitung' };

const E = {
  aktenStatus: ['Offen', 'Festgenommen', 'In Haft', 'Verurteilt', 'Eingestellt', 'Entlassen'],
  schwere: ['Gering', 'Mittel', 'Schwer', 'Kritisch'],
  personStatus: ['Frei', 'Unter Beobachtung', 'Gesucht', 'In Haft', 'Entlassen'],
  personRang: ['Jüngling', 'Padawan', 'Jedi-Ritter', 'Jedi-Meister', 'Ratsmitglied', 'Sonstige'],
  wachenRang: ['Anwärter', 'Tempelwache', 'Erfahrene Tempelwache', 'Hohe Kammer', 'Tempelwachen Leitung'],
  wachenStatus: ['Im Dienst', 'Außer Dienst', 'Beurlaubt', 'Suspendiert'],
  fortStatus: ['Geplant', 'Laufend', 'Abgeschlossen', 'Abgesagt'],
};

// perm: Mindest-Rechtestufe für create / update / del. Lesen darf jeder angemeldete Nutzer.
const COLS = {
  akten: {
    perm: { create: 2, update: 2, del: 4 },
    fields: {
      personId: {}, personName: { max: 120 },
      vergehen: { max: 200, req: true }, regelId: {},
      schwere: { enum: E.schwere }, status: { enum: E.aktenStatus },
      datum: { date: true }, ort: { max: 120 }, wache: { max: 120 },
      beschreibung: { max: 5000 }, strafmass: { max: 500 },
    },
  },
  regeln: {
    perm: { create: 4, update: 4, del: 4 },
    fields: {
      nummer: { max: 30, req: true }, titel: { max: 200, req: true }, kategorie: { max: 80 },
      text: { max: 5000 }, strafrahmen: { max: 500 }, schwere: { enum: E.schwere },
    },
  },
  personen: {
    perm: { create: 2, update: 2, del: 4 },
    fields: {
      name: { max: 120, req: true }, spezies: { max: 80 }, rang: { enum: E.personRang },
      status: { enum: E.personStatus }, zugehoerigkeit: { max: 120 }, notizen: { max: 5000 },
    },
  },
  wachen: {
    perm: { create: 4, update: 4, del: 4 },
    fields: {
      name: { max: 120, req: true }, rang: { enum: E.wachenRang }, twNummer: { max: 20 },
      status: { enum: E.wachenStatus }, einheit: { max: 120 }, eintritt: { date: true }, notizen: { max: 5000 },
    },
  },
  fortbildungen: {
    perm: { create: 4, update: 4, del: 4 },
    fields: {
      titel: { max: 200, req: true }, ausbilder: { max: 120 }, datum: { date: true }, ort: { max: 120 },
      status: { enum: E.fortStatus }, beschreibung: { max: 5000 }, teilnehmer: { list: true },
    },
  },
  ankuendigungen: {
    perm: { create: 4, update: 4, del: 4 },
    fields: { titel: { max: 200, req: true }, text: { max: 5000 } },
  },
};

/* ------------------------------------------------------------------ */
/* Passwörter und Namen (gleiches Format wie im Jedi Hub)              */
/* ------------------------------------------------------------------ */
const SCRYPT = { N: 16384, r: 8, p: 1 };
const HASH_RE = /^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/;

function hashPw(pw) {
  const salt = crypto.randomBytes(16);
  return 'scrypt$' + salt.toString('hex') + '$' + crypto.scryptSync(String(pw), salt, 64, SCRYPT).toString('hex');
}
function checkHashed(pw, stored) {
  const p = String(stored || '').split('$');
  if (p.length !== 3 || p[0] !== 'scrypt' || !/^[0-9a-f]+$/.test(p[1]) || !/^[0-9a-f]+$/.test(p[2])) return false;
  const expected = Buffer.from(p[2], 'hex');
  const h = crypto.scryptSync(String(pw), Buffer.from(p[1], 'hex'), expected.length, SCRYPT);
  return h.length === expected.length && crypto.timingSafeEqual(h, expected);
}
// Konten aus der ersten Programmversion (Felder salt + hash): beim nächsten Login auf das Hub-Format umgestellt
function checkLegacy(pw, u) {
  if (!u.salt || !/^[0-9a-f]{128}$/.test(u.hash || '')) return false;
  return crypto.timingSafeEqual(crypto.scryptSync(String(pw), u.salt, 64), Buffer.from(u.hash, 'hex'));
}
function checkPw(pw, u) {
  if (!u || !u.hash) return false;
  return String(u.hash).startsWith('scrypt$') ? checkHashed(pw, u.hash) : checkLegacy(pw, u);
}
function setPw(u, pw) { u.hash = hashPw(pw); delete u.salt; }
const DUMMY_HASH = hashPw('dummy-pw-1'); // gleiche Rechenzeit auch bei unbekanntem Namen

const userKey = (n) => String(n || '').trim().replace(/\s+/g, ' ').toLowerCase();
function cleanDisplay(n) { // dieselbe Namensregel wie im Hub und auf den anderen Seiten
  const d = String(n || '').trim().replace(/\s+/g, ' ');
  if (d.length < 3 || d.length > 40 || !/^[\p{L}\p{N}][\p{L}\p{N} ._'-]*$/u.test(d)) throw new Error('Name nicht zulässig');
  return d;
}

/* ------------------------------------------------------------------ */
/* Datenbank (JSON-Datei, optional zusätzlich Upstash Redis)           */
/* ------------------------------------------------------------------ */
let db;
const REMOTE_URL = (process.env.UPSTASH_REDIS_REST_URL || '').replace(/\/+$/, '');
const REMOTE_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || '';
const REMOTE = !!(REMOTE_URL && REMOTE_TOKEN);
const REMOTE_KEY = 'tempelwache:db'; // eigener Schlüssel, die Upstash-Datenbank kann mit den anderen Seiten geteilt werden
let remoteBusy = false;
let remoteDirty = false;

async function remoteCmd(cmd) {
  const r = await fetch(REMOTE_URL, { method: 'POST', headers: { Authorization: 'Bearer ' + REMOTE_TOKEN, 'Content-Type': 'application/json' }, body: JSON.stringify(cmd) });
  const j = await r.json();
  if (!r.ok || j.error) throw new Error(j.error || 'HTTP ' + r.status);
  return j.result;
}
async function remoteFlush() {
  if (!REMOTE) return;
  if (remoteBusy) { remoteDirty = true; return; }
  remoteBusy = true;
  try {
    do { remoteDirty = false; await remoteCmd(['SET', REMOTE_KEY, JSON.stringify(db)]); } while (remoteDirty);
  } catch (e) {
    console.error('Dauerspeicher fehlgeschlagen:', e.message);
    setTimeout(remoteFlush, 5000).unref();
  }
  remoteBusy = false;
}
async function remotePull() {
  if (!REMOTE) return;
  try {
    const val = await remoteCmd(['GET', REMOTE_KEY]);
    if (val) { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(DB_FILE, val, { mode: 0o600 }); console.log('Daten aus dem Dauerspeicher geladen.'); }
  } catch (e) { console.error('Dauerspeicher nicht erreichbar:', e.message); }
}
function save() {
  remoteFlush();
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = DB_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, DB_FILE);
  } catch (e) { console.error('Speichern fehlgeschlagen:', e.message); }
}
function logAct(user, text) {
  db.log.unshift({ time: new Date().toISOString(), user: user ? user.displayName : 'System', text });
  if (db.log.length > 500) db.log.length = 500;
}

/* ------------------------------------------------------------------ */
/* Konten                                                              */
/* ------------------------------------------------------------------ */
const findByKey = (key) => db.users.find((u) => userKey(u.username) === key);
const usable = (u) => !!u && u.active && !u.hubBlocked; // gesperrt = von der Wache selbst oder vom Hub
function makeUser(username, displayName, level, password) {
  return { id: crypto.randomUUID(), username, displayName, level, active: true, hub: false, hash: hashPw(password), created: new Date().toISOString(), lastLogin: null };
}
const isReserved = (key) => RESERVED.includes(key) || db.users.some((u) => u.level >= OWNER_LEVEL && userKey(u.username) === key);

/* Sitzungen (im Speicher) */
const sessions = new Map(); // token -> { userId, expires }
function startSession(res, req, u) {
  const tok = crypto.randomBytes(32).toString('hex');
  sessions.set(tok, { userId: u.id, expires: Date.now() + SESSION_MS });
  setCookie(res, req, tok, SESSION_MS / 1000);
  return tok;
}
function killSessions(userId, except) {
  for (const [t, s] of sessions) if (s.userId === userId && t !== except) sessions.delete(t);
}
setInterval(() => { const now = Date.now(); for (const [t, s] of sessions) if (s.expires < now) sessions.delete(t); }, 10 * 60 * 1000).unref();
function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function isHttps(req) { return !!req.socket.encrypted || (TRUST_PROXY && String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https'); }
function setCookie(res, req, value, maxAge) {
  res.setHeader('Set-Cookie', `${COOKIE}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}` + (isHttps(req) ? '; Secure' : ''));
}
function getUser(req) {
  const tok = parseCookies(req)[COOKIE];
  const s = tok && sessions.get(tok);
  if (!s) return null;
  if (s.expires < Date.now()) { sessions.delete(tok); return null; }
  const u = db.users.find((x) => x.id === s.userId);
  if (!usable(u)) return null;
  s.expires = Date.now() + SESSION_MS;
  return u;
}

/* Anmelde-Bremse */
const fails = new Map();
function clientIp(req) {
  if (TRUST_PROXY && req.headers['x-forwarded-for']) return String(req.headers['x-forwarded-for']).split(',')[0].trim();
  return req.socket.remoteAddress || 'x';
}
function limited(key, max) {
  const e = fails.get(key);
  if (!e) return false;
  if (Date.now() - e.t > 15 * 60 * 1000) { fails.delete(key); return false; }
  return e.n >= max;
}
function failed(key) {
  const e = fails.get(key);
  if (!e || Date.now() - e.t > 15 * 60 * 1000) fails.set(key, { n: 1, t: Date.now() });
  else e.n++;
}
setInterval(() => { const now = Date.now(); for (const [k, v] of fails) if (now - v.t > 15 * 60 * 1000) fails.delete(k); }, 5 * 60 * 1000).unref();

/* Wachen-Register wird automatisch aus dem Personal gepflegt:
   jedes Konto der Stufen 1–5 hat genau einen verknüpften Wachen-Eintrag. */
function syncWache(u) {
  if (!u) return null;
  if (!RANG_BY_LEVEL[u.level]) {
    // Ordens Leitung, Owner und Mace Windu stehen nicht im Register und haben keine TW-Nummer.
    // Wird jemand zur Ordens Leitung befördert, fällt sein Eintrag samt Zuordnungen weg.
    const old = db.wachen.find((x) => x.userId === u.id);
    if (old) {
      db.wachen = db.wachen.filter((x) => x !== old);
      for (const f of db.fortbildungen) { f.teilnehmer = (f.teilnehmer || []).filter((id) => id !== old.id); if (f.abschluesse) delete f.abschluesse[old.id]; }
    }
    return null;
  }
  let w = db.wachen.find((x) => x.userId === u.id);
  if (!w) {
    w = {
      id: crypto.randomUUID(), userId: u.id, name: u.displayName, rang: RANG_BY_LEVEL[u.level], twNummer: nextTw(),
      status: 'Im Dienst', einheit: '', eintritt: String(u.created || new Date().toISOString()).slice(0, 10), notizen: '',
      created: new Date().toISOString(), createdBy: 'Automatisch (Personal)',
    };
    db.wachen.push(w);
  }
  w.name = u.displayName;
  w.rang = RANG_BY_LEVEL[u.level];
  if (!w.twNummer) w.twNummer = nextTw();
  w.aliases = [...new Set([...(w.aliases || []), u.username, u.displayName])].slice(-12);
  if (!usable(u) && w.status !== 'Suspendiert') { w.status = 'Suspendiert'; w.autoSuspended = true; }
  else if (usable(u) && w.autoSuspended) { w.status = 'Im Dienst'; delete w.autoSuspended; }
  return w;
}
function unlinkWache(u) {
  const w = db.wachen.find((x) => x.userId === u.id);
  if (!w) return;
  w.userId = '';
  w.status = 'Außer Dienst';
  delete w.autoSuspended;
}
/* TW-Nummer: die Kennung einer Wache, wird überall zuerst gezeigt. Format TW-0001 (Buchstaben/Zahlen), eindeutig. */
function normTw(v) {
  const t = String(v == null ? '' : v).trim().toUpperCase().replace(/\s+/g, '');
  if (!t) return '';
  const m = t.match(/^(?:TW-?)?([A-Z0-9]{1,12})$/);
  return m && m[1] !== 'TW' ? 'TW-' + m[1] : null;
}
const twTaken = (tw, exceptId) => db.wachen.some((w) => w.id !== exceptId && String(w.twNummer || '').toUpperCase() === tw);
function nextTw() {
  let max = 0;
  for (const w of db.wachen) { const m = /^TW-(\d+)$/.exec(w.twNummer || ''); if (m) max = Math.max(max, Number(m[1])); }
  let n = max + 1, tw;
  do { tw = 'TW-' + String(n++).padStart(4, '0'); } while (twTaken(tw));
  return tw;
}
/* Echte Kontonamen sehen nur Stufen aus NAME_LEVELS. Für alle anderen wird jeder Kontoname (Benutzername, Anzeigename,
   frühere Namen) in allen Antworten durch die TW-Nummer ersetzt, auch in Protokoll und Freitexten. */
const escRe = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function redactor(viewer) {
  if (seesNames(viewer.level)) return (x) => x;
  const m = new Map();
  for (const w of db.wachen) {
    if (!w.aliases || !w.aliases.length || !w.twNummer) continue;
    for (const n of [...w.aliases, w.name]) if (n && String(n).length >= 2) m.set(String(n).toLowerCase(), w.twNummer);
  }
  if (!m.size) return (x) => x;
  const re = new RegExp('(?<![\\p{L}\\p{N}])(' + [...m.keys()].sort((a, b) => b.length - a.length).map(escRe).join('|') + ')(?![\\p{L}\\p{N}])', 'giu');
  const walk = (v) => (typeof v === 'string' ? v.replace(re, (t) => m.get(t.toLowerCase()) || t)
    : Array.isArray(v) ? v.map(walk) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)])) : v);
  return walk;
}
const noAliases = (w) => { const { aliases, ...r } = w; return r; };
function outCol(viewer, col, data) {
  const d = col === 'wachen' ? (Array.isArray(data) ? data.map(noAliases) : noAliases(data)) : data;
  return redactor(viewer)(d);
}
const linkedAccount = (w) => (w.userId ? db.users.find((u) => u.id === w.userId) : null);

/* Haupt-Owner: wie auf den anderen Seiten aus owner.json (oder OWNER_PASSWORD) */
function ensureOwner() {
  const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'owner.json'), 'utf8'));
  const name = String(process.env.OWNER_USER || cfg.username);
  const envPw = process.env.OWNER_PASSWORD;
  let u = db.users.find((x) => x.level === OWNER_LEVEL);
  if (!u) {
    db.users = db.users.filter((x) => userKey(x.username) !== userKey(name));
    u = { id: crypto.randomUUID(), username: name, displayName: name.charAt(0).toUpperCase() + name.slice(1), level: OWNER_LEVEL, active: true, hub: false,
      hash: envPw ? hashPw(envPw) : cfg.hash, created: new Date().toISOString(), lastLogin: null };
    db.users.push(u);
    console.log('Owner-Konto angelegt: Benutzername "' + name + '", Passwort ' + (envPw ? 'aus OWNER_PASSWORD' : 'wie in owner.json (gleich auf allen Seiten)'));
  } else if (envPw && !checkPw(envPw, u)) { setPw(u, envPw); killSessions(u.id); }
  u.active = true; u.hub = false; delete u.hubBlocked;
}

/* Unantastbares Konto Mace Windu: Daten aus untouchable.json (identisch zum Hub und den anderen Seiten),
   Einmal-Passwort, das bei der ersten Anmeldung geändert werden muss. Mit UNTOUCHABLE_PASSWORD_MACE_WINDU fest setzbar. */
function ensureUntouchable() {
  const list = JSON.parse(fs.readFileSync(path.join(__dirname, 'untouchable.json'), 'utf8'));
  for (const a of list) {
    const display = a.username.trim().replace(/\s+/g, ' '), key = display.toLowerCase();
    const envPw = process.env[('UNTOUCHABLE_PASSWORD_' + key.replace(/[^a-z0-9]+/g, '_')).toUpperCase()];
    let u = findByKey(key);
    if (!u) {
      u = { id: crypto.randomUUID(), username: display, displayName: display, level: MACE_LEVEL, active: true, hub: false,
        hash: envPw ? hashPw(envPw) : a.hash, created: new Date().toISOString(), lastLogin: null };
      if (!envPw) u.mustChange = true;
      db.users.push(u);
      logAct(null, 'Unantastbares Konto angelegt: ' + display);
    } else if (envPw && !checkPw(envPw, u)) { setPw(u, envPw); delete u.mustChange; killSessions(u.id); }
    if (a.once && !envPw && u.onceId !== a.once.id) {
      u.hash = a.once.hash; delete u.salt; u.mustChange = true; u.onceId = a.once.id; killSessions(u.id);
      logAct(null, 'Einmal-Passwort gesetzt: ' + display);
    }
    u.level = MACE_LEVEL; u.active = true; u.hub = false; u.untouchable = true; u.group = a.group; delete u.hubBlocked;
  }
}

function init() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  let existing = false;
  if (fs.existsSync(DB_FILE)) {
    try { db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); existing = true; } catch (e) { db = null; console.error('db.json unlesbar, starte neu:', e.message); }
  }
  if (!db || typeof db !== 'object') db = {};
  db.settings = Object.assign({
    name: 'Tempelwache', untertitel: 'Wächter des Jedi-Tempels',
    willkommen: 'Willkommen im Register der Tempelwache. Wir wahren Kodex und Ordnung des Tempels.',
  }, db.settings || {});
  for (const c of Object.keys(COLS)) db[c] = Array.isArray(db[c]) ? db[c] : [];
  db.users = Array.isArray(db.users) ? db.users : [];
  db.log = Array.isArray(db.log) ? db.log : [];
  db.counters = db.counters || { akten: 0 };
  const from = existing ? (db.version || 1) : 7;
  // Hinweis: Die Schritte bis Version 3 rechnen noch mit den damaligen Nummern (Owner 6, Mace Windu 7);
  // der letzte Schritt (Version 4) schiebt Owner und Mace Windu für die neue Stufe "Ordens Leitung" um eins nach oben.
  if (from < 2) {
    // Umstellung auf die neuen Stufen: alt 5 (Owner) -> 6, alt 4 (Kommandant) -> 5 (Leitung)
    for (const u of db.users) { if (u.level === 5) u.level = 6; else if (u.level === 4) u.level = 5; }
    const rangMap = { 'Wachen-Veteran': 'Erfahrene Tempelwache', 'Wachen-Offizier': 'Hohe Kammer', Kommandant: 'Tempelwachen Leitung' };
    for (const w of db.wachen) if (rangMap[w.rang]) w.rang = rangMap[w.rang];
  }
  if (from < 3) {
    // Mace Windu heißt jetzt wie auf allen Seiten "Mace Windu" (früher "mace.windu" mit Zufallspasswort)
    db.users = db.users.filter((u) => !(u.level >= 7 && userKey(u.username) !== 'mace windu'));
  }
  if (from < 4) {
    // neue Stufe 6 "Ordens Leitung": Owner 6 -> 7, Mace Windu 7 -> 8
    for (const u of db.users) { if (u.level === 7) u.level = MACE_LEVEL; else if (u.level === 6) u.level = OWNER_LEVEL; }
    for (const w of db.wachen) if (w.rang === 'Owner' || w.rang === 'Mace Windu') w.rang = 'Ordens Leitung';
  }
  if (from < 5) {
    // Rang "Jünger" heißt jetzt "Jüngling"
    for (const p of db.personen) if (p.rang === 'Jünger') p.rang = 'Jüngling';
  }
  if (from < 6) {
    // TW-Nummer statt Abzeichen-Nr.: gültige, eindeutige Abzeichen werden übernommen, alle anderen bekommen automatisch eine
    for (const w of db.wachen) {
      const n = normTw(w.abzeichen);
      w.twNummer = n && !twTaken(n, w.id) ? n : '';
      delete w.abzeichen;
      if (w.createdBy === 'Automatisch (Personal)' && !w.userId && !w.aliases) w.aliases = [w.name]; // Konto wurde schon gelöscht
    }
    for (const w of db.wachen) if (!w.twNummer) w.twNummer = nextTw();
  }
  if (from < 7) {
    // Tempelwachen Leitung steht jetzt über der Ordens Leitung: Stufen 5 und 6 tauschen
    for (const u of db.users) { if (u.level === 5) u.level = 6; else if (u.level === 6) u.level = 5; }
  }
  db.version = 7;
  ensureOwner();
  ensureUntouchable();
  for (const u of db.users) syncWache(u); // Personal ins Wachen-Register übernehmen
  save();
}

/* ------------------------------------------------------------------ */
/* Hilfsfunktionen                                                     */
/* ------------------------------------------------------------------ */
function send(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function httpError(status, message, code) { const e = new Error(message); e.status = status; if (code) e.code = code; return e; }
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 200 * 1024) { reject(httpError(413, 'Anfrage zu groß')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(httpError(400, 'Ungültiges JSON')); }
    });
    req.on('error', reject);
  });
}

function validate(col, input) {
  const out = {};
  for (const [k, s] of Object.entries(COLS[col].fields)) {
    let v = input[k];
    if (s.list) {
      out[k] = Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 200).map((x) => x.slice(0, 64)) : [];
      continue;
    }
    v = v == null ? '' : String(v).trim();
    v = v.slice(0, s.max || 200);
    if (s.enum) {
      if (!v) v = s.enum[0];
      if (!s.enum.includes(v)) return { error: `Ungültiger Wert für "${k}"` };
    }
    if (s.date && v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) return { error: `Ungültiges Datum bei "${k}"` };
    if (s.req && !v) return { error: `Das Feld "${k}" ist erforderlich` };
    out[k] = v;
  }
  return { value: out };
}

function permsFor(level) {
  const perms = {};
  for (const [c, def] of Object.entries(COLS)) {
    perms[c] = { create: level >= def.perm.create, update: level >= def.perm.update, del: level >= def.perm.del };
  }
  perms.manageUsers = level >= MANAGE_LEVEL;
  perms.seeNames = seesNames(level);
  perms.editSettings = level >= ORDEN_LEVEL; // Ordens Leitung und Tempelwachen Leitung können alles
  return perms;
}
function mePayload(u) {
  return {
    id: u.id, username: u.username, displayName: u.displayName, level: u.level, label: LEVELS[u.level], hub: !!u.hub, mustChange: !!u.mustChange,
    tw: (db.wachen.find((w) => w.userId === u.id) || {}).twNummer || '', hubUrl: HUB_URL, perms: permsFor(u.level), enums: E, levels: LEVELS, settings: db.settings,
  };
}
function publicUser(u) {
  return {
    id: u.id, username: u.username, displayName: u.displayName, level: u.level, label: LEVELS[u.level], active: u.active, hub: !!u.hub,
    tw: (db.wachen.find((w) => w.userId === u.id) || {}).twNummer || '',
    hubBlocked: !!u.hubBlocked, mustChange: !!u.mustChange, created: u.created, lastLogin: u.lastLogin,
  };
}

/* ------------------------------------------------------------------ */
/* Hub-Anbindung                                                       */
/* Der Hub signiert kurzlebige Tokens: body.signatur, beides base64url, signatur = HMAC-SHA256(HUB_SSO_SECRET, art + "." + body).
   Konten, die vom Hub kommen, tragen hub:true. Lokale Konten (Owner, Mace Windu, selbst angelegte) werden nie überschrieben. */
/* ------------------------------------------------------------------ */
const hubSeen = new Map(); // jti -> Ablauf: jedes Token nur einmal
function hubVerify(tok, kind) {
  if (!HUB_SECRET || typeof tok !== 'string' || tok.length > 3000) return null;
  const parts = tok.split('.');
  if (parts.length !== 2) return null;
  const good = Buffer.from(crypto.createHmac('sha256', HUB_SECRET).update(kind + '.' + parts[0]).digest('base64url'));
  const got = Buffer.from(parts[1]);
  if (good.length !== got.length || !crypto.timingSafeEqual(good, got)) return null;
  let t;
  try { t = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')); } catch { return null; }
  const now = Date.now();
  if (!t || t.aud !== HUB_AUD || typeof t.d !== 'string' || typeof t.jti !== 'string' || !(t.exp > now) || t.exp > now + 5 * 60 * 1000) return null;
  for (const [k, e] of hubSeen) if (e < now) hubSeen.delete(k);
  if (hubSeen.has(t.jti)) return null;
  hubSeen.set(t.jti, t.exp);
  return t;
}
function hubSign(kind, o) {
  const body = Buffer.from(JSON.stringify(Object.assign({ aud: HUB_AUD, exp: Date.now() + 60000, jti: crypto.randomBytes(12).toString('hex') }, o))).toString('base64url');
  return body + '.' + crypto.createHmac('sha256', HUB_SECRET).update(kind + '.' + body).digest('base64url');
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function hubPage(res, status, title, text, go) {
  // Statt eines 302 eine kleine Seite, die selbst weiterleitet: sonst schickt der Browser das SameSite=Strict-Cookie beim ersten Aufruf nicht mit.
  // Das Skript liegt als Datei vor (Content-Security-Policy erlaubt kein Inline-Skript).
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' });
  res.end('<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(title) + '</title>' +
    (go ? '<noscript><meta http-equiv="refresh" content="0;url=/"></noscript><script src="/weiter.js"></script>' : '') +
    '<style>body{background:#0b0809;color:#ece3d6;font-family:Georgia,serif;display:grid;place-items:center;min-height:100vh;margin:0;padding:16px;text-align:center}main{max-width:420px}a{color:#c9a45c}h1{color:#e6c982}</style>' +
    '</head><body><main><h1>' + esc(title) + '</h1><p>' + esc(text) + '</p>' +
    (!go && HUB_URL ? '<p><a href="' + esc(HUB_URL) + '">Zurück zum Hub</a></p><p><a href="/?local=1">Mit lokalem Konto anmelden</a></p>' : '') + '</main></body></html>');
}

/* Automatische Anmeldung: Ohne Sitzung geht die Seite kurz zum Hub; ist man dort angemeldet, kommt man mit dem Hub-Konto zurück.
   HUB_AUTO=0 schaltet das ab. /?local=1 = lokale Anmeldung (merkt sich das), /?hub=1 = wieder per Hub anmelden. Nach "Abmelden" wird nicht automatisch angemeldet. */
function hubAutoOn() { return !!HUB_SECRET && /^https?:\/\//i.test(HUB_URL) && process.env.HUB_AUTO !== '0'; }
function hubOffCookie(req, on) { return 'hub_off=' + (on ? '1' : '') + '; Path=/; SameSite=Lax; Max-Age=' + (on ? Math.floor(SESSION_MS / 1000) : 0) + (isHttps(req) ? '; Secure' : ''); }
function addCookie(res, c) { const cur = res.getHeader('Set-Cookie'); res.setHeader('Set-Cookie', cur ? [].concat(cur, c) : c); }
function hubAutoRedirect(req, res, url) {
  if (req.method !== 'GET' || !hubAutoOn()) return false;
  const q = url.searchParams, off = /(?:^|;\s*)hub_off=1/.test(req.headers.cookie || '');
  if (q.has('local')) { addCookie(res, hubOffCookie(req, true)); return false; }
  if (getUser(req) || (off && !q.has('hub'))) return false;
  res.writeHead(302, { Location: HUB_URL + '/go/' + HUB_AUD, 'Cache-Control': 'no-store' });
  res.end();
  return true;
}
// GET /api/sso?t=… : Einmal-Anmeldung vom Hub
function hubHandle(req, res, url) {
  const t = hubVerify(url.searchParams.get('t'), 'sso');
  if (!t) return hubPage(res, 403, 'Anmeldung abgelehnt', 'Der Link ist abgelaufen, wurde schon benutzt oder ist ungültig. Bitte öffne die Seite erneut über den Hub.');
  let display;
  try { display = cleanDisplay(t.d); } catch { return hubPage(res, 400, 'Anmeldung abgelehnt', 'Der Kontoname vom Hub ist hier nicht zulässig.'); }
  const key = userKey(display);
  let u = findByKey(key);
  if ((u && !u.hub && !(t.un && u.untouchable)) || (!u && isReserved(key))) return hubPage(res, 403, 'Anmeldung abgelehnt', 'Unter diesem Namen gibt es hier bereits ein eigenes Konto. Bitte melde dich mit diesem direkt an.');
  if (u && !u.active) return hubPage(res, 403, 'Konto gesperrt', 'Dieses Konto wurde hier gesperrt. Bitte wende dich an die Leitung.');
  if (!u) {
    u = { id: crypto.randomUUID(), username: display, displayName: display, level: 1, active: true, hub: true, hash: '!', created: new Date().toISOString(), lastLogin: null };
    db.users.push(u);
    logAct(null, 'Hub-Konto angelegt: ' + display);
  } else if (u.hubBlocked) { delete u.hubBlocked; } // der Hub stellt nur Tokens aus, wenn er den Zugang erlaubt
  syncWache(u);
  u.lastLogin = new Date().toISOString();
  logAct(u, 'Anmeldung über Hub');
  save();
  startSession(res, req, u);
  if (hubAutoOn()) addCookie(res, hubOffCookie(req, false));
  return hubPage(res, 200, 'Anmeldung …', 'Du wirst weitergeleitet.', true);
}
// POST /api/hub/revoke : Zugang entzogen -> Konto sofort sperren, Sitzungen beenden
async function hubRevoke(req, res) {
  const b = await readBody(req);
  const t = hubVerify(b && b.t, 'revoke');
  if (!t) return send(res, 403, { error: 'Ungültig.' });
  const u = findByKey(userKey(t.d));
  if (u && u.hub) { u.hubBlocked = true; killSessions(u.id); syncWache(u); logAct(null, 'Hub-Zugang entzogen: ' + u.displayName); save(); }
  return send(res, 200, { ok: true });
}
// POST /api/hub/sync : Der Hub führt. Er schickt Name, Passwort-Hash, Passwortwechsel-Pflicht (mc) und Sperre (blk).
async function hubSync(req, res) {
  const b = await readBody(req);
  const t = hubVerify(b && b.t, 'sync');
  if (!t) return send(res, 403, { error: 'Ungültig.' });
  let display;
  try { display = cleanDisplay(t.d); } catch { return send(res, 400, { error: 'Name hier nicht zulässig.' }); }
  if (!HASH_RE.test(String(t.h))) return send(res, 400, { error: 'Ungültiges Passwort-Format.' });
  const key = userKey(display);
  let u = findByKey(key);
  if ((u && (u.level >= OWNER_LEVEL || !u.hub)) || (!u && isReserved(key))) return send(res, 409, { error: 'Auf dieser Seite gibt es unter dem Namen schon ein lokales Konto.' });
  if (!u) {
    if (t.blk) return send(res, 200, { ok: true });
    u = { id: crypto.randomUUID(), username: display, displayName: display, level: 1, active: true, hub: true, hash: t.h, created: new Date().toISOString(), lastLogin: null };
    db.users.push(u);
    logAct(null, 'Hub-Konto angelegt: ' + display);
  } else {
    if (u.hash !== t.h) { u.hash = t.h; delete u.salt; killSessions(u.id); }
    u.displayName = display;
  }
  if (t.mc) u.mustChange = true; else delete u.mustChange;
  if (t.blk) { if (!u.hubBlocked) { u.hubBlocked = true; killSessions(u.id); } } else delete u.hubBlocked;
  syncWache(u);
  save();
  return send(res, 200, { ok: true });
}
// POST /api/hub/export : alle normalen lokalen Konten an den Hub geben; sie werden ab jetzt als Hub-Konten geführt
async function hubExport(req, res) {
  const b = await readBody(req);
  if (!hubVerify(b && b.t, 'export')) return send(res, 403, { error: 'Ungültig.' });
  const out = [];
  for (const u of db.users) {
    if (u.level >= OWNER_LEVEL || u.hubBlocked || (!u.active && !u.hub) || !HASH_RE.test(String(u.hash))) continue;
    let d;
    try { d = cleanDisplay(u.username); } catch { continue; }
    if (RESERVED.includes(userKey(d))) continue;
    u.hub = true;
    out.push({ d, h: u.hash, mc: !!u.mustChange });
  }
  save();
  return send(res, 200, { users: out });
}
// eigenes Passwort ändern: erst im Hub, damit alle Seiten dasselbe haben
async function hubPasswd(u, hash) {
  if (!HUB_URL || !HUB_SECRET) throw httpError(503, 'Das Passwort kann nicht geändert werden: Die Verbindung zum Hub ist hier nicht eingerichtet (HUB_URL und HUB_SSO_SECRET).');
  let r = null;
  try {
    r = await fetch(HUB_URL + '/api/site/passwd', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'jedi-hub' },
      body: JSON.stringify({ t: hubSign('passwd', { d: u.displayName, h: hash }) }), signal: AbortSignal.timeout(60000) });
  } catch { r = null; }
  if (!r || !r.ok) throw httpError(502, 'Der Hub ist gerade nicht erreichbar. Das Passwort wurde nicht geändert, bitte später noch einmal versuchen.');
}

/* ------------------------------------------------------------------ */
/* API                                                                 */
/* ------------------------------------------------------------------ */
async function handleApi(req, res, url) {
  const seg = url.pathname.split('/').filter(Boolean).slice(1); // ohne "api"
  const method = req.method;
  const ip = clientIp(req);

  if (method !== 'GET' && !/application\/json/.test(req.headers['content-type'] || '') && method !== 'DELETE') {
    return send(res, 415, { error: 'JSON erwartet' });
  }

  // --- Hub (eigene Prüfung per signiertem Token, kein Cookie) ---
  if (seg[0] === 'sso' && method === 'GET') return hubHandle(req, res, url);
  if (seg[0] === 'hub') {
    if (method !== 'POST' || req.headers['x-requested-with'] !== 'shadow-net') return send(res, 400, { error: 'Ungültige Anfrage.' });
    if (seg[1] === 'revoke') return hubRevoke(req, res);
    if (seg[1] === 'sync') return hubSync(req, res);
    if (seg[1] === 'export') return hubExport(req, res);
    return send(res, 404, { error: 'Unbekannte Anfrage' });
  }

  // --- öffentlich ---
  if (seg[0] === 'public' && method === 'GET') {
    return send(res, 200, { name: db.settings.name, untertitel: db.settings.untertitel, hubUrl: HUB_URL });
  }
  if (seg[0] === 'login' && method === 'POST') {
    const b = await readBody(req);
    const name = userKey(String(b.username || '').slice(0, 60));
    if (limited('ip:' + ip, 8) || limited('u:' + name, 30)) return send(res, 429, { error: 'Zu viele Versuche. Bitte in 15 Minuten erneut versuchen.' });
    const u = findByKey(name);
    const ok = u ? checkPw(String(b.password || ''), u) : (checkHashed('x', DUMMY_HASH), false);
    if (!ok) { failed('ip:' + ip); failed('u:' + name); return send(res, 401, { error: 'Benutzername oder Passwort falsch' }); }
    if (!usable(u)) return send(res, 401, { error: 'Dieses Konto ist gesperrt.' });
    fails.delete('ip:' + ip); fails.delete('u:' + name);
    if (!String(u.hash).startsWith('scrypt$')) setPw(u, String(b.password)); // altes Format auf Hub-Format umstellen
    u.lastLogin = new Date().toISOString();
    logAct(u, 'Angemeldet');
    save();
    startSession(res, req, u);
    return send(res, 200, mePayload(u));
  }

  // --- ab hier angemeldet ---
  const user = getUser(req);
  if (!user) return send(res, 401, { error: 'Nicht angemeldet' });

  if (seg[0] === 'logout' && method === 'POST') {
    sessions.delete(parseCookies(req)[COOKIE]);
    setCookie(res, req, '', 0);
    if (hubAutoOn()) addCookie(res, hubOffCookie(req, true));
    return send(res, 200, { ok: true });
  }
  if (seg[0] === 'me' && method === 'GET') return send(res, 200, mePayload(user));

  if (seg[0] === 'password' && method === 'POST') {
    const b = await readBody(req);
    if (!checkPw(String(b.old || ''), user)) return send(res, 400, { error: 'Das aktuelle Passwort ist falsch' });
    const nw = String(b.new || '');
    if (nw.length < 8 || nw.length > 200) return send(res, 400, { error: 'Das neue Passwort braucht mindestens 8 Zeichen' });
    if (checkPw(nw, user)) return send(res, 400, { error: 'Das neue Passwort muss sich vom bisherigen unterscheiden' });
    const nh = hashPw(nw);
    if (user.hub) await hubPasswd(user, nh);
    user.hash = nh; delete user.salt; delete user.mustChange;
    killSessions(user.id, parseCookies(req)[COOKIE]);
    logAct(user, 'Eigenes Passwort geändert');
    save();
    return send(res, 200, mePayload(user));
  }

  // Alles andere erst, nachdem das Startpasswort ersetzt wurde
  if (user.mustChange) return send(res, 403, { error: 'Bitte vergib zuerst ein eigenes Passwort.', code: 'must_change' });

  if (seg[0] === 'profile' && method === 'PUT') {
    const b = await readBody(req);
    if (user.level >= MACE_LEVEL) return send(res, 403, { error: 'Das Mace-Windu-Konto ist unantastbar' });
    if (user.hub) return send(res, 403, { error: 'Der Name dieses Kontos wird im Hub verwaltet' });
    const name = String(b.displayName || '').trim().slice(0, 60);
    if (name.length < 2) return send(res, 400, { error: 'Anzeigename zu kurz' });
    user.displayName = name;
    syncWache(user);
    save();
    return send(res, 200, mePayload(user));
  }

  if (seg[0] === 'settings' && method === 'PUT') {
    if (user.level < ORDEN_LEVEL) return send(res, 403, { error: 'Nur die Tempelwachen Leitung und die Ordens Leitung dürfen das ändern' });
    const b = await readBody(req);
    db.settings.name = String(b.name || '').trim().slice(0, 60) || 'Tempelwache';
    db.settings.untertitel = String(b.untertitel || '').trim().slice(0, 120);
    db.settings.willkommen = String(b.willkommen || '').trim().slice(0, 1000);
    logAct(user, 'Seiteneinstellungen geändert');
    save();
    return send(res, 200, db.settings);
  }

  if (seg[0] === 'log' && method === 'GET') {
    if (user.level < MANAGE_LEVEL) return send(res, 403, { error: 'Keine Berechtigung' });
    return send(res, 200, redactor(user)(db.log.slice(0, 200)));
  }

  // --- Benutzerverwaltung (Personal) ---
  if (seg[0] === 'users') {
    if (user.level < MANAGE_LEVEL) return send(res, 403, { error: 'Keine Berechtigung' });
    const id = seg[1];
    const R = redactor(user);
    if (method === 'GET' && !id) return send(res, 200, R(db.users.map(publicUser)));

    // Einstellbar sind nur die Stufen 1–6, und nur unterhalb der eigenen Stufe.
    const assignable = (lv) => ASSIGNABLE.includes(lv) && lv < user.level;

    if (method === 'POST' && !id) {
      const b = await readBody(req);
      const username = String(b.username || '').trim();
      const level = Number(b.level);
      if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{2,31}$/.test(username)) return send(res, 400, { error: 'Benutzername: 3–32 Zeichen (Buchstaben, Zahlen, _ . -), beginnt mit Buchstabe oder Zahl' });
      if (findByKey(userKey(username)) || isReserved(userKey(username))) return send(res, 400, { error: 'Benutzername ist bereits vergeben' });
      if (!ASSIGNABLE.includes(level)) return send(res, 400, { error: 'Ungültige Rechtestufe' });
      if (!assignable(level)) return send(res, 403, { error: 'Du kannst nur Stufen unterhalb deiner eigenen vergeben' });
      if (String(b.password || '').length < 8) return send(res, 400, { error: 'Passwort: mindestens 8 Zeichen' });
      const displayName = String(b.displayName || '').trim().slice(0, 60) || username;
      const nu = makeUser(username, displayName, level, String(b.password));
      nu.mustChange = true; // Startpasswort: beim ersten Login ein eigenes wählen
      db.users.push(nu);
      syncWache(nu);
      logAct(user, `Konto angelegt: ${username} (${LEVELS[level]}), Wachen-Register aktualisiert`);
      save();
      return send(res, 201, R(publicUser(nu)));
    }

    const target = db.users.find((x) => x.id === id);
    if (!target) return send(res, 404, { error: 'Konto nicht gefunden' });

    // Mace Windu ist unantastbar: niemand kann sein Konto ändern, sperren oder löschen.
    if (target.level >= MACE_LEVEL) return send(res, 403, { error: 'Das Mace-Windu-Konto ist unantastbar' });
    const isSelf = target.id === user.id;
    const mayTouch = isSelf || target.level < user.level;

    if (method === 'PUT') {
      if (!mayTouch) return send(res, 403, { error: 'Keine Berechtigung für dieses Konto' });
      const b = await readBody(req);
      const isOwner = target.level === OWNER_LEVEL;
      if (isOwner && ((b.level !== undefined && Number(b.level) !== OWNER_LEVEL) || b.active === false)) {
        return send(res, 400, { error: 'Das Owner-Konto kann nicht herabgestuft oder gesperrt werden' });
      }
      if (b.password && target.hub) return send(res, 400, { error: 'Dieses Konto wird im Hub verwaltet. Das Passwort bitte dort zurücksetzen.' });
      if (b.displayName !== undefined && seesNames(user.level)) { // wer die Namen nicht sieht, darf sie auch nicht ändern
        const dn = String(b.displayName).trim().slice(0, 60);
        if (target.hub) { if (dn && dn !== target.displayName) return send(res, 400, { error: 'Der Name dieses Kontos wird im Hub verwaltet' }); }
        else target.displayName = dn || target.displayName;
      }
      if (b.level !== undefined && !isOwner && !isSelf && Number(b.level) !== target.level) {
        const lv = Number(b.level);
        if (!ASSIGNABLE.includes(lv)) return send(res, 400, { error: 'Ungültige Rechtestufe' });
        if (!assignable(lv)) return send(res, 403, { error: 'Du kannst nur Stufen unterhalb deiner eigenen vergeben' });
        target.level = lv;
      }
      if (b.active !== undefined && !isSelf) { target.active = !!b.active; if (!target.active) killSessions(target.id); }
      if (b.password) {
        if (String(b.password).length < 8) return send(res, 400, { error: 'Passwort: mindestens 8 Zeichen' });
        setPw(target, String(b.password));
        if (!isSelf) target.mustChange = true; // vom Admin gesetzt: die Person wählt beim nächsten Login ein eigenes
        killSessions(target.id);
      }
      syncWache(target);
      logAct(user, `Konto geändert: ${target.username}`);
      save();
      return send(res, 200, R(publicUser(target)));
    }

    if (method === 'DELETE') {
      if (target.level === OWNER_LEVEL) return send(res, 400, { error: 'Das Owner-Konto kann nicht gelöscht werden' });
      if (isSelf) return send(res, 400, { error: 'Das eigene Konto kann nicht gelöscht werden' });
      if (!mayTouch) return send(res, 403, { error: 'Keine Berechtigung für dieses Konto' });
      if (target.hub && user.level < OWNER_LEVEL) return send(res, 400, { error: 'Hub-Konten werden im Hub gelöscht oder entzogen. Hier kannst du das Konto nur sperren (löschen kann nur der Owner).' });
      unlinkWache(target);
      db.users = db.users.filter((x) => x.id !== target.id);
      killSessions(target.id);
      logAct(user, `Konto gelöscht: ${target.username}`);
      save();
      return send(res, 200, { ok: true });
    }
    return send(res, 405, { error: 'Methode nicht erlaubt' });
  }

  // --- Sammlungen ---
  const col = seg[0];
  if (COLS[col]) {
    const def = COLS[col];
    const id = seg[1];

    if (method === 'GET' && !id) return send(res, 200, outCol(user, col, db[col]));

    if (method === 'POST' && !id) {
      if (user.level < def.perm.create) return send(res, 403, { error: 'Keine Berechtigung' });
      const r = validate(col, await readBody(req));
      if (r.error) return send(res, 400, { error: r.error });
      const rec = r.value;
      if (col === 'wachen') {
        const n = normTw(rec.twNummer);
        if (n === null) return send(res, 400, { error: 'Ungültige TW-Nummer (z. B. TW-0042)' });
        if (n && twTaken(n)) return send(res, 400, { error: 'Diese TW-Nummer ist bereits vergeben' });
        rec.twNummer = n || nextTw();
      }
      if (col === 'akten') {
        const p = db.personen.find((x) => x.id === rec.personId);
        if (p) rec.personName = p.name; else rec.personId = '';
        if (!rec.personName) return send(res, 400, { error: 'Bitte eine Person angeben' });
        if (!rec.datum) rec.datum = new Date().toISOString().slice(0, 10);
        if (!rec.wache) rec.wache = user.displayName;
        db.counters.akten += 1;
        rec.aktenzeichen = `TW-${rec.datum.slice(0, 4)}-${String(db.counters.akten).padStart(4, '0')}`;
      }
      rec.id = crypto.randomUUID();
      rec.created = new Date().toISOString();
      rec.createdBy = user.displayName;
      db[col].push(rec);
      logAct(user, `${col}: neu angelegt – ${rec.aktenzeichen || rec.titel || rec.name || rec.nummer}`);
      save();
      return send(res, 201, outCol(user, col, rec));
    }

    const rec = db[col].find((x) => x.id === id);
    if (!rec) return send(res, 404, { error: 'Eintrag nicht gefunden' });

    // Fortbildung: Wachen zuordnen / als erledigt markieren / zurücksetzen / entfernen
    if (col === 'fortbildungen' && seg[2] === 'teilnehmer' && method === 'POST') {
      if (user.level < def.perm.update) return send(res, 403, { error: 'Keine Berechtigung' });
      const b = await readBody(req);
      const w = db.wachen.find((x) => x.id === b.wacheId);
      if (!w) return send(res, 404, { error: 'Wache nicht gefunden' });
      rec.teilnehmer = rec.teilnehmer || [];
      rec.abschluesse = rec.abschluesse || {};
      const a = b.action;
      if (a === 'add') {
        if (!rec.teilnehmer.includes(w.id)) rec.teilnehmer.push(w.id);
      } else if (a === 'remove') {
        rec.teilnehmer = rec.teilnehmer.filter((x) => x !== w.id);
        delete rec.abschluesse[w.id];
      } else if (a === 'erledigt') {
        if (!rec.teilnehmer.includes(w.id)) rec.teilnehmer.push(w.id);
        const datum = /^\d{4}-\d{2}-\d{2}$/.test(b.datum || '') ? b.datum : new Date().toISOString().slice(0, 10);
        rec.abschluesse[w.id] = { datum, von: user.displayName };
      } else if (a === 'zurueck') {
        delete rec.abschluesse[w.id];
      } else {
        return send(res, 400, { error: 'Unbekannte Aktion' });
      }
      rec.updated = new Date().toISOString();
      rec.updatedBy = user.displayName;
      logAct(user, `Fortbildung „${rec.titel}“: ${w.name} – ${{ add: 'zugeordnet', remove: 'entfernt', erledigt: 'als erledigt markiert', zurueck: 'Erledigt zurückgesetzt' }[a]}`);
      save();
      return send(res, 200, outCol(user, col, rec));
    }

    if (method === 'PUT') {
      if (user.level < def.perm.update) return send(res, 403, { error: 'Keine Berechtigung' });
      const body = await readBody(req);
      if (col === 'wachen' && !seesNames(user.level) && rec.aliases && rec.aliases.length) body.name = rec.name; // Name bleibt unberührt, wenn er nicht sichtbar ist
      const r = validate(col, { ...rec, ...body });
      if (r.error) return send(res, 400, { error: r.error });
      if (col === 'wachen') {
        const n = normTw(r.value.twNummer);
        if (n === null) return send(res, 400, { error: 'Ungültige TW-Nummer (z. B. TW-0042)' });
        if (n && twTaken(n, rec.id)) return send(res, 400, { error: 'Diese TW-Nummer ist bereits vergeben' });
        r.value.twNummer = n || rec.twNummer || nextTw();
      }
      Object.assign(rec, r.value);
      if (col === 'wachen') {
        // Name und Rang verknüpfter Wachen folgen dem Konto im Personal
        const acc = linkedAccount(rec);
        if (acc) { rec.name = acc.displayName; rec.rang = RANG_BY_LEVEL[acc.level] || rec.rang; }
      }
      if (col === 'fortbildungen') {
        rec.abschluesse = rec.abschluesse || {};
        for (const k of Object.keys(rec.abschluesse)) if (!rec.teilnehmer.includes(k)) delete rec.abschluesse[k];
      }
      if (col === 'akten') {
        const p = db.personen.find((x) => x.id === rec.personId);
        if (p) rec.personName = p.name; else rec.personId = '';
        if (!rec.personName) return send(res, 400, { error: 'Bitte eine Person angeben' });
      }
      rec.updated = new Date().toISOString();
      rec.updatedBy = user.displayName;
      logAct(user, `${col}: bearbeitet – ${rec.aktenzeichen || rec.titel || rec.name || rec.nummer}`);
      save();
      return send(res, 200, outCol(user, col, rec));
    }

    if (method === 'DELETE') {
      if (user.level < def.perm.del) return send(res, 403, { error: 'Keine Berechtigung' });
      if (col === 'wachen') {
        if (linkedAccount(rec)) return send(res, 400, { error: 'Dieser Eintrag gehört zu einem Konto. Bitte das Konto im Personal ändern oder löschen.' });
        for (const f of db.fortbildungen) {
          f.teilnehmer = (f.teilnehmer || []).filter((x) => x !== rec.id);
          if (f.abschluesse) delete f.abschluesse[rec.id];
        }
      }
      db[col] = db[col].filter((x) => x.id !== id);
      logAct(user, `${col}: gelöscht – ${rec.aktenzeichen || rec.titel || rec.name || rec.nummer}`);
      save();
      return send(res, 200, { ok: true });
    }
  }

  return send(res, 404, { error: 'Unbekannte Anfrage' });
}

/* ------------------------------------------------------------------ */
/* Statische Dateien                                                   */
/* ------------------------------------------------------------------ */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json',
};

function serveStatic(req, res, url) {
  let p = decodeURIComponent(url.pathname);
  if (p === '/') p = '/index.html';
  if (p === '/index.html' && hubAutoRedirect(req, res, url)) return;
  const file = path.normalize(path.join(PUBLIC_DIR, p));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end('Verboten'); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Nicht gefunden'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}

/* ------------------------------------------------------------------ */
const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    return serveStatic(req, res, url);
  } catch (e) {
    if (!e.status) console.error('Fehler bei ' + req.method + ' ' + req.url + ':', e && e.stack || e);
    if (!res.headersSent) send(res, e.status || 500, Object.assign({ error: e.status ? e.message : 'Serverfehler' }, e.code ? { code: e.code } : {}));
  }
});

remotePull().then(() => {
  init();
  if (!HUB_SECRET) console.warn('WARNUNG: HUB_SSO_SECRET fehlt – die Anbindung an den Jedi Hub ist deaktiviert.');
  else if (!HUB_URL) console.warn('Hinweis: HUB_URL fehlt – Hub-Konten können hier ihr Passwort nicht ändern.');
  server.listen(PORT, '0.0.0.0', () => console.log('Tempelwache läuft auf Port ' + PORT + (REMOTE ? ', Dauerspeicher aktiv' : ', ohne Dauerspeicher (Daten gehen bei Neustart auf manchen Hostern verloren)')));
});
