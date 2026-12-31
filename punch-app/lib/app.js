'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const attendance = require('./attendance');
const { createAuth, digits, hashPin } = require('./auth');
const { createBackup, restoreBackup, MAX_FILES_BYTES } = require('./backup');
const { PUNCH_PHOTO } = require('./db');
const defaultFace = require('./face');
const geo = require('./geo');
const { localStorage, StorageError } = require('./mongo');
const policy = require('./policy');
const { profileRoutes } = require('./profile');
const { createStore, isMap, merge } = require('./store');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const TYPES = {
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
  '.apk': 'application/vnd.android.package-archive',
};
const MB = 1024 * 1024;
const MAX_JSON = 3 * MB;
const MAX_FILE = 5 * MB;
const MAX_RESTORE = 60 * MB;
const COOKIE = 'hr_session';
const DEVICE_COOKIE = 'hr_device';
const DEVICE_SECONDS = 5 * 365 * 24 * 3600;
const MAX_JOIN_REQUESTS = 100;
const FACE_LINK_MS = 24 * 3600 * 1000;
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

function createApp({ db, storage = localStorage, face = defaultFace, lookupAddress = geo.lookupAddress, readMapLink = geo.readMapLink, now = Date.now }) {
  const store = createStore(db);
  const auth = createAuth(db, store);
  const challenges = new Map();
  const attempts = new Map();
  const routes = [];
  const route = (method, pattern, roles, handler) => routes.push({ method, pattern, roles, handler });
  const EVERYONE = ['admin', 'manager', 'branch', 'assistant', 'marker', 'accountant', 'staff'];
  const autoMarked = new Set();
  storage.onReload(() => {
    autoMarked.clear();
    policy.COLLECTIONS.forEach(store.touch);
  });
  const branchOf = (staffId) => store.get('staff', staffId)?.branch || '';
  const OFFICE = ['admin', 'manager', 'branch'];
  // Everyone who may stand at the check-in screen and mark attendance.
  const DESK = [...OFFICE, 'assistant', 'marker'];
  // Everyone who may register a face, or send the link for it.
  const FACE_DESK = [...OFFICE, 'assistant'];
  const ADMIN = ['admin'];

  const punchRules = () => ({ ...policy.DEFAULT_PUNCH_RULES, ...store.get('settings', 'punch') });
  const otherFaces = (staffId) => db.prepare('SELECT * FROM faces WHERE staff_id <> ?').all(staffId)
    .map((o) => ({ id: o.staff_id, faces: JSON.parse(o.data) }));
  /** Other people whose saved face passes the match limit for these faces, nearest first. */
  const likeness = (a, b) => Math.max(...a.map((f) => face.matchPercent(face.bestDistance(f, b))));
  const lookalikes = (staffId, faces) => otherFaces(staffId)
    .map((o) => ({ ...o, percent: likeness(faces, o.faces) }))
    .filter((o) => o.percent >= punchRules().matchPercent)
    .sort((a, b) => b.percent - a.percent);
  /** Face photos carry the person in their name, so that is who may see them, whatever a record says. */
  const PHOTO_ID = /^(?:fp|pp_\d{8})_([\w-]+)_[0-9a-f]{20}$/;
  const savePhoto = (kind, staffId, dataUrl) => {
    const id = `${kind}_${staffId}_${store.newId()}`;
    db.prepare('INSERT INTO blobs VALUES (?, ?, ?)').run(id, 'image/jpeg', face.thumbnail(dataUrl));
    return id;
  };
  const facePhoto = (staffId) => store.get('facePhotos', staffId)?.photo;
  /** The photo has to be here before it can be deleted. */
  const loadFacePhoto = async (staffId) => facePhoto(staffId) && storage.loadFiles(facePhoto(staffId));
  const removeFace = (staffId) => {
    db.prepare('DELETE FROM faces WHERE staff_id = ?').run(staffId);
    db.prepare('DELETE FROM blobs WHERE id = ?').run(facePhoto(staffId) ?? '');
    store.remove('facePhotos', staffId);
  };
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
  route('POST', /^\/api\/kiosk\/pin$/, DESK, async ({ user, body }) => {
    punchingStaff(user, body);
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
    for (const table of ['pins', 'face_links']) db.prepare(`DELETE FROM ${table} WHERE staff_id = ?`).run(id);
    removeFace(id);
    store.remove('devices', id);
    auth.endSessions(id);
  };

  /** PINs live apart from the staff record, hashed, and are never sent back to a browser. */
  async function saveStaff(id, { pin, hasPin, hasFace, facePhoto: _, ...data }) {
    check('staff', id, data);
    if (data.active !== false) delete data.deletedOn;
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
      const date = day.toISOString().slice(0, 10);
      if (!attendance.isWeekOff(user.data, date) && !holidays.has(date)) days++;
    }
    const reason = String(body.reason ?? '').trim().slice(0, 200);
    return { employeeId: user.id, type, from, to, half, reason, days: half ? 0.5 : days, status: 'pending', appliedOn: attendance.istDate(now()), via: 'app' };
  }

  const text = (v, max) => String(v ?? '').trim().slice(0, max);
  const point = (p) => (geo.isPoint(p) ? { lat: p.lat, lng: p.lng } : null);

  function expenseFrom(user, body) {
    return {
      staffId: user.id, date: body.date, kind: text(body.kind, 60), amount: Number(body.amount), note: text(body.note, 200),
      status: 'pending', createdAt: new Date(now()).toISOString(),
    };
  }
  function visitFrom(user, body) {
    need(point(body.start), 'location_missing');
    if (store.list('visits').some((v) => v.data.staffId === user.id && !v.data.endAt)) throw new HttpError(409, 'visit_open');
    return {
      staffId: user.id, kind: body.kind, title: text(body.title, 120), phone: text(body.phone, 20), purpose: text(body.purpose, 200),
      date: attendance.istDate(now()), startAt: now(), start: point(body.start), endAt: null,
    };
  }
  /** What staff may add for themselves. The server fills in whose it is and that it is new. */
  const STAFF_ADDS = { leaveRequests: leaveRequestFrom, expenses: expenseFrom, visits: visitFrom };

  route('POST', /^\/api\/visits\/(\w+)\/end$/, ['staff'], ({ user, params: [id], body }) => {
    const visit = store.get('visits', id);
    if (!visit || visit.staffId !== user.id) throw new HttpError(404, 'not_found');
    if (visit.endAt) throw new HttpError(409, 'visit_ended');
    need(point(body.end), 'location_missing');
    const km = body.km == null || body.km === '' ? null : Number(body.km);
    need(km === null || (km >= 0 && km <= 5000), 'invalid_record');
    const straightKm = Math.round(geo.distanceMetres(visit.start, body.end) / 10) / 100;
    store.set('visits', id, { ...visit, endAt: now(), end: point(body.end), km, straightKm, notes: text(body.notes, 500) });
    return {};
  });

  /** Branch managers and assistants may only touch records of people in their own branch. */
  function checkBranch(user, col, ...versions) {
    if (!policy.ownBranchOnly(user)) return;
    const own = (staffId) => branchOf(staffId) === (user.data.branch || '') && store.get('staff', staffId);
    for (const data of versions.filter(Boolean)) {
      const people = col === 'attendance' ? Object.keys(data.marks || {}) : [data[policy.OWNER[col]]];
      if (!people.every(own)) throw new HttpError(403, 'not_allowed');
    }
  }
  /** Documents that the admin approved are only the admin's to change. */
  function checkLocked(user, col, ...versions) {
    if (col === 'staffDocs' && user.role !== 'admin' && versions.some((d) => d?.locked)) throw new HttpError(403, 'approved_locked');
  }
  /** Some people's leave needs the admin's yes. A manager's yes is then only the first step. */
  function checkApproval(user, col, current, next) {
    if (col !== 'leaveRequests' || user.role === 'admin' || next.status !== 'approved' || current?.status === 'approved') return;
    if ((store.get('staff', next.employeeId)?.approval || 'any') !== 'any') throw new HttpError(403, 'admin_approval');
  }

  // ---- joining from the company's link ----
  const joinOpen = (code) => {
    const join = store.get('settings', 'join');
    if (!join?.on || !join.code || code !== join.code) throw new HttpError(404, 'bad_join_code');
  };
  route('GET', /^\/api\/join$/, null, ({ query }) => {
    joinOpen(query.get('code'));
    return { company: policy.companyName(store.get('settings', 'rules')?.coName) };
  });
  route('POST', /^\/api\/join$/, null, ({ body }) => {
    joinOpen(body.code);
    const phone = digits(body.phone);
    const name = text(body.name, 80);
    need(name && phone.length === 10, 'invalid_record');
    const waiting = store.list('joinRequests');
    if (waiting.length >= MAX_JOIN_REQUESTS) throw new HttpError(429, 'too_many_attempts');
    const id = waiting.find((r) => r.data.phone === phone)?.id || store.newId();
    store.set('joinRequests', id, { name, phone, role: text(body.role, 60), email: text(body.email, 80), at: new Date(now()).toISOString() });
    return {};
  });

  route('GET', /^\/api\/changes$/, EVERYONE, () => Object.fromEntries(policy.COLLECTIONS.map((c) => [c, store.revision(c)])));
  route('GET', /^\/api\/db\/(\w+)$/, EVERYONE, ({ user, params, query }) => {
    const col = collection(params[0]);
    const month = query.get('month');
    if (col === 'attendance') attendance.markAutoPresent(store, now(), autoMarked);
    const since = attendance.istDate(now() - 24 * 3600 * 1000);
    const docs = policy.visible(user, col, store.list(col), { branchOf, since }).filter((d) => !month || d.data.month === month);
    if (col === 'staff') {
      const ids = (table) => new Set(db.prepare(`SELECT staff_id FROM ${table}`).all().map((r) => r.staff_id));
      const [pins, faces] = [ids('pins'), ids('faces')];
      for (const d of docs) d.data = { ...d.data, hasPin: pins.has(d.id), hasFace: faces.has(d.id), facePhoto: facePhoto(d.id) };
    }
    return { rev: store.revision(col), docs };
  });
  route('POST', /^\/api\/db\/(\w+)$/, EVERYONE, async ({ user, params, body }) => {
    const col = collection(params[0]);
    const id = store.newId();
    if (user.role === 'staff') {
      if (!Object.hasOwn(STAFF_ADDS, col)) throw new HttpError(403, 'not_allowed');
      const data = STAFF_ADDS[col](user, body);
      check(col, id, data);
      store.set(col, id, data);
    } else {
      if (!policy.canWrite(user, col)) throw new HttpError(403, 'not_allowed');
      if (col === 'staff') await saveStaff(id, body);
      else {
        check(col, id, body);
        checkBranch(user, col, body);
        checkLocked(user, col, body);
        checkApproval(user, col, null, body);
        store.set(col, id, body);
      }
    }
    return { id };
  });
  route('PUT', /^\/api\/db\/(\w+)\/([\w-]+)$/, DESK, async ({ user, params: [name, id], body }) => {
    const col = collection(name);
    if (!policy.canWrite(user, col)) throw new HttpError(403, 'not_allowed');
    if (col === 'staff') await saveStaff(id, body);
    else {
      const current = store.get(col, id);
      checkBranch(user, col, body, col === 'attendance' ? null : current);
      checkLocked(user, col, body, current);
      let data = body;
      if (col === 'attendance' && isMap(body.marks)) {
        // A branch's screen only knows its own people, so everyone else's marks stay.
        const others = policy.ownBranchOnly(user) ? current?.marks : {};
        data = merge({}, { ...body, marks: { ...others, ...keepPunch(current?.marks, body.marks) } });
      }
      check(col, id, data);
      checkApproval(user, col, current, data);
      store.set(col, id, data);
    }
    return {};
  });
  route('PATCH', /^\/api\/db\/(\w+)\/([\w-]+)$/, DESK, ({ user, params: [name, id], body }) => {
    const col = collection(name);
    if (!policy.canWrite(user, col) || col === 'staff') throw new HttpError(403, 'not_allowed');
    const current = store.get(col, id);
    // The screens create the record themselves when they are told it is not there yet.
    if (!current) throw new HttpError(404, 'invalid_argument');
    const patch = col === 'attendance' && isMap(body.marks) ? { ...body, marks: keepPunch(current.marks, body.marks) } : body;
    const next = merge(current, patch);
    checkBranch(user, col, col === 'attendance' ? patch : next, col === 'attendance' ? null : current);
    checkLocked(user, col, next, current);
    check(col, id, next);
    checkApproval(user, col, current, next);
    store.set(col, id, next);
    return {};
  });
  route('DELETE', /^\/api\/db\/(\w+)\/([\w-]+)$/, OFFICE, async ({ user, params: [name, id], query }) => {
    const col = collection(name);
    if (col === 'staff') await loadFacePhoto(id);
    // Removing a whole day would take other branches' marks with it.
    if (!policy.canWrite(user, col) || (user.role !== 'admin' && col === 'attendance')) throw new HttpError(403, 'not_allowed');
    checkBranch(user, col, store.get(col, id));
    checkLocked(user, col, store.get(col, id));
    const person = col === 'staff' && store.get(col, id);
    // Past attendance, salary and reports still need the person's details, so the record stays, marked as deleted.
    if (person && !person.officeUser && query.get('forever') !== '1') {
      store.set(col, id, { ...person, active: false, deletedOn: attendance.istDate(now()) });
    } else store.remove(col, id);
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
  /** Photos are for whoever may see that person; documents are for the office. */
  function mayRead(user, blobId) {
    if (user.role === 'admin') return true;
    const [, person] = PHOTO_ID.exec(blobId) || [];
    if (person) return person === user.id || (DESK.includes(user.role) && (!policy.ownBranchOnly(user) || branchOf(person) === (user.data.branch || '')));
    if (policy.visible(user, 'profiles', store.list('profiles'), { branchOf }).some((p) => p.data.docs.some((d) => d.id === blobId))) return true;
    const inBranch = (staffId) => !policy.ownBranchOnly(user) || branchOf(staffId) === (user.data.branch || '');
    const photo = store.list('staff').find((s) => s.data.photo === blobId);
    if (photo) return user.role === 'staff' ? photo.id === user.id : inBranch(photo.id);
    const doc = OFFICE.includes(user.role) && store.list('staffDocs').find((d) => d.data.assetId === blobId);
    return Boolean(doc) && inBranch(doc.data.staffId);
  }
  route('DELETE', /^\/api\/files\/(\w+)$/, OFFICE, async ({ user, params: [id] }) => {
    if (PHOTO_ID.test(id)) throw new HttpError(403, 'not_allowed');
    await storage.loadFiles(id);
    const document = store.list('staffDocs').find((d) => d.data.assetId === id);
    const photo = store.list('staff').some((s) => s.data.photo === id);
    const profile = store.list('profiles').some((p) => p.data.docs.some((d) => d.id === id));
    if (user.role !== 'admin' && (photo || profile || document?.data.locked || (document && !mayRead(user, id)))) throw new HttpError(403, 'not_allowed');
    db.prepare('DELETE FROM blobs WHERE id = ?').run(id);
    return {};
  });

  profileRoutes({ route, store, db, storage, fileType, branchOf, now, HttpError, EVERYONE });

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
        result.ok ? result.place ?? office.name : null, result.ok ? result.address ?? office.address : null,
        has ? reading.lat : null, has ? reading.lng : null, has ? reading.accuracy ?? null : null,
        result.distance ?? null, result.percent ?? null,
      );
    return rowView(db.prepare('SELECT * FROM punches WHERE id = ?').get(lastInsertRowid));
  }

  /** Staff punch for themselves. A shared check-in device, signed in by the office, punches for whoever is standing there. */
  function punchingStaff(user, body) {
    const staff = auth.staffUser(user.role === 'staff' ? user.id : String(body.staffId ?? ''));
    if (!staff || (policy.ownBranchOnly(user) && (staff.data.branch || '') !== (user.data.branch || ''))) throw new HttpError(404, 'not_found');
    return staff;
  }

  /** Which checks this punch has to pass. */
  function modesFor(user, staff) {
    const modes = { ...policy.DEFAULT_MODES, ...staff.data.modes };
    if (user.role === 'staff') {
      if (!modes.app) throw new HttpError(403, 'app_punch_off');
      return modes;
    }
    // The office's own check-in device stands at the office, so it needs no code, but always one real check.
    return { ...modes, qr: false, gps: modes.gps || !modes.face };
  }

  /** Staff punch from one phone. The first is accepted; another waits for the admin. */
  function requireDevice(user, { device, agent }) {
    if (user.role !== 'staff' || !punchRules().deviceCheck) return;
    const key = crypto.createHash('sha256').update(device).digest('hex');
    const saved = store.get('devices', user.id);
    const at = new Date(now()).toISOString();
    const seen = { device: key, label: text(agent, 160), at };
    if (!saved?.device) store.set('devices', user.id, { staffId: user.id, ...seen, pending: null });
    else if (saved.device !== key) {
      if (saved.pending?.device !== key) store.set('devices', user.id, { ...saved, pending: seen });
      throw new HttpError(403, 'device_not_approved');
    }
  }

  function officeFor(staff) {
    const offices = store.list('offices').map((o) => o.data);
    const branch = staff.data.branch || '';
    const own = offices.find((o) => o.branch === branch);
    return own || (!branch && offices.length === 1 ? offices[0] : null);
  }

  function readyToPunch(staff, modes) {
    const office = officeFor(staff);
    if (!office && (modes.qr || (modes.gps && !modes.anywhere))) throw new HttpError(409, 'no_office');
    if (modes.qr && !office.qr) throw new HttpError(409, 'no_office_qr');
    if (modes.face && !savedFace(staff.id)) throw new HttpError(409, 'no_saved_face');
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

  function requireLocation(staff, office, kind, reading, modes) {
    if (!modes.gps) return { ok: true, distance: null, ...(!office && { place: 'Location not checked', address: '' }) };
    const { maxAccuracy } = punchRules();
    let place = geo.checkLocation(reading, office || { ...reading, radius: 0 }, maxAccuracy);
    if (modes.anywhere && (place.ok || place.reason === 'too_far') && !(office && place.ok)) {
      place = { ok: true, distance: office ? place.distance : null, place: 'Away from office', address: '' };
    }
    if (!place.ok) {
      record(staff, office, kind, reading, place);
      throw new HttpError(403, place.reason, { distance: place.distance, radius: office?.radius, accuracy: reading.accuracy });
    }
    return place;
  }

  const PUNCHERS = [...DESK, 'staff'];
  route('POST', /^\/api\/punch\/start$/, PUNCHERS, (request) => {
    const { user, body } = request;
    const staff = punchingStaff(user, body);
    const modes = modesFor(user, staff);
    const { office, next } = readyToPunch(staff, modes);
    limitAttempts(staff.id);
    requireDevice(user, request);
    const place = requireLocation(staff, office, next.kind, body, modes);
    const side = modes.face && punchRules().headTurn ? (crypto.randomInt(2) ? 'left' : 'right') : null;
    const challenge = { id: crypto.randomUUID(), side, modes: JSON.stringify(modes), expires: now() + CHALLENGE_MS };
    challenges.set(staff.id, challenge);
    return { challengeId: challenge.id, turn: side, face: modes.face, qr: modes.qr, kind: next.kind, distance: place.distance, place: place.place ?? office.name };
  });
  route('POST', /^\/api\/punch\/finish$/, PUNCHERS, async (request) => {
    const { user, body } = request;
    const staff = punchingStaff(user, body);
    const modes = modesFor(user, staff);
    const challenge = challenges.get(staff.id);
    challenges.delete(staff.id);
    if (!challenge || challenge.id !== body.challengeId || challenge.expires < now() || challenge.modes !== JSON.stringify(modes)) throw new HttpError(409, 'challenge_expired');
    const { office, next } = readyToPunch(staff, modes);
    requireDevice(user, request);
    const place = requireLocation(staff, office, next.kind, body, modes);
    if (modes.qr && body.qr !== office.qr) {
      record(staff, office, next.kind, body, { ok: false, reason: 'wrong_qr', distance: place.distance });
      throw new HttpError(403, 'wrong_qr');
    }
    const turned = challenge.side ? body.turned : null;
    if (challenge.side) need(Array.isArray(turned) && turned.length >= 1 && turned.length <= 3, 'bad_photo');

    const saved = savedFace(staff.id);
    const { matchPercent } = punchRules();
    const match = modes.face
      ? await face.verify({ front: body.front, turned, side: challenge.side, saved: JSON.parse(saved), others: otherFaces(staff.id).map((o) => o.faces), minPercent: matchPercent })
      : { ok: true };
    if (!match.ok) {
      record(staff, office, next.kind, body, { ...match, distance: place.distance });
      throw new HttpError(403, match.reason, { matchPercent: match.percent, minPercent: matchPercent });
    }
    // The face check takes a moment, so look again for a punch or an admin change made meanwhile.
    const current = punchingStaff(user, body);
    if (savedFace(staff.id) !== saved || JSON.stringify(modesFor(user, current)) !== challenge.modes || (current.data.branch || '') !== (staff.data.branch || '')) throw new HttpError(409, 'challenge_expired');
    const latest = readyToPunch(current, modes).next;
    if (latest.kind !== next.kind || latest.date !== next.date) throw new HttpError(409, 'challenge_expired');

    const punch = record(staff, office, next.kind, modes.gps ? body : {}, { ...place, ...match });
    const whole = (n, round) => (n == null ? null : round(n));
    const proof = { place: punch.place, lat: punch.lat, lng: punch.lng, distance: whole(place.distance, Math.round), match: whole(match.percent, Math.floor) };
    if (modes.face) {
      proof.photo = savePhoto(`${PUNCH_PHOTO}${next.date.replaceAll('-', '')}`, staff.id, body.front);
      // A face registered before the app kept photos gets one from a punch that matched it.
      if (!facePhoto(staff.id)) {
        store.set('facePhotos', staff.id, { photo: savePhoto('fp', staff.id, body.front) });
        store.touch('staff');
      }
    }
    return { punch, ...attendance.applyPunch(store, staff.id, next, punch.at, proof) };
  });
  route('GET', /^\/api\/punches$/, DESK, ({ user, query }) => {
    const date = query.get('date') || attendance.istDate(now());
    need(attendance.isDate(date), 'invalid_record');
    const rows = db.prepare('SELECT * FROM punches WHERE at >= ? AND at < ? ORDER BY at DESC, id DESC').all(...attendance.dayRange(date));
    const mine = policy.ownBranchOnly(user) ? rows.filter((p) => branchOf(p.staff_id) === (user.data.branch || '')) : rows;
    return { date, punches: mine.map(rowView) };
  });

  // ---- faces and office address ----
  const activeStaff = (id) => {
    const staff = auth.staffUser(id);
    if (!staff) throw new HttpError(404, 'not_found');
    return staff;
  };
  /** The person whose face this user may register. */
  const faceStaff = (user, id) => {
    const staff = activeStaff(id);
    if (policy.ownBranchOnly(user) && branchOf(id) !== (user.data.branch || '')) throw new HttpError(404, 'not_found');
    return staff;
  };
  /** Reads three photos and saves them as this person's face. `allowed` is asked again after the slow part. */
  async function enrol(id, body, { allowed, maySee, mayConfirm = false }) {
    need(body.consent === true, 'consent_needed');
    need(Array.isArray(body.photos) && body.photos.length === 3, 'bad_photo');
    const faces = await face.readEnrolment(body.photos);
    await loadFacePhoto(id);
    allowed();
    // Two people can look alike to the face library. Only an admin may say that they are different people.
    const twins = lookalikes(id, faces);
    if (twins.length && !(mayConfirm && body.differentPeople === true)) {
      const names = twins.map((o) => (maySee(o.id) && store.get('staff', o.id)?.name) || 'someone else');
      throw new HttpError(409, 'face_already_used', { name: [...new Set(names)].join(', '), mayConfirm, ...(mayConfirm && { percent: twins[0].percent }) });
    }
    db.prepare('INSERT INTO faces VALUES (?, ?, ?) ON CONFLICT (staff_id) DO UPDATE SET data = excluded.data, consent_at = excluded.consent_at').run(id, JSON.stringify(faces), now());
    db.prepare('DELETE FROM blobs WHERE id = ?').run(facePhoto(id) ?? '');
    store.set('facePhotos', id, { photo: savePhoto('fp', id, body.photos[0]) });
    // Any link still out for this person has done its job.
    db.prepare('DELETE FROM face_links WHERE staff_id = ?').run(id);
    store.touch('staff');
    return {};
  }
  route('POST', /^\/api\/faces\/([\w-]+)$/, FACE_DESK, ({ user, body, params: [id] }) => {
    faceStaff(user, id);
    return enrol(id, body, {
      allowed: () => faceStaff(user, id),
      mayConfirm: user.role === 'admin',
      maySee: (other) => !policy.ownBranchOnly(user) || branchOf(other) === (user.data.branch || ''),
    });
  });
  /** For each person with a saved face: who looks most like them, and by how much. */
  route('GET', /^\/api\/faces$/, ADMIN, () => {
    const all = db.prepare('SELECT * FROM faces').all().map((f) => ({ id: f.staff_id, faces: JSON.parse(f.data) }));
    return {
      limit: punchRules().matchPercent,
      faces: all.map((a) => {
        const [near] = all.filter((b) => b !== a).map((b) => ({ id: b.id, percent: likeness(a.faces, b.faces) })).sort((x, y) => y.percent - x.percent);
        return { id: a.id, near: near ?? null };
      }),
    };
  });
  route('DELETE', /^\/api\/faces\/([\w-]+)$/, FACE_DESK, async ({ user, params: [id] }) => {
    faceStaff(user, id);
    await loadFacePhoto(id);
    removeFace(id);
    store.touch('staff');
    return {};
  });

  // ---- registering a face from a one-time link ----
  const hashCode = (code) => crypto.createHash('sha256').update(String(code ?? '')).digest('hex');
  const linkedStaff = (code) => {
    const link = db.prepare('SELECT * FROM face_links WHERE code_hash = ? AND expires_at > ?').get(hashCode(code), now());
    const staff = link && auth.staffUser(link.staff_id);
    if (!staff) throw new HttpError(404, 'bad_face_link');
    return staff;
  };
  route('POST', /^\/api\/face-links\/([\w-]+)$/, FACE_DESK, ({ user, params: [id] }) => {
    faceStaff(user, id);
    const code = crypto.randomBytes(18).toString('base64url');
    const expires = now() + FACE_LINK_MS;
    // A new link replaces the one sent before it.
    db.prepare('INSERT INTO face_links VALUES (?, ?, ?) ON CONFLICT (staff_id) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at').run(id, hashCode(code), expires);
    return { code, expires };
  });
  route('GET', /^\/api\/face-link$/, null, ({ query }) => ({ name: linkedStaff(query.get('code')).name }));
  route('POST', /^\/api\/face-link$/, null, ({ body }) => {
    const { id } = linkedStaff(body.code);
    limitAttempts(`link:${id}`);
    return enrol(id, body, { allowed: () => linkedStaff(body.code), maySee: () => false });
  });
  route('POST', /^\/api\/address$/, ADMIN, async ({ body }) => {
    need(geo.isPoint(body), 'bad_location');
    try {
      return { address: await lookupAddress(body) };
    } catch {
      throw new HttpError(502, 'address_lookup_failed');
    }
  });

  route('POST', /^\/api\/map-link$/, ADMIN, async ({ body }) => {
    const spot = await readMapLink(text(body.link, 2000)).catch(() => null);
    if (!spot) throw new HttpError(422, 'bad_map_link');
    if (!geo.isPoint(spot)) throw new HttpError(422, 'map_link_no_point', { address: spot.address });
    return spot;
  });

  // ---- backup ----
  route('GET', /^\/api\/backup$/, ADMIN, async () => {
    const files = (await storage.filesSize()) <= MAX_FILES_BYTES;
    if (files) await storage.loadFiles();
    return createBackup(db, now(), { files });
  });
  route('POST', /^\/api\/restore$/, ADMIN, async ({ body }) => {
    // Files that were never opened have to be known here to be replaced too.
    await storage.loadFiles();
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

  const cookie = (req, name) => new RegExp(`(?:^|;\\s*)${name}=([\\w-]+)`).exec(req.headers.cookie || '')?.[1];

  async function handleApi(req, res, url) {
    const token = cookie(req, COOKIE);
    const found = routes.map((r) => ({ ...r, m: r.pattern.exec(url.pathname) })).find((r) => r.m && r.method === req.method);
    if (!found) throw new HttpError(404, 'not_found');
    await storage.ready();
    const user = auth.userFor(token);
    if (found.roles && !user) throw new HttpError(401, 'login_needed');
    if (found.roles && !found.roles.includes(user.role)) throw new HttpError(403, 'not_allowed');

    const input = {};
    if (req.method === 'POST' && ['/api/files', '/api/profile/files'].includes(url.pathname)) {
      // A plain form on another site cannot send this type, so it cannot upload as the signed-in person.
      if (req.headers['content-type'] !== 'application/octet-stream') throw new HttpError(415, 'bad_request');
      input.file = await readBytes(req, MAX_FILE);
    } else if (['POST', 'PUT', 'PATCH'].includes(req.method)) {
      input.body = await readJson(req, url.pathname === '/api/restore' ? MAX_RESTORE : MAX_JSON);
    }
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    const setCookie = (value, maxAge, name = COOKIE) =>
      res.appendHeader('Set-Cookie', `${name}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`);
    let device = cookie(req, DEVICE_COOKIE);
    if (!device && url.pathname.startsWith('/api/punch/') && punchRules().deviceCheck) {
      device = crypto.randomBytes(24).toString('base64url');
      setCookie(device, DEVICE_SECONDS, DEVICE_COOKIE);
    }
    let result;
    try {
      result = await found.handler({
        ...input, user, device, agent: req.headers['user-agent'], token, query: url.searchParams, params: found.m.slice(1),
        setCookie,
      });
    } finally {
      // A refused punch leaves a record as well. If saving fails, that is what the screen has to hear.
      await storage.save();
    }
    sendJson(res, 200, result);
  }

  function sendJson(res, status, value) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(value));
  }

  async function sendBlob(req, res, id) {
    await storage.ready();
    const user = auth.userFor(cookie(req, COOKIE));
    if (!user || !mayRead(user, id)) throw new HttpError(404, 'not_found');
    await storage.loadFiles(id);
    const blob = db.prepare('SELECT * FROM blobs WHERE id = ?').get(id);
    if (!blob) throw new HttpError(404, 'not_found');
    res.writeHead(200, { 'Content-Type': blob.type, 'Cache-Control': PHOTO_ID.test(id) ? 'private, max-age=3600' : 'private, no-store', 'Content-Disposition': 'inline' });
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
      const blob = /^\/_blob\/([\w-]+)$/.exec(url.pathname);
      if (url.pathname === '/healthz') sendJson(res, 200, { ok: true });
      else if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
      else if (blob) await sendBlob(req, res, blob[1]);
      else sendFile(req, res, url);
    } catch (err) {
      if (err instanceof HttpError) sendJson(res, err.status, { error: err.code, ...err.extra });
      else if (err instanceof defaultFace.FaceError) sendJson(res, 422, { error: err.code, photo: err.photo });
      else {
        console.error(err);
        if (res.headersSent) res.end();
        else if (err instanceof StorageError) sendJson(res, 503, { error: err.code });
        else sendJson(res, 500, { error: 'server_error' });
      }
    }
  });
}

module.exports = { createApp };
