'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const attendance = require('./attendance');
const { createAuth, digits, hashPin } = require('./auth');
const { createBackup, restoreBackup } = require('./backup');
const defaultFace = require('./face');
const geo = require('./geo');
const policy = require('./policy');
const { createStore, isMap, merge } = require('./store');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const TYPES = {
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
};
const MB = 1024 * 1024;
const MAX_JSON = 3 * MB;
const MAX_FILE = 5 * MB;
const MAX_RESTORE = 60 * MB;
const COOKIE = 'hr_session';
const CHALLENGE_MS = 90 * 1000;
const REPEAT_MS = 60 * 1000;
const ATTEMPT_WINDOW_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 15;

class HttpError extends Error {
  constructor(status, code, extra) {
    super(code);
    Object.assign(this, { status, code, extra });
  }
}

const need = (ok, code) => {
  if (!ok) throw new HttpError(400, code);
};

function fileType(data) {
  const starts = (...bytes) => bytes.every((b, i) => data[i] === b);
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (starts(0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (starts(0x25, 0x50, 0x44, 0x46)) return 'application/pdf';
  if (data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

function createApp({ db, face = defaultFace, lookupAddress = geo.lookupAddress, now = Date.now }) {
  const store = createStore(db);
  const auth = createAuth(db, store);
  const challenges = new Map();
  const attempts = new Map();
  const routes = [];
  const route = (method, pattern, roles, handler) => routes.push({ method, pattern, roles, handler });
  const EVERYONE = ['admin', 'manager', 'staff'];
  const OFFICE = ['admin', 'manager'];
  const ADMIN = ['admin'];

  const punchRules = () => ({ ...policy.DEFAULT_PUNCH_RULES, ...store.get('settings', 'punch') });
  const savedFace = (staffId) => db.prepare('SELECT data FROM faces WHERE staff_id = ?').get(staffId)?.data;

  // ---- sign in ----
  route('POST', /^\/api\/login$/, null, async ({ body, setCookie }) => {
    const mobile = digits(body.mobile);
    const pin = String(body.pin ?? '');
    if (!/^\d{10}$/.test(mobile) || !/^\d{6}$/.test(pin)) throw new HttpError(401, 'wrong_login');
    const result = await auth.login(mobile, pin);
    if (result.error) throw new HttpError(result.error === 'locked' ? 429 : 401, result.error);
    setCookie(result.token, result.maxAge);
    return {};
  });
  route('POST', /^\/api\/logout$/, null, ({ token, setCookie }) => {
    auth.logout(token);
    setCookie('', 0);
    return {};
  });
  route('GET', /^\/api\/me$/, null, ({ user }) => (user ? { role: user.role, id: user.id, name: user.name } : { role: null }));
  route('POST', /^\/api\/kiosk\/pin$/, OFFICE, async ({ body }) => {
    const error = await auth.checkStaffPin(String(body.staffId ?? ''), String(body.pin ?? ''));
    if (error) throw new HttpError(error === 'locked' ? 429 : 403, error === 'locked' ? 'locked' : 'wrong_pin');
    return {};
  });

  // ---- records ----
  const collection = (name) => {
    if (!policy.COLLECTIONS.includes(name)) throw new HttpError(404, 'not_found');
    return name;
  };
  const check = (col, id, data) => {
    const wrong = policy.problem(col, id, data);
    if (wrong) throw new HttpError(422, wrong);
  };
  const removeStaff = (id) => {
    for (const table of ['pins', 'faces']) db.prepare(`DELETE FROM ${table} WHERE staff_id = ?`).run(id);
    auth.endSessions(id);
  };

  /** PINs live apart from the staff record, hashed, and are never sent back to a browser. */
  async function saveStaff(id, { pin, hasPin, hasFace, ...data }) {
    check('staff', id, data);
    const hash = pin ? (need(/^\d{6}$/.test(pin), 'bad_pin'), await hashPin(pin)) : null;
    const mobile = digits(data.phone);
    const signsIn = data.active !== false && (hash || auth.savedPin(id));
    if (signsIn && mobile.length !== 10) throw new HttpError(422, 'mobile_needed');
    if (signsIn && auth.mobileTaken(mobile, id)) throw new HttpError(409, 'mobile_taken');
    store.set('staff', id, data);
    if (hash) db.prepare('INSERT INTO pins VALUES (?, ?) ON CONFLICT (staff_id) DO UPDATE SET hash = excluded.hash').run(id, hash);
    if (hash || data.active === false) auth.endSessions(id);
  }

  /** Someone editing a day from an old screen must not wipe a face punch that arrived meanwhile. */
  function keepPunch(current, marks) {
    return Object.fromEntries(
      Object.entries(marks).map(([staffId, mark]) => {
        const saved = current?.[staffId];
        if (!isMap(mark) || saved?.src !== 'face') return [staffId, mark];
        const kept = Object.fromEntries(['src', 'in', 'inAt', 'out', 'outAt'].filter((k) => saved[k] && !(k in mark)).map((k) => [k, saved[k]]));
        return [staffId, { ...kept, ...mark }];
      }),
    );
  }

  function leaveRequestFrom(user, body) {
    const { type, from } = body;
    const half = body.half === true;
    const to = half ? from : body.to || from;
    need(policy.LEAVE_TYPES.has(type) && attendance.isDate(from) && attendance.isDate(to) && to >= from, 'invalid_record');
    const holidays = new Set(store.list('leaveHolidays').map((h) => h.id));
    let days = 0;
    let count = 0;
    for (let at = Date.parse(from); at <= Date.parse(to); at += 86400000) {
      need(++count <= 370, 'invalid_record');
      const day = new Date(at);
      if (day.getUTCDay() !== 0 && !holidays.has(day.toISOString().slice(0, 10))) days++;
    }
    const reason = String(body.reason ?? '').trim().slice(0, 200);
    return { employeeId: user.id, type, from, to, half, reason, days: half ? 0.5 : days, status: 'pending', appliedOn: attendance.istDate(now()), via: 'app' };
  }

  route('GET', /^\/api\/changes$/, EVERYONE, () => Object.fromEntries(policy.COLLECTIONS.map((c) => [c, store.revision(c)])));
  route('GET', /^\/api\/db\/(\w+)$/, EVERYONE, ({ user, params, query }) => {
    const col = collection(params[0]);
    const month = query.get('month');
    const docs = policy.visible(user, col, store.list(col)).filter((d) => !month || d.data.month === month);
    if (col === 'staff') {
      const ids = (table) => new Set(db.prepare(`SELECT staff_id FROM ${table}`).all().map((r) => r.staff_id));
      const [pins, faces] = [ids('pins'), ids('faces')];
      for (const d of docs) d.data = { ...d.data, hasPin: pins.has(d.id), hasFace: faces.has(d.id) };
    }
    return { rev: store.revision(col), docs };
  });
  route('POST', /^\/api\/db\/(\w+)$/, EVERYONE, async ({ user, params, body }) => {
    const col = collection(params[0]);
    const id = store.newId();
    if (user.role === 'staff') {
      if (col !== 'leaveRequests') throw new HttpError(403, 'not_allowed');
      store.set(col, id, leaveRequestFrom(user, body));
    } else {
      if (!policy.canWrite(user, col)) throw new HttpError(403, 'not_allowed');
      if (col === 'staff') await saveStaff(id, body);
      else {
        check(col, id, body);
        store.set(col, id, body);
      }
    }
    return { id };
  });
  route('PUT', /^\/api\/db\/(\w+)\/([\w-]+)$/, OFFICE, async ({ user, params: [name, id], body }) => {
    const col = collection(name);
    if (!policy.canWrite(user, col)) throw new HttpError(403, 'not_allowed');
    if (col === 'staff') await saveStaff(id, body);
    else {
      const data = col === 'attendance' && isMap(body.marks) ? merge({}, { ...body, marks: keepPunch(store.get(col, id)?.marks, body.marks) }) : body;
      check(col, id, data);
      store.set(col, id, data);
    }
    return {};
  });
  route('PATCH', /^\/api\/db\/(\w+)\/([\w-]+)$/, OFFICE, ({ user, params: [name, id], body }) => {
    const col = collection(name);
    if (!policy.canWrite(user, col) || col === 'staff') throw new HttpError(403, 'not_allowed');
    const current = store.get(col, id);
    // The screens create the record themselves when they are told it is not there yet.
    if (!current) throw new HttpError(404, 'invalid_argument');
    const patch = col === 'attendance' && isMap(body.marks) ? { ...body, marks: keepPunch(current.marks, body.marks) } : body;
    const next = merge(current, patch);
    check(col, id, next);
    store.set(col, id, next);
    return {};
  });
  route('DELETE', /^\/api\/db\/(\w+)\/([\w-]+)$/, OFFICE, ({ user, params: [name, id] }) => {
    const col = collection(name);
    if (!policy.canWrite(user, col)) throw new HttpError(403, 'not_allowed');
    store.remove(col, id);
    if (col === 'staff') removeStaff(id);
    return {};
  });

  // ---- staff documents ----
  route('POST', /^\/api\/files$/, OFFICE, ({ file }) => {
    const type = fileType(file);
    if (!type) throw new HttpError(422, 'unsupported_type');
    const id = store.newId();
    db.prepare('INSERT INTO blobs VALUES (?, ?, ?)').run(id, type, file);
    return { id, url: `/_blob/${id}`, sizeBytes: file.length };
  });
  route('DELETE', /^\/api\/files\/(\w+)$/, OFFICE, ({ params: [id] }) => {
    db.prepare('DELETE FROM blobs WHERE id = ?').run(id);
    return {};
  });

  // ---- punching: location first, then face ----
  const rowView = (p) => ({
    id: p.id, staffId: p.staff_id, name: p.name, kind: p.kind, ok: Boolean(p.ok), reason: p.reason, at: p.at, place: p.place, address: p.address,
    lat: p.lat, lng: p.lng, accuracy: p.accuracy, distance: p.distance, matchPercent: p.match_percent,
  });

  function record(staff, office, kind, reading, result) {
    const has = geo.isPoint(reading);
    const { lastInsertRowid } = db
      .prepare(
        `INSERT INTO punches (staff_id, name, kind, ok, reason, at, place, address, lat, lng, accuracy, distance, match_percent)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        staff.id, staff.name, kind, result.ok ? 1 : 0, result.reason ?? null, now(),
        // Only a punch inside the radius may carry the office's name.
        result.ok ? office.name : null, result.ok ? office.address : null,
        has ? reading.lat : null, has ? reading.lng : null, has ? reading.accuracy ?? null : null,
        result.distance ?? null, result.percent ?? null,
      );
    return rowView(db.prepare('SELECT * FROM punches WHERE id = ?').get(lastInsertRowid));
  }

  /** Staff punch for themselves. A shared check-in device, signed in by the office, punches for whoever is standing there. */
  function punchingStaff(user, body) {
    const staff = auth.staffUser(user.role === 'staff' ? user.id : String(body.staffId ?? ''));
    if (!staff) throw new HttpError(404, 'not_found');
    return staff;
  }

  function officeFor(staff) {
    const offices = store.list('offices').map((o) => o.data);
    const branch = staff.data.branch || '';
    const own = offices.find((o) => o.branch === branch);
    return own || (!branch && offices.length === 1 ? offices[0] : null);
  }

  function readyToPunch(staff) {
    const office = officeFor(staff);
    if (!office) throw new HttpError(409, 'no_office');
    if (!savedFace(staff.id)) throw new HttpError(409, 'no_saved_face');
    const last = db.prepare('SELECT at FROM punches WHERE staff_id = ? AND ok = 1 ORDER BY at DESC LIMIT 1').get(staff.id);
    if (last && now() - last.at < REPEAT_MS) throw new HttpError(409, 'just_punched');
    const next = attendance.nextPunch(store, staff.id, now());
    if (!next.kind) throw new HttpError(409, 'day_complete');
    return { office, next };
  }

  function limitAttempts(staffId) {
    const recent = (attempts.get(staffId) || []).filter((t) => now() - t < ATTEMPT_WINDOW_MS);
    if (recent.length >= MAX_ATTEMPTS) throw new HttpError(429, 'too_many_attempts');
    attempts.set(staffId, [...recent, now()]);
  }

  function requireLocation(staff, office, kind, reading) {
    const place = geo.checkLocation(reading, office, punchRules().maxAccuracy);
    if (!place.ok) {
      record(staff, office, kind, reading, place);
      throw new HttpError(403, place.reason, { distance: place.distance, radius: office.radius, accuracy: reading.accuracy });
    }
    return place;
  }

  route('POST', /^\/api\/punch\/start$/, EVERYONE, ({ user, body }) => {
    const staff = punchingStaff(user, body);
    const { office, next } = readyToPunch(staff);
    limitAttempts(staff.id);
    const place = requireLocation(staff, office, next.kind, body);
    const side = punchRules().headTurn ? (crypto.randomInt(2) ? 'left' : 'right') : null;
    const challenge = { id: crypto.randomUUID(), side, expires: now() + CHALLENGE_MS };
    challenges.set(staff.id, challenge);
    return { challengeId: challenge.id, turn: side, kind: next.kind, distance: place.distance, place: office.name };
  });
  route('POST', /^\/api\/punch\/finish$/, EVERYONE, async ({ user, body }) => {
    const staff = punchingStaff(user, body);
    const challenge = challenges.get(staff.id);
    challenges.delete(staff.id);
    if (!challenge || challenge.id !== body.challengeId || challenge.expires < now()) throw new HttpError(409, 'challenge_expired');
    const { office, next } = readyToPunch(staff);
    const place = requireLocation(staff, office, next.kind, body);
    const turned = challenge.side ? body.turned : null;
    if (challenge.side) need(Array.isArray(turned) && turned.length >= 1 && turned.length <= 3, 'bad_photo');

    const saved = savedFace(staff.id);
    const { matchPercent } = punchRules();
    const match = await face.verify({ front: body.front, turned, side: challenge.side, saved: JSON.parse(saved), minPercent: matchPercent });
    if (!match.ok) {
      record(staff, office, next.kind, body, { ...match, distance: place.distance });
      throw new HttpError(403, match.reason, { matchPercent: match.percent, minPercent: matchPercent });
    }
    // The face check takes a moment, so look again for a punch or an admin change made meanwhile.
    const current = punchingStaff(user, body);
    if (savedFace(staff.id) !== saved || (current.data.branch || '') !== (staff.data.branch || '')) throw new HttpError(409, 'challenge_expired');
    const latest = readyToPunch(current).next;
    if (latest.kind !== next.kind || latest.date !== next.date) throw new HttpError(409, 'challenge_expired');

    const punch = record(staff, office, next.kind, body, { ...match, distance: place.distance });
    const proof = { place: office.name, lat: punch.lat, lng: punch.lng, distance: Math.round(place.distance), match: Math.floor(match.percent) };
    return { punch, ...attendance.applyPunch(store, staff.id, next, punch.at, proof) };
  });
  route('GET', /^\/api\/punches$/, OFFICE, ({ query }) => {
    const date = query.get('date') || attendance.istDate(now());
    need(attendance.isDate(date), 'invalid_record');
    const rows = db.prepare('SELECT * FROM punches WHERE at >= ? AND at < ? ORDER BY at DESC, id DESC').all(...attendance.dayRange(date));
    return { date, punches: rows.map(rowView) };
  });

  // ---- faces and office address ----
  const activeStaff = (id) => {
    const staff = auth.staffUser(id);
    if (!staff) throw new HttpError(404, 'not_found');
    return staff;
  };
  route('POST', /^\/api\/faces\/([\w-]+)$/, ADMIN, async ({ body, params: [id] }) => {
    activeStaff(id);
    need(body.consent === true, 'consent_needed');
    need(Array.isArray(body.photos) && body.photos.length === 3, 'bad_photo');
    const faces = await face.readEnrolment(body.photos);
    activeStaff(id);
    const { matchPercent } = punchRules();
    const twin = db.prepare('SELECT * FROM faces WHERE staff_id <> ?').all(id).find((o) =>
      faces.some((f) => face.matchPercent(face.bestDistance(f, JSON.parse(o.data))) >= matchPercent),
    );
    if (twin) throw new HttpError(409, 'face_already_used', { name: store.get('staff', twin.staff_id)?.name || 'someone else' });
    db.prepare('INSERT INTO faces VALUES (?, ?, ?) ON CONFLICT (staff_id) DO UPDATE SET data = excluded.data, consent_at = excluded.consent_at').run(id, JSON.stringify(faces), now());
    store.touch('staff');
    return {};
  });
  route('DELETE', /^\/api\/faces\/([\w-]+)$/, ADMIN, ({ params: [id] }) => {
    db.prepare('DELETE FROM faces WHERE staff_id = ?').run(id);
    store.touch('staff');
    return {};
  });
  route('POST', /^\/api\/address$/, ADMIN, async ({ body }) => {
    need(geo.isPoint(body), 'bad_location');
    try {
      return { address: await lookupAddress(body) };
    } catch {
      throw new HttpError(502, 'address_lookup_failed');
    }
  });

  // ---- backup ----
  route('GET', /^\/api\/backup$/, ADMIN, () => createBackup(db, now()));
  route('POST', /^\/api\/restore$/, ADMIN, ({ body }) => {
    try {
      restoreBackup(db, body);
    } catch (err) {
      console.error('Restore refused:', err.message);
      throw new HttpError(422, 'bad_backup');
    }
    challenges.clear();
    policy.COLLECTIONS.forEach(store.touch);
    return {};
  });

  // ---- plumbing ----
  async function readBytes(req, limit) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) throw new HttpError(413, 'too_big');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }

  async function readJson(req, limit) {
    if (!/^application\/json\b/.test(req.headers['content-type'] || '')) throw new HttpError(415, 'bad_request');
    let body;
    try {
      body = JSON.parse((await readBytes(req, limit)).toString('utf8'));
    } catch (err) {
      throw err instanceof HttpError ? err : new HttpError(400, 'bad_request');
    }
    need(isMap(body), 'bad_request');
    return body;
  }

  async function handleApi(req, res, url) {
    const token = new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`).exec(req.headers.cookie || '')?.[1];
    const found = routes.map((r) => ({ ...r, m: r.pattern.exec(url.pathname) })).find((r) => r.m && r.method === req.method);
    if (!found) throw new HttpError(404, 'not_found');
    const user = auth.userFor(token);
    if (found.roles && !user) throw new HttpError(401, 'login_needed');
    if (found.roles && !found.roles.includes(user.role)) throw new HttpError(403, 'not_allowed');

    const input = {};
    if (url.pathname === '/api/files') {
      // A plain form on another site cannot send this type, so it cannot upload as the signed-in person.
      if (req.headers['content-type'] !== 'application/octet-stream') throw new HttpError(415, 'bad_request');
      input.file = await readBytes(req, MAX_FILE);
    } else if (['POST', 'PUT', 'PATCH'].includes(req.method)) {
      input.body = await readJson(req, url.pathname === '/api/restore' ? MAX_RESTORE : MAX_JSON);
    }
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    const result = await found.handler({
      ...input, user, token, query: url.searchParams, params: found.m.slice(1),
      setCookie: (value, maxAge) =>
        res.setHeader('Set-Cookie', `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`),
    });
    sendJson(res, 200, result);
  }

  function sendJson(res, status, value) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(value));
  }

  function sendBlob(req, res, id) {
    const token = new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`).exec(req.headers.cookie || '')?.[1];
    const user = auth.userFor(token);
    const blob = user && OFFICE.includes(user.role) && db.prepare('SELECT * FROM blobs WHERE id = ?').get(id);
    if (!blob) throw new HttpError(404, 'not_found');
    res.writeHead(200, { 'Content-Type': blob.type, 'Cache-Control': 'private, no-store', 'Content-Disposition': 'inline' });
    res.end(Buffer.from(blob.data));
  }

  function sendFile(req, res, url) {
    const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    const type = TYPES[path.extname(name)];
    if (!['GET', 'HEAD'].includes(req.method) || !type || !/^(vendor\/)?[\w-][\w.-]*$/.test(name)) throw new HttpError(404, 'not_found');
    let data;
    try {
      data = fs.readFileSync(path.join(PUBLIC_DIR, name));
    } catch {
      throw new HttpError(404, 'not_found');
    }
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': name.startsWith('vendor/') ? 'public, max-age=604800' : 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : data);
  }

  return http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(self), geolocation=(self)');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    try {
      const url = new URL(req.url, 'http://localhost');
      const blob = /^\/_blob\/(\w+)$/.exec(url.pathname);
      if (url.pathname === '/healthz') sendJson(res, 200, { ok: true });
      else if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
      else if (blob) sendBlob(req, res, blob[1]);
      else sendFile(req, res, url);
    } catch (err) {
      if (err instanceof HttpError) sendJson(res, err.status, { error: err.code, ...err.extra });
      else if (err instanceof defaultFace.FaceError) sendJson(res, 422, { error: err.code });
      else {
        console.error(err);
        if (res.headersSent) res.end();
        else sendJson(res, 500, { error: 'server_error' });
      }
    }
  });
}

module.exports = { createApp };
