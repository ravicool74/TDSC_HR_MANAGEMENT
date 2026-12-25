'use strict';

const crypto = require('node:crypto');
const { promisify } = require('node:util');
const scrypt = promisify(crypto.scrypt);

const SESSION_MS = 30 * 24 * 3600 * 1000;
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

async function hashPin(pin) {
  const salt = crypto.randomBytes(16);
  return `${salt.toString('hex')}:${(await scrypt(pin, salt, 32)).toString('hex')}`;
}

async function checkPin(pin, stored) {
  const [salt, hash] = stored.split(':');
  return crypto.timingSafeEqual(await scrypt(pin, Buffer.from(salt, 'hex'), 32), Buffer.from(hash, 'hex'));
}

function createAuth(db) {
  const fails = new Map();
  let dummyHash;

  return {
    async login(mobile, pin, now = Date.now()) {
      const f = fails.get(mobile);
      if (f && now - f.at > LOCK_MS) fails.delete(mobile);
      const entry = fails.get(mobile) || { count: 0, at: now };
      if (entry.count >= MAX_FAILS) return { error: 'locked' };

      // Counted before the slow check so parallel guesses cannot slip past the limit.
      if (fails.size > 10000) fails.clear();
      fails.set(mobile, { count: entry.count + 1, at: now });

      const user = db.prepare('SELECT * FROM users WHERE mobile = ? AND active = 1').get(mobile);
      dummyHash ??= await hashPin('000000');
      const good = await checkPin(pin, user ? user.pin_hash : dummyHash);
      if (!user || !good) return { error: 'wrong_login' };

      fails.delete(mobile);
      const token = crypto.randomBytes(32).toString('base64url');
      db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
      db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(sha256(token), user.id, now + SESSION_MS);
      return { token, maxAge: SESSION_MS / 1000 };
    },
    userFor(token) {
      if (!token) return undefined;
      return db
        .prepare(
          `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
           WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`,
        )
        .get(sha256(token), Date.now());
    },
    logout: (token) => db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token || '')),
    endSessions: (userId) => db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId),
  };
}

/** There is one admin, whose mobile and PIN come from the server's settings. */
async function ensureAdmin(db, { mobile, pin }) {
  const admin = db.prepare("SELECT * FROM users WHERE role = 'admin'").get();
  if (!mobile || !pin) {
    if (admin) return;
    throw new Error('Set ADMIN_MOBILE (10 digits) and ADMIN_PIN (6 digits) before the first start.');
  }
  if (!/^\d{10}$/.test(mobile)) throw new Error('ADMIN_MOBILE must be 10 digits.');
  if (!/^\d{6}$/.test(pin)) throw new Error('ADMIN_PIN must be 6 digits.');
  const clash = db.prepare("SELECT id FROM users WHERE mobile = ? AND role = 'staff'").get(mobile);
  if (clash) throw new Error('ADMIN_MOBILE is already used by a staff member.');
  if (!admin) {
    db.prepare("INSERT INTO users (role, name, mobile, pin_hash) VALUES ('admin', 'Admin', ?, ?)").run(mobile, await hashPin(pin));
  } else if (admin.mobile !== mobile || !(await checkPin(pin, admin.pin_hash))) {
    db.prepare('UPDATE users SET mobile = ?, pin_hash = ? WHERE id = ?').run(mobile, await hashPin(pin), admin.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(admin.id);
  }
}

module.exports = { createAuth, ensureAdmin, hashPin };
