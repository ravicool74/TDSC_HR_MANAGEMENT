'use strict';

const crypto = require('node:crypto');
const { promisify } = require('node:util');
const scrypt = promisify(crypto.scrypt);

const SESSION_MS = 30 * 24 * 3600 * 1000;
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;
const ADMIN_ID = '@admin';

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

async function hashPin(pin) {
  const salt = crypto.randomBytes(16);
  return `${salt.toString('hex')}:${(await scrypt(pin, salt, 32)).toString('hex')}`;
}

async function checkPin(pin, stored) {
  const [salt, hash] = stored.split(':');
  return crypto.timingSafeEqual(await scrypt(pin, Buffer.from(salt, 'hex'), 32), Buffer.from(hash, 'hex'));
}

const digits = (phone) => String(phone ?? '').replace(/\D/g, '').slice(-10);

function createAuth(db, store) {
  const fails = new Map();
  let dummyHash;

  const staffUser = (id) => {
    const data = store.get('staff', id);
    return data && data.active !== false ? { id, role: data.access || 'staff', name: data.name, data } : undefined;
  };
  const staffByMobile = (mobile) => store.list('staff').find((s) => s.data.active !== false && digits(s.data.phone) === mobile);
  const savedPin = (staffId) => db.prepare('SELECT hash FROM pins WHERE staff_id = ?').get(staffId)?.hash;

  /** Checks a PIN, allowing only a few wrong tries for each key. */
  async function tryPin(key, pin, hash, now) {
    const f = fails.get(key);
    if (f && now - f.at > LOCK_MS) fails.delete(key);
    const entry = fails.get(key) || { count: 0, at: now };
    if (entry.count >= MAX_FAILS) return 'locked';
    // Counted before the slow check so parallel guesses cannot slip past the limit.
    if (fails.size > 10000) fails.clear();
    fails.set(key, { count: entry.count + 1, at: now });
    dummyHash ??= await hashPin('000000');
    const good = await checkPin(pin, hash || dummyHash);
    if (!hash || !good) return 'wrong_login';
    fails.delete(key);
    return null;
  }

  return {
    staffUser,
    savedPin,
    async login(mobile, pin, now = Date.now()) {
      const admin = db.prepare('SELECT * FROM admin').get();
      const isAdmin = admin.mobile === mobile;
      const staff = isAdmin ? null : staffByMobile(mobile);
      const error = await tryPin(mobile, pin, isAdmin ? admin.hash : staff && savedPin(staff.id), now);
      if (error) return { error };
      const token = crypto.randomBytes(32).toString('base64url');
      db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
      db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(sha256(token), isAdmin ? ADMIN_ID : staff.id, now + SESSION_MS);
      return { token, maxAge: SESSION_MS / 1000 };
    },
    checkStaffPin: (staffId, pin, now = Date.now()) => tryPin(`kiosk:${staffId}`, pin, savedPin(staffId), now),
    userFor(token) {
      if (!token) return undefined;
      const row = db.prepare('SELECT user_id FROM sessions WHERE token_hash = ? AND expires_at > ?').get(sha256(token), Date.now());
      if (!row) return undefined;
      return row.user_id === ADMIN_ID ? { id: ADMIN_ID, role: 'admin', name: 'Admin' } : staffUser(row.user_id);
    },
    /** Whether someone else already signs in with this mobile number. */
    mobileTaken(mobile, staffId) {
      if (db.prepare('SELECT mobile FROM admin').get().mobile === mobile) return true;
      return store.list('staff').some((s) => s.id !== staffId && s.data.active !== false && digits(s.data.phone) === mobile);
    },
    logout: (token) => db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token || '')),
    endSessions: (staffId) => db.prepare('DELETE FROM sessions WHERE user_id = ?').run(staffId),
  };
}

/** The main admin's mobile and PIN come from the server's settings, not from the app. */
async function ensureAdmin(db, { mobile, pin }) {
  const admin = db.prepare('SELECT * FROM admin').get();
  if (!mobile || !pin) {
    if (admin) return;
    throw new Error('Set ADMIN_MOBILE (10 digits) and ADMIN_PIN (6 digits) before the first start.');
  }
  if (!/^\d{10}$/.test(mobile)) throw new Error('ADMIN_MOBILE must be 10 digits.');
  if (!/^\d{6}$/.test(pin)) throw new Error('ADMIN_PIN must be 6 digits.');
  if (admin && admin.mobile === mobile && (await checkPin(pin, admin.hash))) return;
  db.prepare('INSERT INTO admin VALUES (1, ?, ?) ON CONFLICT (id) DO UPDATE SET mobile = excluded.mobile, hash = excluded.hash').run(mobile, await hashPin(pin));
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(ADMIN_ID);
}

module.exports = { createAuth, ensureAdmin, hashPin, digits };
