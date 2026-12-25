'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { createAuth, hashPin } = require('./auth');
const { getSettings, saveSettings } = require('./db');
const geo = require('./geo');
const defaultFace = require('./face');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const MAX_BODY = 3 * 1024 * 1024;
const COOKIE = 'punch_session';
const CHALLENGE_MS = 90 * 1000;
const REPEAT_MS = 60 * 1000;
// An "in" older than this is a forgotten punch-out, so the next punch is a new "in".
const LONGEST_SHIFT_MS = 16 * 3600 * 1000;
const ATTEMPT_WINDOW_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 15;
const IST_MS = 5.5 * 3600 * 1000;
const DAY_MS = 24 * 3600 * 1000;

class HttpError extends Error {
  constructor(status, code, extra) {
    super(code);
    Object.assign(this, { status, code, extra });
  }
}

const need = (ok, code) => {
  if (!ok) throw new HttpError(400, code);
};
const text = (v, max) => (typeof v === 'string' && v.trim() && v.trim().length <= max ? v.trim() : null);
const within = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

/** Start and end of an Indian calendar day, as UTC milliseconds. */
function istDay(date) {
  const start = Date.parse(`${date}T00:00:00Z`);
  const real = /^\d{4}-\d{2}-\d{2}$/.test(date) && start && new Date(start).toISOString().startsWith(date);
  need(real, 'bad_date');
  return [start - IST_MS, start - IST_MS + DAY_MS];
}
const istDate = (ms) => new Date(ms + IST_MS).toISOString().slice(0, 10);

function createApp({ db, face = defaultFace, lookupAddress = geo.lookupAddress, now = Date.now }) {
  const auth = createAuth(db);
  const challenges = new Map();
  const attempts = new Map();
  const routes = [];
  const route = (method, pattern, role, handler) => routes.push({ method, pattern, role, handler });

  const officeById = (id) => db.prepare('SELECT * FROM offices WHERE id = ?').get(id ?? null);
  const staffById = (id) => {
    const user = db.prepare("SELECT * FROM users WHERE id = ? AND role = 'staff' AND active = 1").get(id);
    if (!user) throw new HttpError(404, 'not_found');
    return user;
  };
  const lastPunch = (userId) =>
    db.prepare('SELECT * FROM punches WHERE user_id = ? AND ok = 1 ORDER BY at DESC, id DESC LIMIT 1').get(userId);
  const nextKind = (userId) => {
    const last = lastPunch(userId);
    return last?.kind === 'in' && now() - last.at < LONGEST_SHIFT_MS ? 'out' : 'in';
  };
  const punchView = (p) => ({
    id: p.id, kind: p.kind, ok: Boolean(p.ok), reason: p.reason, at: p.at, place: p.place, address: p.address,
    lat: p.lat, lng: p.lng, accuracy: p.accuracy, distance: p.distance, matchPercent: p.match_percent,
  });

  function record(user, office, reading, result) {
    const has = geo.isPoint(reading);
    const { lastInsertRowid } = db
      .prepare(
        `INSERT INTO punches (user_id, kind, ok, reason, at, place, address, lat, lng, accuracy, distance, match_percent)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        user.id, nextKind(user.id), result.ok ? 1 : 0, result.reason ?? null, now(),
        // Only a punch inside the radius may carry the office's name.
        result.ok ? office.name : null, result.ok ? office.address : null,
        has ? reading.lat : null, has ? reading.lng : null, has ? reading.accuracy ?? null : null,
        result.distance ?? null, result.percent ?? null,
      );
    return punchView(db.prepare('SELECT * FROM punches WHERE id = ?').get(lastInsertRowid));
  }

  function limitAttempts(userId) {
    const recent = (attempts.get(userId) || []).filter((t) => now() - t < ATTEMPT_WINDOW_MS);
    if (recent.length >= MAX_ATTEMPTS) throw new HttpError(429, 'too_many_attempts');
    attempts.set(userId, [...recent, now()]);
  }

  function readyToPunch(user) {
    const office = officeById(user.office_id);
    if (!office) throw new HttpError(409, 'no_office');
    if (!user.face) throw new HttpError(409, 'no_saved_face');
    const last = lastPunch(user.id);
    if (last && now() - last.at < REPEAT_MS) throw new HttpError(409, 'just_punched');
    return office;
  }

  function requireLocation(user, office, reading, settings) {
    const place = geo.checkLocation(reading, office, settings.maxAccuracy);
    if (!place.ok) {
      record(user, office, reading, place);
      throw new HttpError(403, place.reason, { distance: place.distance, radius: office.radius, accuracy: reading?.accuracy });
    }
    return place;
  }

  // ---- everyone ----
  route('POST', /^\/api\/login$/, null, async ({ body, setCookie }) => {
    const mobile = String(body.mobile ?? '');
    const pin = String(body.pin ?? '');
    need(/^\d{10}$/.test(mobile) && /^\d{6}$/.test(pin), 'wrong_login');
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
  route('GET', /^\/api\/me$/, 'any', ({ user }) => {
    if (user.role === 'admin') return { role: 'admin', name: user.name };
    const [from, to] = istDay(istDate(now()));
    return {
      role: 'staff',
      name: user.name,
      hasFace: Boolean(user.face),
      office: officeById(user.office_id) ?? null,
      next: nextKind(user.id),
      today: db
        .prepare('SELECT * FROM punches WHERE user_id = ? AND ok = 1 AND at >= ? AND at < ? ORDER BY at')
        .all(user.id, from, to)
        .map(punchView),
    };
  });

  // ---- punching: location first, then face ----
  route('POST', /^\/api\/punch\/start$/, 'staff', ({ user, body }) => {
    const office = readyToPunch(user);
    limitAttempts(user.id);
    const settings = getSettings(db);
    const place = requireLocation(user, office, body, settings);
    const challenge = {
      id: crypto.randomUUID(),
      side: settings.headTurn ? (crypto.randomInt(2) ? 'left' : 'right') : null,
      expires: now() + CHALLENGE_MS,
    };
    challenges.set(user.id, challenge);
    return { challengeId: challenge.id, turn: challenge.side, distance: place.distance, place: office.name };
  });
  route('POST', /^\/api\/punch\/finish$/, 'staff', async ({ user, body }) => {
    const challenge = challenges.get(user.id);
    challenges.delete(user.id);
    if (!challenge || challenge.id !== body.challengeId || challenge.expires < now()) {
      throw new HttpError(409, 'challenge_expired');
    }
    const office = readyToPunch(user);
    const settings = getSettings(db);
    const place = requireLocation(user, office, body, settings);
    const turned = challenge.side ? body.turned : null;
    if (challenge.side) need(Array.isArray(turned) && turned.length >= 1 && turned.length <= 3, 'bad_photo');

    const match = await face.verify({
      front: body.front, turned, side: challenge.side, saved: JSON.parse(user.face), minPercent: settings.matchPercent,
    });
    if (!match.ok) {
      record(user, office, body, { ...match, distance: place.distance });
      throw new HttpError(403, match.reason, { matchPercent: match.percent, minPercent: settings.matchPercent });
    }
    // The face check takes a moment, so look again for a punch or an admin change made meanwhile.
    const current = staffById(user.id);
    if (current.face !== user.face || current.office_id !== user.office_id) throw new HttpError(409, 'challenge_expired');
    readyToPunch(current);
    return { punch: record(user, office, body, { ...match, distance: place.distance }) };
  });

  // ---- admin ----
  route('GET', /^\/api\/admin\/setup$/, 'admin', () => ({
    settings: getSettings(db),
    offices: db.prepare('SELECT * FROM offices ORDER BY name').all(),
    staff: db
      .prepare(
        `SELECT id, name, mobile, office_id AS officeId, face IS NOT NULL AS hasFace
         FROM users WHERE role = 'staff' AND active = 1 ORDER BY name`,
      )
      .all()
      .map((s) => ({ ...s, hasFace: Boolean(s.hasFace) })),
  }));
  route('POST', /^\/api\/admin\/settings$/, 'admin', ({ body }) => {
    need(within(body.matchPercent, 60, 99), 'bad_match_percent');
    need(within(body.maxAccuracy, 10, 1000), 'bad_accuracy');
    need(typeof body.headTurn === 'boolean', 'bad_request');
    saveSettings(db, body);
    return {};
  });
  route('POST', /^\/api\/admin\/address$/, 'admin', async ({ body }) => {
    need(geo.isPoint(body), 'bad_location');
    try {
      return { address: await lookupAddress(body) };
    } catch {
      throw new HttpError(502, 'address_lookup_failed');
    }
  });

  const readOffice = (body) => {
    const name = text(body.name, 80);
    const address = text(body.address, 400);
    need(name, 'name_needed');
    need(address, 'address_needed');
    need(geo.isPoint(body), 'bad_location');
    need(within(body.radius, 10, 5000), 'bad_radius');
    return [name, address, body.lat, body.lng, body.radius];
  };
  route('POST', /^\/api\/admin\/offices$/, 'admin', ({ body }) => {
    db.prepare('INSERT INTO offices (name, address, lat, lng, radius) VALUES (?, ?, ?, ?, ?)').run(...readOffice(body));
    return {};
  });
  route('PUT', /^\/api\/admin\/offices\/(\d+)$/, 'admin', ({ body, id }) => {
    const { changes } = db
      .prepare('UPDATE offices SET name = ?, address = ?, lat = ?, lng = ?, radius = ? WHERE id = ?')
      .run(...readOffice(body), id);
    if (!changes) throw new HttpError(404, 'not_found');
    return {};
  });

  const readStaff = (body, id) => {
    const name = text(body.name, 80);
    need(name, 'name_needed');
    need(/^\d{10}$/.test(body.mobile), 'bad_mobile');
    need(officeById(body.officeId), 'office_needed');
    const clash = db.prepare('SELECT id FROM users WHERE mobile = ?').get(body.mobile);
    if (clash && clash.id !== id) throw new HttpError(409, 'mobile_taken');
    return [name, body.mobile, body.officeId];
  };
  const readPin = (pin) => {
    need(/^\d{6}$/.test(pin), 'bad_pin');
    return hashPin(pin);
  };
  route('POST', /^\/api\/admin\/staff$/, 'admin', async ({ body }) => {
    const hash = await readPin(body.pin);
    db.prepare("INSERT INTO users (role, name, mobile, office_id, pin_hash) VALUES ('staff', ?, ?, ?, ?)").run(...readStaff(body), hash);
    return {};
  });
  route('PUT', /^\/api\/admin\/staff\/(\d+)$/, 'admin', async ({ body, id }) => {
    const hash = body.pin ? await readPin(body.pin) : null;
    staffById(id);
    db.prepare('UPDATE users SET name = ?, mobile = ?, office_id = ? WHERE id = ?').run(...readStaff(body, id), id);
    if (hash) {
      db.prepare('UPDATE users SET pin_hash = ? WHERE id = ?').run(hash, id);
      auth.endSessions(id);
    }
    return {};
  });
  // Punch history stays, but the login and the face data go. The number is freed for reuse.
  route('DELETE', /^\/api\/admin\/staff\/(\d+)$/, 'admin', ({ id }) => {
    const user = staffById(id);
    db.prepare("UPDATE users SET active = 0, face = NULL, face_consent_at = NULL, mobile = ? WHERE id = ?").run(`${user.mobile}#${id}`, id);
    auth.endSessions(id);
    return {};
  });
  route('POST', /^\/api\/admin\/staff\/(\d+)\/face$/, 'admin', async ({ body, id }) => {
    staffById(id);
    need(body.consent === true, 'consent_needed');
    need(Array.isArray(body.photos) && body.photos.length === 3, 'bad_photo');
    const faces = await face.readEnrolment(body.photos);
    staffById(id);
    const others = db.prepare('SELECT name, face FROM users WHERE face IS NOT NULL AND id <> ?').all(id);
    const { matchPercent } = getSettings(db);
    const twin = others.find((o) =>
      faces.some((f) => face.matchPercent(face.bestDistance(f, JSON.parse(o.face))) >= matchPercent),
    );
    if (twin) throw new HttpError(409, 'face_already_used', { name: twin.name });
    db.prepare('UPDATE users SET face = ?, face_consent_at = ? WHERE id = ?').run(JSON.stringify(faces), now(), id);
    return {};
  });
  route('DELETE', /^\/api\/admin\/staff\/(\d+)\/face$/, 'admin', ({ id }) => {
    staffById(id);
    db.prepare('UPDATE users SET face = NULL, face_consent_at = NULL WHERE id = ?').run(id);
    return {};
  });
  route('GET', /^\/api\/admin\/punches$/, 'admin', ({ query }) => {
    const date = query.get('date') || istDate(now());
    const rows = db
      .prepare('SELECT p.*, u.name FROM punches p JOIN users u ON u.id = p.user_id WHERE p.at >= ? AND p.at < ? ORDER BY p.at DESC, p.id DESC')
      .all(...istDay(date));
    return { date, punches: rows.map((r) => ({ name: r.name, ...punchView(r) })) };
  });

  // ---- plumbing ----
  async function readBody(req) {
    if (!/^application\/json\b/.test(req.headers['content-type'] || '')) throw new HttpError(415, 'bad_request');
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY) throw new HttpError(413, 'too_big');
      chunks.push(chunk);
    }
    let body;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      throw new HttpError(400, 'bad_request');
    }
    need(body && typeof body === 'object' && !Array.isArray(body), 'bad_request');
    return body;
  }

  async function handleApi(req, res, url) {
    const token = /(?:^|;\s*)punch_session=([\w-]+)/.exec(req.headers.cookie || '')?.[1];
    const matching = routes.map((r) => ({ ...r, m: r.pattern.exec(url.pathname) })).find((r) => r.m && r.method === req.method);
    if (!matching) throw new HttpError(404, 'not_found');
    const user = auth.userFor(token);
    if (matching.role && !user) throw new HttpError(401, 'login_needed');
    if (matching.role && matching.role !== 'any' && user.role !== matching.role) throw new HttpError(403, 'not_allowed');

    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    const body = req.method === 'POST' || req.method === 'PUT' ? await readBody(req) : {};
    const result = await matching.handler({
      user, token, body, query: url.searchParams, id: matching.m[1] ? Number(matching.m[1]) : undefined,
      setCookie: (value, maxAge) =>
        res.setHeader('Set-Cookie', `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`),
    });
    sendJson(res, 200, result);
  }

  function sendJson(res, status, value) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(value));
  }

  function sendFile(req, res, url) {
    const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    const type = TYPES[path.extname(name)];
    if (!['GET', 'HEAD'].includes(req.method) || !type || !/^[\w.-]+$/.test(name)) throw new HttpError(404, 'not_found');
    let data;
    try {
      data = fs.readFileSync(path.join(PUBLIC_DIR, name));
    } catch {
      throw new HttpError(404, 'not_found');
    }
    res.writeHead(200, { 'Content-Type': type.startsWith('image') ? type : `${type}; charset=utf-8`, 'Cache-Control': 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : data);
  }

  return http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(self), geolocation=(self)');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/healthz') sendJson(res, 200, { ok: true });
      else if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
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
