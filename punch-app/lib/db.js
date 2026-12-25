'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DEFAULT_SETTINGS = { matchPercent: 80, maxAccuracy: 100, headTurn: true };

function openDatabase(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS offices (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      address TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      radius REAL NOT NULL
    );
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,
      role TEXT NOT NULL CHECK (role IN ('admin', 'staff')),
      name TEXT NOT NULL,
      mobile TEXT NOT NULL UNIQUE,
      pin_hash TEXT NOT NULL,
      office_id INTEGER REFERENCES offices(id),
      active INTEGER NOT NULL DEFAULT 1,
      face TEXT,
      face_consent_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS punches (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      kind TEXT NOT NULL CHECK (kind IN ('in', 'out')),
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
    CREATE INDEX IF NOT EXISTS punches_by_user ON punches (user_id, at);
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `);
  return db;
}

function getSettings(db) {
  const saved = db.prepare('SELECT key, value FROM settings').all();
  return { ...DEFAULT_SETTINGS, ...Object.fromEntries(saved.map((r) => [r.key, JSON.parse(r.value)])) };
}

function saveSettings(db, values) {
  const put = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value');
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    if (key in values) put.run(key, JSON.stringify(values[key]));
  }
}

module.exports = { openDatabase, getSettings, saveSettings };
