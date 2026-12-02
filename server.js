'use strict';
/**
 * Tempelwache – Verwaltungsseite der Tempelwachen des Jedi-Ordens.
 * Reines Node.js, keine externen Pakete nötig.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

/* ------------------------------------------------------------------ */
/* Konstanten                                                          */
/* ------------------------------------------------------------------ */
// 1–5 sind einstellbar, 6 = Owner, 7 = Mace Windu (unantastbar, über allem)
const LEVELS = { 1: 'Anwärter', 2: 'Tempelwache', 3: 'Erfahrene Tempelwache', 4: 'Hohe Kammer', 5: 'Tempelwachen Leitung', 6: 'Owner', 7: 'Mace Windu' };
const OWNER_LEVEL = 6;
const MACE_LEVEL = 7;
const MACE_USERNAME = 'mace.windu';

const E = {
  aktenStatus: ['Offen', 'Festgenommen', 'In Haft', 'Verurteilt', 'Eingestellt', 'Entlassen'],
  schwere: ['Gering', 'Mittel', 'Schwer', 'Kritisch'],
  personStatus: ['Frei', 'Unter Beobachtung', 'Gesucht', 'In Haft', 'Entlassen'],
  personRang: ['Jünger', 'Padawan', 'Jedi-Ritter', 'Jedi-Meister', 'Ratsmitglied', 'Sonstige'],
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
    perm: { create: 3, update: 3, del: 4 },
    fields: {
      name: { max: 120, req: true }, rang: { enum: E.wachenRang }, abzeichen: { max: 30 },
      status: { enum: E.wachenStatus }, einheit: { max: 120 }, eintritt: { date: true }, notizen: { max: 5000 },
    },
  },
  fortbildungen: {
    perm: { create: 3, update: 3, del: 4 },
    fields: {
      titel: { max: 200, req: true }, ausbilder: { max: 120 }, datum: { date: true }, ort: { max: 120 },
      status: { enum: E.fortStatus }, beschreibung: { max: 5000 }, teilnehmer: { list: true },
    },
  },
  ankuendigungen: {
    perm: { create: 3, update: 3, del: 3 },
    fields: { titel: { max: 200, req: true }, text: { max: 5000 } },
  },
};

/* ------------------------------------------------------------------ */
/* Datenbank (JSON-Datei)                                              */
/* ------------------------------------------------------------------ */
let db;

function hashPassword(pw, salt) {
  return crypto.scryptSync(pw, salt, 64).toString('hex');
}
function makeUser(username, displayName, level, password) {
  const salt = crypto.randomBytes(16).toString('hex');
  return {
    id: crypto.randomUUID(), username, displayName, level, active: true,
    salt, hash: hashPassword(password, salt), created: new Date().toISOString(), lastLogin: null,
  };
}

function save() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
}

/* Wachen-Register wird automatisch aus dem Personal gepflegt:
   jedes Konto der Stufen 1–5 hat genau einen verknüpften Wachen-Eintrag. */
const RANG_BY_LEVEL = { 1: 'Anwärter', 2: 'Tempelwache', 3: 'Erfahrene Tempelwache', 4: 'Hohe Kammer', 5: 'Tempelwachen Leitung' };

function syncWache(u) {
  if (!u || u.level < 1 || u.level > 5) return null;
  let w = db.wachen.find((x) => x.userId === u.id);
  if (!w) {
    w = {
      id: crypto.randomUUID(), userId: u.id, name: u.displayName, rang: RANG_BY_LEVEL[u.level], abzeichen: '',
      status: 'Im Dienst', einheit: '', eintritt: String(u.created || new Date().toISOString()).slice(0, 10), notizen: '',
      created: new Date().toISOString(), createdBy: 'Automatisch (Personal)',
    };
    db.wachen.push(w);
  }
  w.name = u.displayName;
  w.rang = RANG_BY_LEVEL[u.level];
  if (!u.active && w.status !== 'Suspendiert') { w.status = 'Suspendiert'; w.autoSuspended = true; }
  else if (u.active && w.autoSuspended) { w.status = 'Im Dienst'; delete w.autoSuspended; }
  return w;
}
function unlinkWache(u) {
  const w = db.wachen.find((x) => x.userId === u.id);
  if (!w) return;
  w.userId = '';
  w.status = 'Außer Dienst';
  delete w.autoSuspended;
}
const linkedAccount = (w) => (w.userId ? db.users.find((u) => u.id === w.userId) : null);

// Stellt sicher, dass es genau das unantastbare Mace-Windu-Konto gibt.
function ensureMace() {
  if (db.users.some((u) => u.level === MACE_LEVEL)) return false;
  const pw = process.env.MACE_PASSWORD || crypto.randomBytes(6).toString('base64url');
  db.users = db.users.filter((u) => u.username.toLowerCase() !== MACE_USERNAME);
  db.users.push(makeUser(MACE_USERNAME, 'Mace Windu', MACE_LEVEL, pw));
  console.log('Mace-Windu-Konto angelegt:  Benutzername: ' + MACE_USERNAME + '   Passwort: ' + pw);
  return true;
}

function init() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(DB_FILE)) {
    db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    for (const c of Object.keys(COLS)) db[c] = db[c] || [];
    db.users = db.users || [];
    db.log = db.log || [];
    db.counters = db.counters || { akten: 0 };
    db.settings = db.settings || {};
    let changed = false;
    if (!db.version) {
      // Umstellung auf die neuen Stufen: alt 5 (Owner) -> 6, alt 4 (Kommandant) -> 5 (Leitung)
      for (const u of db.users) { if (u.level === 5) u.level = OWNER_LEVEL; else if (u.level === 4) u.level = 5; }
      const rangMap = { 'Wachen-Veteran': 'Erfahrene Tempelwache', 'Wachen-Offizier': 'Hohe Kammer', Kommandant: 'Tempelwachen Leitung' };
      for (const w of db.wachen) if (rangMap[w.rang]) w.rang = rangMap[w.rang];
      db.version = 2;
      changed = true;
    }
    if (ensureMace()) changed = true;
    for (const u of db.users) syncWache(u); // bestehendes Personal ins Wachen-Register übernehmen
    save();
    return;
  }
  db = {
    settings: {
      name: 'Tempelwache',
      untertitel: 'Wächter des Jedi-Tempels',
      willkommen: 'Willkommen im Register der Tempelwache. Wir wahren Kodex und Ordnung des Tempels.',
    },
    version: 2, users: [], log: [], counters: { akten: 0 },
  };
  for (const c of Object.keys(COLS)) db[c] = [];
  const pw = process.env.OWNER_PASSWORD || crypto.randomBytes(6).toString('base64url');
  db.users.push(makeUser('owner', 'Owner', OWNER_LEVEL, pw));
  console.log('\n=== Erster Start ===');
  console.log('Owner-Konto angelegt:  Benutzername: owner   Passwort: ' + pw);
  ensureMace();
  save();
  console.log('Bitte die Passwörter nach dem ersten Login ändern.\n');
}

function logAct(user, text) {
  db.log.unshift({ time: new Date().toISOString(), user: user ? user.displayName : 'System', text });
  if (db.log.length > 500) db.log.length = 500;
}

/* ------------------------------------------------------------------ */
/* Sessions                                                            */
/* ------------------------------------------------------------------ */
const sessions = new Map(); // token -> { userId, expires }
const SESSION_MS = 1000 * 60 * 60 * 12;

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function getUser(req) {
  const tok = parseCookies(req).tw_sid;
  const s = tok && sessions.get(tok);
  if (!s) return null;
  if (s.expires < Date.now()) { sessions.delete(tok); return null; }
  const u = db.users.find((x) => x.id === s.userId);
  if (!u || !u.active) return null;
  s.expires = Date.now() + SESSION_MS;
  return u;
}

const attempts = new Map(); // ip -> { n, until }
function locked(ip) {
  const a = attempts.get(ip);
  return a && a.until > Date.now();
}
function failed(ip) {
  const a = attempts.get(ip) || { n: 0, until: 0 };
  a.n += 1;
  if (a.n >= 8) { a.until = Date.now() + 5 * 60 * 1000; a.n = 0; }
  attempts.set(ip, a);
}

/* ------------------------------------------------------------------ */
/* Hilfsfunktionen                                                     */
/* ------------------------------------------------------------------ */
function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 200 * 1024) { reject(new Error('Anfrage zu groß')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new Error('Ungültiges JSON')); }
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
  perms.manageUsers = level >= 5;
  perms.editSettings = level >= OWNER_LEVEL;
  return perms;
}

function mePayload(u) {
  return {
    id: u.id, username: u.username, displayName: u.displayName, level: u.level, label: LEVELS[u.level],
    perms: permsFor(u.level), enums: E, levels: LEVELS, settings: db.settings,
  };
}
function publicUser(u) {
  return { id: u.id, username: u.username, displayName: u.displayName, level: u.level, label: LEVELS[u.level], active: u.active, created: u.created, lastLogin: u.lastLogin };
}

/* ------------------------------------------------------------------ */
/* API                                                                 */
/* ------------------------------------------------------------------ */
async function handleApi(req, res, url) {
  const seg = url.pathname.split('/').filter(Boolean).slice(1); // ohne "api"
  const method = req.method;
  const ip = req.socket.remoteAddress || '?';

  if (method !== 'GET' && !/application\/json/.test(req.headers['content-type'] || '') && method !== 'DELETE') {
    return send(res, 415, { error: 'JSON erwartet' });
  }

  // --- öffentlich ---
  if (seg[0] === 'public' && method === 'GET') {
    return send(res, 200, { name: db.settings.name, untertitel: db.settings.untertitel });
  }
  if (seg[0] === 'login' && method === 'POST') {
    if (locked(ip)) return send(res, 429, { error: 'Zu viele Versuche. Bitte in einigen Minuten erneut versuchen.' });
    const b = await readBody(req);
    const u = db.users.find((x) => x.username.toLowerCase() === String(b.username || '').trim().toLowerCase());
    let ok = false;
    if (u && u.active) {
      const h = Buffer.from(hashPassword(String(b.password || ''), u.salt), 'hex');
      ok = crypto.timingSafeEqual(h, Buffer.from(u.hash, 'hex'));
    }
    if (!ok) { failed(ip); return send(res, 401, { error: 'Benutzername oder Passwort falsch' }); }
    attempts.delete(ip);
    const token = crypto.randomBytes(32).toString('hex');
    sessions.set(token, { userId: u.id, expires: Date.now() + SESSION_MS });
    u.lastLogin = new Date().toISOString();
    logAct(u, 'Angemeldet');
    save();
    res.setHeader('Set-Cookie', `tw_sid=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}`);
    return send(res, 200, mePayload(u));
  }

  // --- ab hier angemeldet ---
  const user = getUser(req);
  if (!user) return send(res, 401, { error: 'Nicht angemeldet' });

  if (seg[0] === 'logout' && method === 'POST') {
    const tok = parseCookies(req).tw_sid;
    sessions.delete(tok);
    res.setHeader('Set-Cookie', 'tw_sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
    return send(res, 200, { ok: true });
  }
  if (seg[0] === 'me' && method === 'GET') return send(res, 200, mePayload(user));

  if (seg[0] === 'password' && method === 'POST') {
    const b = await readBody(req);
    const h = Buffer.from(hashPassword(String(b.old || ''), user.salt), 'hex');
    if (!crypto.timingSafeEqual(h, Buffer.from(user.hash, 'hex'))) return send(res, 400, { error: 'Altes Passwort ist falsch' });
    if (String(b.new || '').length < 8) return send(res, 400, { error: 'Das neue Passwort braucht mindestens 8 Zeichen' });
    user.salt = crypto.randomBytes(16).toString('hex');
    user.hash = hashPassword(String(b.new), user.salt);
    logAct(user, 'Eigenes Passwort geändert');
    save();
    return send(res, 200, { ok: true });
  }

  if (seg[0] === 'profile' && method === 'PUT') {
    const b = await readBody(req);
    if (user.level >= MACE_LEVEL) return send(res, 403, { error: 'Das Mace-Windu-Konto ist unantastbar' });
    const name = String(b.displayName || '').trim().slice(0, 60);
    if (name.length < 2) return send(res, 400, { error: 'Anzeigename zu kurz' });
    user.displayName = name;
    syncWache(user);
    save();
    return send(res, 200, mePayload(user));
  }

  if (seg[0] === 'settings' && method === 'PUT') {
    if (user.level < OWNER_LEVEL) return send(res, 403, { error: 'Nur der Owner darf das ändern' });
    const b = await readBody(req);
    db.settings.name = String(b.name || '').trim().slice(0, 60) || 'Tempelwache';
    db.settings.untertitel = String(b.untertitel || '').trim().slice(0, 120);
    db.settings.willkommen = String(b.willkommen || '').trim().slice(0, 1000);
    logAct(user, 'Seiteneinstellungen geändert');
    save();
    return send(res, 200, db.settings);
  }

  if (seg[0] === 'log' && method === 'GET') {
    if (user.level < 5) return send(res, 403, { error: 'Keine Berechtigung' });
    return send(res, 200, db.log.slice(0, 200));
  }

  // --- Benutzerverwaltung (Personal) ---
  if (seg[0] === 'users') {
    if (user.level < 5) return send(res, 403, { error: 'Keine Berechtigung' });
    const id = seg[1];
    if (method === 'GET' && !id) return send(res, 200, db.users.map(publicUser));

    // Einstellbar sind nur die Stufen 1–5, und nur unterhalb der eigenen Stufe.
    const assignable = (lv) => [1, 2, 3, 4, 5].includes(lv) && lv < user.level;

    if (method === 'POST' && !id) {
      const b = await readBody(req);
      const username = String(b.username || '').trim();
      const level = Number(b.level);
      if (!/^[A-Za-z0-9_.-]{3,32}$/.test(username)) return send(res, 400, { error: 'Benutzername: 3–32 Zeichen (Buchstaben, Zahlen, _ . -)' });
      if (db.users.some((x) => x.username.toLowerCase() === username.toLowerCase())) return send(res, 400, { error: 'Benutzername ist bereits vergeben' });
      if (![1, 2, 3, 4, 5].includes(level)) return send(res, 400, { error: 'Ungültige Rechtestufe' });
      if (!assignable(level)) return send(res, 403, { error: 'Du kannst nur Stufen unterhalb deiner eigenen vergeben' });
      if (String(b.password || '').length < 8) return send(res, 400, { error: 'Passwort: mindestens 8 Zeichen' });
      const displayName = String(b.displayName || '').trim().slice(0, 60) || username;
      const nu = makeUser(username, displayName, level, String(b.password));
      db.users.push(nu);
      syncWache(nu);
      logAct(user, `Konto angelegt: ${username} (${LEVELS[level]}), Wachen-Register aktualisiert`);
      save();
      return send(res, 201, publicUser(nu));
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
      if (b.displayName !== undefined) target.displayName = String(b.displayName).trim().slice(0, 60) || target.displayName;
      if (b.level !== undefined && !isOwner && !isSelf && Number(b.level) !== target.level) {
        const lv = Number(b.level);
        if (![1, 2, 3, 4, 5].includes(lv)) return send(res, 400, { error: 'Ungültige Rechtestufe' });
        if (!assignable(lv)) return send(res, 403, { error: 'Du kannst nur Stufen unterhalb deiner eigenen vergeben' });
        target.level = lv;
      }
      if (b.active !== undefined && !isSelf) target.active = !!b.active;
      if (b.password) {
        if (String(b.password).length < 8) return send(res, 400, { error: 'Passwort: mindestens 8 Zeichen' });
        target.salt = crypto.randomBytes(16).toString('hex');
        target.hash = hashPassword(String(b.password), target.salt);
      }
      syncWache(target);
      logAct(user, `Konto geändert: ${target.username}`);
      save();
      return send(res, 200, publicUser(target));
    }

    if (method === 'DELETE') {
      if (target.level === OWNER_LEVEL) return send(res, 400, { error: 'Das Owner-Konto kann nicht gelöscht werden' });
      if (isSelf) return send(res, 400, { error: 'Das eigene Konto kann nicht gelöscht werden' });
      if (!mayTouch) return send(res, 403, { error: 'Keine Berechtigung für dieses Konto' });
      unlinkWache(target);
      db.users = db.users.filter((x) => x.id !== target.id);
      for (const [t, s] of sessions) if (s.userId === target.id) sessions.delete(t);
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

    if (method === 'GET' && !id) return send(res, 200, db[col]);

    if (method === 'POST' && !id) {
      if (user.level < def.perm.create) return send(res, 403, { error: 'Keine Berechtigung' });
      const r = validate(col, await readBody(req));
      if (r.error) return send(res, 400, { error: r.error });
      const rec = r.value;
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
      return send(res, 201, rec);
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
      return send(res, 200, rec);
    }

    if (method === 'PUT') {
      if (user.level < def.perm.update) return send(res, 403, { error: 'Keine Berechtigung' });
      const r = validate(col, { ...rec, ...(await readBody(req)) });
      if (r.error) return send(res, 400, { error: r.error });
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
      return send(res, 200, rec);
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
  const file = path.normalize(path.join(PUBLIC_DIR, p));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end('Verboten'); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Nicht gefunden'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}

/* ------------------------------------------------------------------ */
init();

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; script-src 'self'");
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    return serveStatic(req, res, url);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) send(res, 400, { error: e.message || 'Fehler' });
  }
});

server.listen(PORT, () => console.log(`Tempelwache läuft auf http://localhost:${PORT}`));
