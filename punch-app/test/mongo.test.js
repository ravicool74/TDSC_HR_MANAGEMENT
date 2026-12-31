'use strict';
// Needs a MongoDB replica set that may be written to, for example:
//   MONGODB_TEST_URI=mongodb://127.0.0.1:27017/?replicaSet=rs0 npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const net = require('node:net');
const { MongoClient } = require('mongodb');
const { createApp } = require('../lib/app');
const { ensureAdmin } = require('../lib/auth');
const { openDatabase } = require('../lib/db');
const { openMongo, withPassword } = require('../lib/mongo');

const URI = process.env.MONGODB_TEST_URI;
const options = { skip: !URI && 'MONGODB_TEST_URI is not set' };
const PDF = Buffer.from('%PDF-1.4 test');
const FILE = 'application/octet-stream';
const fakeFace = { ...require('../lib/face'), readEnrolment: async () => [[1]], thumbnail: (photo) => Buffer.from(photo) };

async function setup(t) {
  const dbName = `tdsc_test_${crypto.randomBytes(5).toString('hex')}`;
  const direct = new MongoClient(URI);
  t.after(async () => {
    await direct.db(dbName).dropDatabase();
    await direct.close();
  });
  const clock = { now: Date.now() };

  /** Starts one more copy of the app, as a restart or a deploy would. */
  async function start(uri = URI) {
    const db = openDatabase(':memory:');
    const storage = await openMongo(db, uri, { dbName, now: () => clock.now });
    await ensureAdmin(db, { mobile: '9000000000', pin: '111111' });
    await storage.save();
    const server = createApp({ db, storage, face: fakeFace });
    await new Promise((r) => server.listen(0, r));
    const stop = async () => {
      if (server.listening) await new Promise((r) => server.close(r).closeAllConnections());
      await storage.close();
    };
    t.after(stop);
    let cookie = '';
    const call = async (method, path, body, type = 'application/json') => {
      const res = await fetch(`http://localhost:${server.address().port}${path}`, {
        method, headers: { cookie, ...(body && { 'content-type': type }) }, body: body && (Buffer.isBuffer(body) ? body : JSON.stringify(body)),
      });
      if (res.headers.getSetCookie().length) cookie = res.headers.getSetCookie()[0].split(';')[0];
      return { status: res.status, ...(await res.json().catch(() => ({}))) };
    };
    const signIn = (mobile = '9000000000', pin = '111111') => call('POST', '/api/login', { mobile, pin });
    return { db, call, signIn, stop, useCookie: (c) => { cookie = c; }, cookie: () => cookie };
  }
  return { start, clock, records: direct.db(dbName) };
}

const staff = (over) => ({ name: 'Asha', phone: '9000000001', pin: '222222', code: 'T1', active: true, monthlySalary: 20000, branch: '', access: 'staff', ...over });
const names = async (app) => (await app.call('GET', '/api/db/staff')).docs.map((d) => d.data.name).sort();

test('records, PINs, files and sign-ins are all there after a restart', options, async (t) => {
  const { start, records } = await setup(t);
  const first = await start();
  assert.equal((await first.signIn()).status, 200);
  const { id } = await first.call('POST', '/api/db/staff', staff());
  const gone = await first.call('POST', '/api/db/staff', staff({ name: 'Gone', phone: '9000000002' }));
  await first.call('DELETE', `/api/db/staff/${gone.id}?forever=1`);
  const file = await first.call('POST', '/api/files', PDF, FILE);
  const unwanted = await first.call('POST', '/api/files', PDF, FILE);
  await first.stop();

  const second = await start();
  second.useCookie(first.cookie());
  assert.deepEqual(await names(second), ['Asha']);
  assert.equal(second.db.prepare('SELECT COUNT(*) AS n FROM blobs').get().n, 0, 'files wait in MongoDB until opened');
  assert.equal((await second.call('GET', file.url)).status, 200);
  assert.equal((await second.call('DELETE', `/api/files/${unwanted.id}`)).status, 200);
  assert.deepEqual((await records.collection('blobs').find().toArray()).map((b) => b._id), [file.id]);
  assert.equal((await second.signIn('9000000001', '222222')).status, 200);
  assert.equal((await second.call('GET', '/api/me')).id, id);
});

test('a refused punch is recorded in MongoDB too', options, async (t) => {
  const { start, records } = await setup(t);
  const app = await start();
  await app.signIn();
  await app.call('PUT', '/api/db/offices/main', { branch: '', name: 'Main', address: 'Road 1', lat: 25.6, lng: 85.1, radius: 50 });
  const { id } = await app.call('POST', '/api/db/staff', staff({ modes: { app: true, face: false, qr: false, gps: true, anywhere: false } }));
  await app.signIn('9000000001', '222222');
  assert.equal((await app.call('POST', '/api/punch/start', { lat: 25.7, lng: 85.1, accuracy: 10 })).error, 'too_far');
  const [punch] = await records.collection('punches').find().toArray();
  assert.deepEqual([punch.staff_id, punch.ok, punch.reason], [id, 0, 'too_far']);
});

test('during a deploy the older copy cannot overwrite what the newer one saved', options, async (t) => {
  const { start, clock } = await setup(t);
  const older = await start();
  await older.signIn();
  const newer = await start();
  await newer.signIn();
  await newer.call('POST', '/api/db/staff', staff());

  const add = () => older.call('POST', '/api/db/staff', staff({ name: 'Ravi', phone: '9000000002' }));
  const refused = await add();
  assert.deepEqual([refused.status, refused.error], [503, 'storage_unavailable']);
  assert.deepEqual(await names(older), ['Asha'], 'it reads everything again');
  assert.equal((await add()).status, 200);

  clock.now += 11e3;
  assert.deepEqual(await names(newer), ['Asha', 'Ravi']);
});

test('requests at the same time are all saved', options, async (t) => {
  const { start, records } = await setup(t);
  const app = await start();
  await app.signIn();
  const answers = await Promise.all(Array.from({ length: 25 }, (_, i) =>
    app.call('POST', '/api/db/staff', staff({ name: `S${i}`, phone: `91000000${10 + i}` }))));
  assert.ok(answers.every((a) => a.status === 200));
  assert.equal(await records.collection('docs').countDocuments({ col: 'staff' }), 25);
  assert.equal(await records.collection('pins').countDocuments(), 25);
});

test('a backup carries unopened files, and a restore replaces everything', options, async (t) => {
  const { start, records } = await setup(t);
  const first = await start();
  await first.signIn();
  await first.call('POST', '/api/db/staff', staff());
  const file = await first.call('POST', '/api/files', PDF, FILE);
  const second = await start();
  await second.signIn();
  const { status, ...backup } = await second.call('GET', '/api/backup');
  assert.equal(status, 200);
  assert.equal(backup.files[0].data, PDF.toString('base64'));

  await second.call('POST', '/api/db/staff', staff({ name: 'Later', phone: '9000000003' }));
  await second.call('POST', '/api/files', PDF, FILE);
  const third = await start();
  await third.signIn();
  assert.equal((await third.call('POST', '/api/restore', backup)).status, 200);
  assert.deepEqual(await names(third), ['Asha']);
  assert.deepEqual((await records.collection('blobs').find().toArray()).map((b) => b._id), [file.id]);
});

test('when MongoDB cannot be reached nothing is claimed as saved, and work goes on once it is back', options, async (t) => {
  const { start, records } = await setup(t);
  const target = new URL(URI);
  const sockets = new Set();
  let down = false;
  const proxy = net.createServer((from) => {
    if (down) return from.destroy();
    const to = net.connect(target.port, target.hostname);
    for (const [a, b] of [[from, to], [to, from]]) {
      sockets.add(a);
      a.pipe(b);
      a.on('error', () => b.destroy());
      a.on('close', () => b.destroy());
    }
  });
  await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
  t.after(() => proxy.close());
  const app = await start(`mongodb://127.0.0.1:${proxy.address().port}/?directConnection=true`);
  await app.signIn();

  down = true;
  sockets.forEach((s) => s.destroy());
  const lost = await app.call('POST', '/api/db/staff', staff());
  assert.deepEqual([lost.status, lost.error], [503, 'storage_unavailable']);
  assert.equal(await records.collection('docs').countDocuments(), 0);

  down = false;
  assert.deepEqual(await names(app), []);
  assert.equal((await app.call('POST', '/api/db/staff', staff())).status, 200);
  assert.equal(await records.collection('docs').countDocuments({ col: 'staff' }), 1);
});

test('a password kept apart signs in, whatever characters it has', options, async (t) => {
  const { records } = await setup(t);
  const password = 'p@ss:/$& %1';
  await records.command({ createUser: 'hr', pwd: password, roles: ['readWrite'] });
  const dbName = records.databaseName;
  const link = new URL(URI);
  link.username = 'hr';
  link.searchParams.set('authSource', dbName);
  try {
    await (await openMongo(openDatabase(':memory:'), withPassword(link.href, password), { dbName })).close();
    await assert.rejects(openMongo(openDatabase(':memory:'), withPassword(link.href, 'wrong'), { dbName }), /Authentication failed/);
  } finally {
    await records.command({ dropUser: 'hr' });
  }
});

test('a wrong connection link stops the start without showing the password', async () => {
  const db = openDatabase(':memory:');
  await assert.rejects(openMongo(db, 'mongodb://user:topsecret@/'), (err) => !err.message.includes('topsecret'));
});

test('face photos wait in MongoDB, go away with the face, and punch photos stay out of backups', options, async (t) => {
  const { start, records } = await setup(t);
  const first = await start();
  await first.signIn();
  const { id } = await first.call('POST', '/api/db/staff', staff());
  await first.call('POST', `/api/faces/${id}`, { consent: true, photos: ['a', 'b', 'c'] });
  await first.stop();
  const punchPhoto = `pp_20261225_${id}_${'0'.repeat(20)}`;
  await records.collection('blobs').insertOne({ _id: punchPhoto, id: punchPhoto, type: 'image/jpeg', data: Buffer.from('p') });

  const second = await start();
  await second.signIn();
  assert.equal((await second.call('GET', `/_blob/${punchPhoto}`)).status, 200);
  const third = await start();
  await third.signIn();
  const backup = await third.call('GET', '/api/backup');
  assert.deepEqual(backup.files.map((f) => f.id.slice(0, 3)), ['fp_']);
  assert.equal((await third.call('POST', '/api/restore', backup)).status, 200);
  assert.equal(await records.collection('blobs').countDocuments(), 2);

  const fourth = await start();
  await fourth.signIn();
  assert.equal((await fourth.call('DELETE', `/api/db/staff/${id}`)).status, 200);
  assert.deepEqual((await records.collection('blobs').find().toArray()).map((b) => b._id), [punchPhoto]);
});
