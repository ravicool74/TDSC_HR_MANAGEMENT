'use strict';

const { PUNCH_PHOTO, transaction } = require('./db');
const { COLLECTIONS, problem } = require('./policy');
const { isMap } = require('./store');

const VERSION = 1;
const IN_BACKUP = `id NOT GLOB '${PUNCH_PHOTO}*'`;
// Kept below what a restore accepts, because files grow by a third inside JSON.
const MAX_FILES_BYTES = 35 * 1024 * 1024;
const PUNCH_FIELDS = ['staff_id', 'name', 'kind', 'ok', 'reason', 'at', 'place', 'address', 'lat', 'lng', 'accuracy', 'distance', 'match_percent'];

/** Everything except the main admin's login and who is signed in. */
function createBackup(db, now, { files = true } = {}) {
  const { total } = db.prepare('SELECT COALESCE(SUM(LENGTH(data)), 0) AS total FROM blobs WHERE ' + IN_BACKUP).get();
  const withFiles = files && total <= MAX_FILES_BYTES;
  return {
    app: 'tdsc-hr',
    version: VERSION,
    savedAt: new Date(now).toISOString(),
    filesIncluded: withFiles,
    docs: db.prepare('SELECT col, id, data FROM docs').all().map((d) => ({ col: d.col, id: d.id, data: JSON.parse(d.data) })),
    pins: db.prepare('SELECT * FROM pins').all(),
    faces: db.prepare('SELECT * FROM faces').all(),
    punches: db.prepare(`SELECT ${PUNCH_FIELDS.join(', ')} FROM punches ORDER BY id`).all(),
    files: withFiles ? db.prepare('SELECT * FROM blobs WHERE ' + IN_BACKUP).all().map((b) => ({ ...b, data: Buffer.from(b.data).toString('base64') })) : [],
  };
}

/** Replaces all records with the backup's, or changes nothing if any part of it is wrong. */
function restoreBackup(db, backup) {
  if (backup.app !== 'tdsc-hr' || backup.version !== VERSION) throw new Error('not a backup of this app');
  for (const part of ['docs', 'pins', 'faces', 'punches', 'files']) {
    if (!Array.isArray(backup[part])) throw new Error(`${part} is missing`);
  }
  transaction(db, () => {
    for (const table of ['docs', 'pins', 'faces', 'face_links', 'punches']) db.exec(`DELETE FROM ${table}`);
    db.exec('DELETE FROM blobs WHERE ' + IN_BACKUP);
    db.exec("DELETE FROM sessions WHERE user_id <> '@admin'");
    const doc = db.prepare('INSERT INTO docs VALUES (?, ?, ?)');
    for (const { col, id, data } of backup.docs) {
      if (!COLLECTIONS.includes(col) || !isMap(data) || problem(col, String(id), data)) throw new Error(`bad record ${col}/${id}`);
      doc.run(col, id, JSON.stringify(data));
    }
    const pin = db.prepare('INSERT INTO pins VALUES (?, ?)');
    for (const p of backup.pins) {
      if (!/^[0-9a-f]{32}:[0-9a-f]{64}$/.test(p.hash)) throw new Error('bad PIN record');
      pin.run(p.staff_id, p.hash);
    }
    const face = db.prepare('INSERT INTO faces VALUES (?, ?, ?)');
    for (const f of backup.faces) {
      const saved = JSON.parse(f.data);
      if (!Array.isArray(saved) || !saved.length || !saved.every((d) => Array.isArray(d) && d.every(Number.isFinite))) throw new Error('bad face record');
      face.run(f.staff_id, f.data, f.consent_at);
    }
    const punch = db.prepare(`INSERT INTO punches (${PUNCH_FIELDS.join(', ')}) VALUES (${PUNCH_FIELDS.map(() => '?').join(', ')})`);
    for (const p of backup.punches) punch.run(...PUNCH_FIELDS.map((f) => p[f] ?? null));
    const file = db.prepare('INSERT INTO blobs VALUES (?, ?, ?)');
    for (const f of backup.files) {
      if (String(f.id).startsWith(PUNCH_PHOTO)) throw new Error('bad file record');
      if (!['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(f.type)) throw new Error('bad file record');
      file.run(f.id, f.type, Buffer.from(f.data, 'base64'));
    }
  });
}

module.exports = { createBackup, restoreBackup, MAX_FILES_BYTES };
