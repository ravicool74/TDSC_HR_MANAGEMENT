'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('./lib/app');
const { ensureAdmin } = require('./lib/auth');
const { openDatabase } = require('./lib/db');
const face = require('./lib/face');
const { localStorage, openMongo, withPassword } = require('./lib/mongo');

async function openStorage() {
  const { MONGODB_URI, MONGODB_PASSWORD, DATA_DIR, RENDER } = process.env;
  if (MONGODB_URI) {
    const link = MONGODB_URI.trim();
    const uri = MONGODB_PASSWORD ? withPassword(link, MONGODB_PASSWORD.trim()) : link;
    // Only a working copy, filled from MongoDB at every start.
    const db = openDatabase(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tdsc-hr-')), 'copy.db'));
    return { db, storage: await openMongo(db, uri) };
  }
  // Render wipes its own disk at every restart, so records must never be kept there by accident.
  if (RENDER && !DATA_DIR) throw new Error('Set MONGODB_URI, or DATA_DIR on a persistent disk. Without one of them, records would be lost at the next restart.');
  return { db: openDatabase(path.join(DATA_DIR || path.join(__dirname, 'data'), 'hr.db')), storage: localStorage };
}

async function main() {
  const { db, storage } = await openStorage();
  await ensureAdmin(db, { mobile: process.env.ADMIN_MOBILE, pin: process.env.ADMIN_PIN });
  await storage.save();
  await face.load();
  const port = Number(process.env.PORT) || 8080;
  createApp({ db, storage }).listen(port, () => console.log(`TDSC HR app is running on port ${port}, with its records in ${storage === localStorage ? 'a local file' : 'MongoDB'}`));
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
