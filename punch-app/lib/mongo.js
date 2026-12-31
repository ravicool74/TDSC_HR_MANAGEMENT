'use strict';

const crypto = require('node:crypto');
const { MongoClient } = require('mongodb');
const { PUNCH_PHOTO, transaction } = require('./db');

const IN_BACKUP = { _id: { $not: new RegExp(`^${PUNCH_PHOTO}`) } };

// MongoDB refuses a second database whose name differs only in capitals, so this has to match the one in Atlas.
const DB_NAME = 'TDSC_HR';
const CONNECT_MS = 10 * 1000;
const SAVE_MS = 20 * 1000;
// A restore can carry many megabytes of documents.
const BIG_SAVE_MS = 55 * 1000;
const BIG_SAVE_ROWS = 500;
const OWNER_CHECK_MS = 10 * 1000;

class StorageError extends Error {
  constructor(message, cause) {
    super(message, { cause });
    this.code = 'storage_unavailable';
  }
}

/** Database errors for the log, without the password that a connection link carries. */
const safeMessage = (err) => String(err?.message ?? err).replace(/\/\/[^/\s]*@/g, '//***@');

/** Puts the password, however it is spelled, into a connection link that only has the user's name. */
const withPassword = (uri, password) =>
  uri.replace(/^(mongodb(?:\+srv)?:\/\/[^:@/]+)@/, (_, start) => `${start}:${encodeURIComponent(password)}@`);

/** The app's tables with their columns, main columns first. */
function readTables(db) {
  const names = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
  return names.map(({ name }) => {
    const info = db.prepare(`PRAGMA table_info(${name})`).all();
    const keys = info.filter((c) => c.pk).sort((a, b) => a.pk - b.pk).map((c) => c.name);
    return { name, keys, columns: info.map((c) => c.name) };
  });
}

/** Notes the key of every row that changes, in the same transaction as the change itself. */
function watchChanges(db, tables) {
  db.exec('CREATE TEMP TABLE changed (seq INTEGER PRIMARY KEY AUTOINCREMENT, tbl TEXT NOT NULL, key TEXT NOT NULL)');
  for (const { name, keys } of tables) {
    const note = (row) => `INSERT INTO changed (tbl, key) VALUES ('${name}', json_array(${keys.map((k) => `${row}.${k}`).join(', ')}));`;
    db.exec(`
      CREATE TEMP TRIGGER ${name}_added AFTER INSERT ON main.${name} BEGIN ${note('NEW')} END;
      CREATE TEMP TRIGGER ${name}_edited AFTER UPDATE ON main.${name} BEGIN ${note('OLD')} ${note('NEW')} END;
      CREATE TEMP TRIGGER ${name}_removed AFTER DELETE ON main.${name} BEGIN ${note('OLD')} END;
    `);
  }
}

/**
 * Keeps the app's records in MongoDB. The app works on a SQLite copy, which is filled from MongoDB at
 * the start, and every request's changes reach MongoDB before that request is answered.
 *
 * Only one running copy of the app owns the data at a time. During a deploy the old and the new copy
 * overlap: the newer one takes over, and the other has to read everything again before it can save.
 *
 * Uploaded files stay in MongoDB until someone opens them.
 */
async function openMongo(db, uri, { dbName = DB_NAME, now = Date.now } = {}) {
  let client;
  try {
    client = new MongoClient(uri, { serverSelectionTimeoutMS: CONNECT_MS, promoteBuffers: true });
  } catch (err) {
    throw new StorageError(`MONGODB_URI is not a valid connection link: ${safeMessage(err)}`);
  }
  const mongo = client.db(dbName);
  const tables = readTables(db);
  const byName = new Map(tables.map((t) => [t.name, t]));
  const loaded = tables.filter((t) => t.name !== 'blobs');
  const me = crypto.randomUUID();
  const reloadListeners = [];
  let stale = true;
  let copy = 0; // goes up each time the SQLite copy is replaced
  let checkedAt = 0;
  let queue = Promise.resolve();

  watchChanges(db, tables);
  const insert = new Map(tables.map((t) => [
    t.name, db.prepare(`INSERT OR IGNORE INTO ${t.name} (${t.columns.join(', ')}) VALUES (${t.columns.map(() => '?').join(', ')})`),
  ]));
  const pick = new Map(tables.map((t) => [t.name, db.prepare(`SELECT * FROM ${t.name} WHERE ${t.keys.map((k) => `${k} = ?`).join(' AND ')}`)]));
  const sql = {
    lastChange: db.prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM changed'),
    changes: db.prepare('SELECT DISTINCT tbl, key FROM changed WHERE seq <= ?'),
    forget: db.prepare('DELETE FROM changed WHERE seq <= ?'),
    forgetRow: db.prepare('DELETE FROM changed WHERE tbl = ? AND key = ? AND seq > ?'),
  };

  const idOf = (table, row) => (table.keys.length === 1 ? row[table.keys[0]] : JSON.stringify(table.keys.map((k) => row[k])));
  const put = (table, row) => insert.get(table.name).run(...table.columns.map((c) => row[c] ?? null));

  /** One at a time, in the order asked for. */
  function inOrder(work) {
    const result = queue.then(work);
    queue = result.catch(() => {});
    return result;
  }

  async function reload() {
    // Taking over first means that nobody else can save after we have read.
    await mongo.collection('app').updateOne({ _id: 'owner' }, { $set: { by: me } }, { upsert: true });
    const rows = await Promise.all(loaded.map((t) => mongo.collection(t.name).find().toArray()));
    transaction(db, () => {
      for (const { name } of tables) db.exec(`DELETE FROM ${name}`);
      loaded.forEach((t, i) => rows[i].forEach((row) => put(t, row)));
      db.exec('DELETE FROM changed');
    });
    copy++;
    stale = false;
    checkedAt = now();
    reloadListeners.forEach((tell) => tell());
  }

  async function write(seq) {
    const operations = new Map();
    for (const { tbl, key } of sql.changes.all(seq)) {
      const table = byName.get(tbl);
      const keys = JSON.parse(key);
      const row = pick.get(tbl).get(...keys);
      const _id = idOf(table, Object.fromEntries(table.keys.map((k, i) => [k, keys[i]])));
      const fields = row && Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v instanceof Uint8Array ? Buffer.from(v) : v]));
      if (!operations.has(tbl)) operations.set(tbl, []);
      operations.get(tbl).push(row ? { replaceOne: { filter: { _id }, replacement: fields, upsert: true } } : { deleteOne: { filter: { _id } } });
    }
    const count = [...operations.values()].reduce((n, list) => n + list.length, 0);
    const timeoutMS = operations.has('blobs') || count > BIG_SAVE_ROWS ? BIG_SAVE_MS : SAVE_MS;
    await client.withSession((session) => session.withTransaction(async () => {
      const own = await mongo.collection('app').updateOne({ _id: 'owner', by: me }, { $inc: { saves: 1 } }, { session });
      if (!own.matchedCount) throw new StorageError('Another running copy of the app has taken over.');
      for (const [name, list] of operations) await mongo.collection(name).bulkWrite(list, { session, ordered: false });
    }, { writeConcern: { w: 'majority' }, timeoutMS }));
    sql.forget.run(seq);
    checkedAt = now();
  }

  /** Runs `work`, and gives up on the SQLite copy if MongoDB may no longer agree with it. */
  async function guarded(work) {
    try {
      return await work();
    } catch (err) {
      stale = true;
      console.error('MongoDB:', safeMessage(err));
      throw err instanceof StorageError ? err : new StorageError('MongoDB did not answer.', err);
    }
  }

  const storage = {
    /** Before a request: makes sure that the SQLite copy is what MongoDB holds. */
    async ready() {
      if (!stale && now() - checkedAt < OWNER_CHECK_MS) return;
      await inOrder(() => guarded(async () => {
        if (!stale && now() - checkedAt < OWNER_CHECK_MS) return;
        const owner = stale ? null : await mongo.collection('app').findOne({ _id: 'owner' });
        if (owner?.by === me) checkedAt = now();
        else await reload();
      }));
    },
    /** After a request: resolves once everything it changed is in MongoDB. */
    async save() {
      const seq = sql.lastChange.get().seq;
      const from = copy;
      if (!sql.changes.get(seq)) return;
      await inOrder(async () => {
        // These changes went away with the copy they were made on.
        if (stale || from !== copy) throw new StorageError('The change was not saved.');
        if (sql.changes.get(seq)) await guarded(() => write(seq));
      });
    },
    /** Brings one uploaded file, or all that belong in a backup, into the SQLite copy. */
    async loadFiles(id) {
      const files = mongo.collection('blobs');
      await inOrder(() => guarded(async () => {
        if (stale) throw new StorageError('The files were not read.');
        const ids = id === undefined ? (await files.find(IN_BACKUP, { projection: { _id: 1 } }).toArray()).map((f) => f._id) : [id];
        for (const each of ids) {
          if (pick.get('blobs').get(each)) continue;
          const file = await files.findOne({ _id: each });
          if (!file) continue;
          const { seq } = sql.lastChange.get();
          put(byName.get('blobs'), file);
          // It came from MongoDB, so it does not have to go back there.
          sql.forgetRow.run('blobs', JSON.stringify([each]), seq);
        }
      }));
    },
    async filesSize() {
      return guarded(async () => {
        const [sum] = await mongo.collection('blobs').aggregate([{ $match: IN_BACKUP }, { $group: { _id: null, total: { $sum: { $binarySize: '$data' } } } }]).toArray();
        return sum?.total ?? 0;
      });
    },
    onReload: (tell) => reloadListeners.push(tell),
    close: () => client.close(),
  };
  try {
    await storage.ready();
  } catch (err) {
    await client.close();
    throw new StorageError(`Could not open MongoDB: ${safeMessage(err.cause ?? err)}`);
  }
  return storage;
}

/** For a database that already lives on a disk of its own. */
const localStorage = {
  ready: async () => {},
  save: async () => {},
  loadFiles: async () => {},
  filesSize: async () => 0,
  onReload: () => {},
  close: async () => {},
};

module.exports = { openMongo, withPassword, localStorage, StorageError };
