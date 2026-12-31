'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

// Photos taken at each punch. They outgrow a backup file quickly, so backups leave them where they are.
const PUNCH_PHOTO = 'pp_';

function openDatabase(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS docs (
      col TEXT NOT NULL,
      id TEXT NOT NULL,
      data TEXT NOT NULL,
      PRIMARY KEY (col, id)
    );
    CREATE TABLE IF NOT EXISTS pins (staff_id TEXT PRIMARY KEY, hash TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS faces (staff_id TEXT PRIMARY KEY, data TEXT NOT NULL, consent_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS face_links (staff_id TEXT PRIMARY KEY, code_hash TEXT NOT NULL, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS admin (id INTEGER PRIMARY KEY CHECK (id = 1), mobile TEXT NOT NULL, hash TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS blobs (id TEXT PRIMARY KEY, type TEXT NOT NULL, data BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS punches (
      id INTEGER PRIMARY KEY,
      staff_id TEXT NOT NULL,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      ok INTEGER NOT NULL,
      reason TEXT,
      at INTEGER NOT NULL,
      place TEXT,
      address TEXT,
      lat REAL,
      lng REAL,
      accuracy REAL,
      distance REAL,
      match_percent REAL
    );
    CREATE INDEX IF NOT EXISTS punches_by_time ON punches (at);
    CREATE INDEX IF NOT EXISTS punches_by_staff ON punches (staff_id, at);
  `);
  return db;
}

/** Runs `work` so that either all of its writes are kept or none are. */
function transaction(db, work) {
  db.exec('BEGIN');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

module.exports = { PUNCH_PHOTO, openDatabase, transaction };
