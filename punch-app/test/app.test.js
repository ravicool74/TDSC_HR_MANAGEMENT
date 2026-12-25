'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../lib/app');
const { ensureAdmin } = require('../lib/auth');
const { openDatabase } = require('../lib/db');
const realFace = require('../lib/face');

const HERE = { lat: 25.6, lng: 85.1, accuracy: 10 };
const FAR = { lat: 25.601, lng: 85.1, accuracy: 10 };
const PHOTOS = ['a', 'a', 'a'];

// Stands in for the camera check only: a "photo" is a letter, and equal letters are the same person.
const fakeFace = {
  ...realFace,
  readEnrolment: async (photos) => photos.map((p) => [p.charCodeAt(0)]),
  verify: async ({ front, saved, turned }) => {
    const percent = saved[0][0] === front.charCodeAt(0) ? 95 : 20;
    if (percent < 80) return { ok: false, reason: 'face_mismatch', percent };
    if (turned && turned[0] !== 'turned') return { ok: false, reason: 'no_head_turn', percent };
    return { ok: true, percent };
  },
};

async function setup(t) {
  const db = openDatabase(':memory:');
  await ensureAdmin(db, { mobile: '9000000000', pin: '111111' });
  const time = { now: Date.parse('2026-12-25T04:00:00Z') };
  const server = createApp({ db, face: fakeFace, lookupAddress: async () => 'Test Road', now: () => time.now });
  await new Promise((r) => server.listen(0, r));
  t.after(() => server.close());
  const base = `http://localhost:${server.address().port}`;

  const client = () => {
    let cookie = '';
    return async (method, path, body) => {
      const res = await fetch(base + path, {
        method, headers: { cookie, ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body),
      });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      return { status: res.status, ...(await res.json()) };
    };
  };
  const admin = client();
  await admin('POST', '/api/login', { mobile: '9000000000', pin: '111111' });
  await admin('POST', '/api/admin/offices', { name: 'Main', address: 'Road 1', lat: 25.6, lng: 85.1, radius: 50 });
  await admin('POST', '/api/admin/staff', { name: 'Asha', mobile: '9000000001', pin: '222222', officeId: 1 });
  const id = (await admin('GET', '/api/admin/setup')).staff[0].id;
  await admin('POST', `/api/admin/staff/${id}/face`, { consent: true, photos: PHOTOS });
  const staff = client();
  await staff('POST', '/api/login', { mobile: '9000000001', pin: '222222' });
  const punch = async (over = {}) => {
    const s = await staff('POST', '/api/punch/start', HERE);
    if (s.error) return s;
    return staff('POST', '/api/punch/finish', { challengeId: s.challengeId, front: 'a', turned: ['turned'], ...HERE, ...over });
  };
  return { admin, staff, client, punch, time, id };
}

test('a good punch stores place, latitude, longitude, distance and match', async (t) => {
  const { punch, time, staff } = await setup(t);
  const { punch: p } = await punch();
  assert.deepEqual(
    [p.kind, p.place, p.address, p.lat, p.lng, p.distance, p.matchPercent],
    ['in', 'Main', 'Road 1', 25.6, 85.1, 0, 95],
  );
  assert.equal((await punch()).error, 'just_punched');
  time.now += 8 * 3600e3;
  assert.equal((await punch()).punch.kind, 'out');
  assert.equal((await staff('GET', '/api/me')).today.length, 2);
});

test('a forgotten punch-out does not turn the next morning into an out', async (t) => {
  const { punch, time } = await setup(t);
  await punch();
  time.now += 24 * 3600e3;
  assert.equal((await punch()).punch.kind, 'in');
});

test('outside the radius is refused at both steps and logged without the office name', async (t) => {
  const { staff, punch, admin } = await setup(t);
  assert.equal((await staff('POST', '/api/punch/start', FAR)).error, 'too_far');
  assert.equal((await punch(FAR)).error, 'too_far');
  const { punches } = await admin('GET', '/api/admin/punches?date=2026-12-25');
  assert.equal(punches.length, 2);
  assert.ok(punches.every((p) => !p.ok && p.place === null && p.lat === FAR.lat));
});

test('wrong face, missing head turn and reused challenges are refused', async (t) => {
  const { punch, staff } = await setup(t);
  assert.equal((await punch({ front: 'z' })).error, 'face_mismatch');
  assert.equal((await punch({ turned: ['still'] })).error, 'no_head_turn');
  assert.equal((await punch({ turned: undefined })).error, 'bad_photo');
  const s = await staff('POST', '/api/punch/start', HERE);
  const body = { challengeId: s.challengeId, front: 'z', turned: ['turned'], ...HERE };
  await staff('POST', '/api/punch/finish', body);
  assert.equal((await staff('POST', '/api/punch/finish', { ...body, front: 'a' })).error, 'challenge_expired');
});

test('two finishes at once make one punch', async (t) => {
  const { staff } = await setup(t);
  const s = await staff('POST', '/api/punch/start', HERE);
  const body = { challengeId: s.challengeId, front: 'a', turned: ['turned'], ...HERE };
  const results = await Promise.all([1, 2].map(() => staff('POST', '/api/punch/finish', body)));
  assert.equal(results.filter((r) => r.punch).length, 1);
});

test('staff cannot use admin pages and strangers cannot use anything', async (t) => {
  const { staff, client } = await setup(t);
  assert.equal((await staff('GET', '/api/admin/setup')).status, 403);
  assert.equal((await staff('POST', '/api/admin/settings', { matchPercent: 60, maxAccuracy: 1000, headTurn: false })).status, 403);
  assert.equal((await client()('GET', '/api/me')).status, 401);
});

test('five wrong PINs lock the number', async (t) => {
  const { client } = await setup(t);
  const c = client();
  const tries = await Promise.all(Array.from({ length: 8 }, () => c('POST', '/api/login', { mobile: '9000000001', pin: '999999' })));
  assert.equal(tries.filter((r) => r.error === 'wrong_login').length, 5);
  assert.equal((await c('POST', '/api/login', { mobile: '9000000001', pin: '222222' })).error, 'locked');
});

test('one face cannot be saved for two people, and consent is required', async (t) => {
  const { admin } = await setup(t);
  await admin('POST', '/api/admin/staff', { name: 'Ravi', mobile: '9000000002', pin: '333333', officeId: 1 });
  const { id } = (await admin('GET', '/api/admin/setup')).staff.find((s) => s.name === 'Ravi');
  assert.equal((await admin('POST', `/api/admin/staff/${id}/face`, { photos: PHOTOS })).error, 'consent_needed');
  assert.equal((await admin('POST', `/api/admin/staff/${id}/face`, { consent: true, photos: PHOTOS })).error, 'face_already_used');
});

test('removing staff ends the login, frees the number and keeps the record', async (t) => {
  const { admin, staff, punch, id } = await setup(t);
  await punch();
  await admin('DELETE', `/api/admin/staff/${id}`);
  assert.equal((await staff('GET', '/api/me')).status, 401);
  assert.equal((await admin('POST', '/api/admin/staff', { name: 'New', mobile: '9000000001', pin: '444444', officeId: 1 })).status, 200);
  assert.equal((await admin('GET', '/api/admin/punches?date=2026-12-25')).punches[0].name, 'Asha');
});
