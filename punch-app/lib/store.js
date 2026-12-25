'use strict';

const crypto = require('node:crypto');

const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Collections of JSON records, the way the HR screens expect to read and save them. */
function createStore(db) {
  const boot = crypto.randomBytes(4).toString('hex');
  const changes = new Map();
  const sql = {
    list: db.prepare('SELECT id, data FROM docs WHERE col = ? ORDER BY id'),
    get: db.prepare('SELECT data FROM docs WHERE col = ? AND id = ?'),
    put: db.prepare('INSERT INTO docs (col, id, data) VALUES (?, ?, ?) ON CONFLICT (col, id) DO UPDATE SET data = excluded.data'),
    del: db.prepare('DELETE FROM docs WHERE col = ? AND id = ?'),
  };
  const touch = (col) => changes.set(col, (changes.get(col) || 0) + 1);

  return {
    touch,
    revision: (col) => `${boot}-${changes.get(col) || 0}`,
    newId: () => crypto.randomBytes(10).toString('hex'),
    list: (col) => sql.list.all(col).map((r) => ({ id: r.id, data: JSON.parse(r.data) })),
    get(col, id) {
      const row = sql.get.get(col, id);
      return row ? JSON.parse(row.data) : null;
    },
    set(col, id, data) {
      sql.put.run(col, id, JSON.stringify(data));
      touch(col);
    },
    remove(col, id) {
      sql.del.run(col, id);
      touch(col);
    },
  };
}

/** Merges one level deep: a map field merges key by key, and null removes a key from it. */
function merge(current, patch) {
  const next = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    if (!isMap(value) || !isMap(current[key])) {
      next[key] = isMap(value) ? Object.fromEntries(Object.entries(value).filter(([, v]) => v !== null)) : value;
      continue;
    }
    next[key] = Object.fromEntries(Object.entries({ ...current[key], ...value }).filter(([, v]) => v !== null));
  }
  return next;
}

module.exports = { createStore, merge, isMap };
