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
const HOUR = 3600e3;

// Stands in for the camera check only: a "photo" is a letter, and equal letters are the same person.
// The letter e looks like the letter a, but is someone else. The letter m is too far from a to be refused at registration,
// and n is a poor photo of m that also passes for a.
const faceOf = (letter) => [{ e: 97.3, m: 97.6, n: 97.45 }[letter] ?? letter.charCodeAt(0)];
const fakeFace = {
  ...realFace,
  readEnrolment: async (photos) => photos.map(faceOf),
  thumbnail: (photo) => Buffer.from(`small ${photo}`),
  verify: async ({ front, saved, others, turned }) => {
    const percent = realFace.bestDistance(faceOf(front), saved) <= 0.5 ? 95 : 20;
    if (percent < 80) return { ok: false, reason: 'face_mismatch', percent };
    if (realFace.nearerToOther(faceOf(front), saved, others)) return { ok: false, reason: 'face_like_other', percent };
    if (turned && turned[0] !== 'turned') return { ok: false, reason: 'no_head_turn', percent };
    return { ok: true, percent };
  },
};

async function setup(t) {
  const db = openDatabase(':memory:');
  await ensureAdmin(db, { mobile: '9000000000', pin: '111111' });
  // 09:05 on a Friday in India, five minutes into the default shift.
  const time = { now: Date.parse('2026-12-25T03:35:00Z') };
  const server = createApp({ db, face: fakeFace, lookupAddress: async () => 'Test Road', now: () => time.now });
  await new Promise((r) => server.listen(0, r));
  t.after(() => server.close());
  const base = `http://localhost:${server.address().port}`;

  const client = () => {
    const jar = new Map();
    return async (method, path, body, type = 'application/json') => {
      const res = await fetch(base + path, {
        method, headers: { cookie: [...jar].map((c) => c.join('=')).join('; '), ...(body && { 'content-type': type }) }, body: body && (Buffer.isBuffer(body) ? body : JSON.stringify(body)),
      });
      for (const set of res.headers.getSetCookie()) jar.set(...set.split(';')[0].split('='));
      return { status: res.status, ...(await res.json().catch(() => ({}))) };
    };
  };
  const signIn = async (mobile, pin) => {
    const c = client();
    assert.equal((await c('POST', '/api/login', { mobile, pin })).status, 200);
    return c;
  };
  const admin = await signIn('9000000000', '111111');
  const addStaff = async (over) => (await admin('POST', '/api/db/staff', { code: 'T1', active: true, monthlySalary: 20000, branch: '', access: 'staff', ...over })).id;
  await admin('PUT', '/api/db/offices/main', { branch: '', name: 'Main', address: 'Road 1', lat: 25.6, lng: 85.1, radius: 50 });
  const id = await addStaff({ name: 'Asha', phone: '+91 90000 00001', pin: '222222' });
  const other = await addStaff({ name: 'Ravi', phone: '9000000002', pin: '333333', code: 'T2' });
  await admin('POST', `/api/faces/${id}`, { consent: true, photos: PHOTOS });
  const staff = await signIn('9000000001', '222222');
  const punch = async (over = {}, as = staff) => {
    const s = await as('POST', '/api/punch/start', { ...HERE, ...over.start });
    if (s.error) return s;
    return as('POST', '/api/punch/finish', { challengeId: s.challengeId, front: 'a', turned: ['turned'], ...HERE, ...over });
  };
  const markOf = async (date, who = id) => (await admin('GET', '/api/db/attendance')).docs.find((d) => d.id === date)?.data.marks[who];
  return { db, base, admin, staff, client, signIn, addStaff, punch, time, id, other, markOf };
}

test('a punch reaches the attendance register with place, distance and match', async (t) => {
  const { punch, time, markOf } = await setup(t);
  const { punch: p } = await punch();
  assert.deepEqual([p.kind, p.place, p.address, p.lat, p.lng, p.distance, p.matchPercent], ['in', 'Main', 'Road 1', 25.6, 85.1, 0, 95]);
  const mark = await markOf('2026-12-25');
  assert.deepEqual([mark.s, mark.in, mark.src, mark.inAt.place, mark.inAt.match], ['P', '09:05', 'face', 'Main', 95]);
  assert.equal((await punch()).error, 'just_punched');
  time.now += 9 * HOUR;
  assert.equal((await punch()).kind, 'out');
  assert.equal((await markOf('2026-12-25')).out, '18:05');
  time.now += HOUR;
  assert.equal((await punch()).error, 'day_complete');
});

test('punching in after the grace time counts as late', async (t) => {
  const { punch, time, markOf } = await setup(t);
  time.now += 10 * 60e3;
  assert.equal((await punch()).late, true);
  assert.equal((await markOf('2026-12-25')).s, 'LT');
});

test('a forgotten punch-out does not turn the next morning into an out', async (t) => {
  const { punch, time } = await setup(t);
  await punch();
  time.now += 24 * HOUR;
  assert.equal((await punch()).kind, 'in');
});

test('a night shift is punched out on the day it started', async (t) => {
  const { admin, punch, time, markOf } = await setup(t);
  await admin('PUT', '/api/db/shifts/night', { name: 'Night', start: '22:00', end: '06:00', break: 30, grace: '' });
  time.now = Date.parse('2026-12-25T16:25:00Z'); // 21:55
  assert.equal((await punch()).kind, 'in');
  time.now += 8 * HOUR; // 05:55 the next day
  const out = await punch();
  assert.deepEqual([out.kind, out.date], ['out', '2026-12-25']);
  assert.deepEqual([(await markOf('2026-12-25')).s, (await markOf('2026-12-25')).out], ['P', '05:55']);
});

test('outside the radius is refused at both steps and logged without the office name', async (t) => {
  const { punch, admin, markOf } = await setup(t);
  assert.equal((await punch({ start: FAR })).error, 'too_far');
  assert.equal((await punch(FAR)).error, 'too_far');
  const { punches } = await admin('GET', '/api/punches?date=2026-12-25');
  assert.equal(punches.length, 2);
  assert.ok(punches.every((p) => !p.ok && p.place === null && p.lat === FAR.lat));
  assert.equal(await markOf('2026-12-25'), undefined);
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

test('a branch without a location cannot punch, and staff cannot punch for someone else', async (t) => {
  const { admin, addStaff, signIn, staff, punch, markOf, other } = await setup(t);
  const id = await addStaff({ name: 'Mina', phone: '9000000003', pin: '444444', code: 'T3', branch: 'Gaya' });
  await admin('POST', `/api/faces/${id}`, { consent: true, photos: ['m', 'm', 'm'] });
  assert.equal((await punch({}, await signIn('9000000003', '444444'))).error, 'no_office');
  const s = await staff('POST', '/api/punch/start', { ...HERE, staffId: other });
  await staff('POST', '/api/punch/finish', { staffId: other, challengeId: s.challengeId, front: 'a', turned: ['turned'], ...HERE });
  assert.equal(await markOf('2026-12-25', other), undefined);
});

test('the shared check-in screen checks the PIN and punches for the chosen person', async (t) => {
  const { admin, punch, staff, id } = await setup(t);
  assert.equal((await admin('POST', '/api/kiosk/pin', { staffId: id, pin: '999999' })).error, 'wrong_pin');
  assert.equal((await admin('POST', '/api/kiosk/pin', { staffId: id, pin: '222222' })).status, 200);
  assert.equal((await staff('POST', '/api/kiosk/pin', { staffId: id, pin: '222222' })).status, 403);
  assert.equal((await punch({ staffId: id, start: { staffId: id } }, admin)).kind, 'in');
});

test('an edit from an old screen keeps a face punch, but clearing a time works', async (t) => {
  const { admin, punch, id, markOf } = await setup(t);
  await punch();
  await admin('PATCH', '/api/db/attendance/2026-12-25', { marks: { [id]: { s: 'H' } } });
  assert.deepEqual([(await markOf('2026-12-25')).s, (await markOf('2026-12-25')).in], ['H', '09:05']);
  await admin('PATCH', '/api/db/attendance/2026-12-25', { marks: { [id]: { s: 'P', in: null } } });
  assert.equal((await markOf('2026-12-25')).in, null);
  await admin('PATCH', '/api/db/attendance/2026-12-25', { marks: { [id]: null } });
  assert.equal(await markOf('2026-12-25'), undefined);
});

test('staff see only their own records', async (t) => {
  const { admin, staff, id, other } = await setup(t);
  await admin('PUT', '/api/db/attendance/2026-12-24', { date: '2026-12-24', month: '2026-12', marks: { [id]: { s: 'P' }, [other]: { s: 'A' } } });
  for (const who of [id, other]) {
    await admin('PUT', `/api/db/payroll/${who}_2026-11`, { staffId: who, month: '2026-11', net: 1 });
    await admin('POST', '/api/db/staffNotes', { staffId: who, text: 'private' });
    await admin('POST', '/api/db/leaveRequests', { employeeId: who, type: 'CL', from: '2026-12-28', to: '2026-12-28', status: 'pending' });
  }
  const read = async (col) => (await staff('GET', `/api/db/${col}`)).docs;
  assert.deepEqual((await read('staff')).map((d) => d.id), [id]);
  assert.deepEqual((await read('attendance'))[0].data.marks, { [id]: { s: 'P' } });
  assert.deepEqual((await read('payroll')).map((d) => d.data.staffId), [id]);
  assert.deepEqual((await read('leaveRequests')).map((d) => d.data.employeeId), [id]);
  assert.deepEqual(await read('staffNotes'), []);
  assert.deepEqual(await read('payExtras'), []);
});

test('staff can only add their own pending leave', async (t) => {
  const { staff, admin, id, other } = await setup(t);
  await staff('POST', '/api/db/leaveRequests', { employeeId: other, status: 'approved', type: 'CL', from: '2026-12-26', to: '2026-12-28', days: 99 });
  const [{ data }] = (await admin('GET', '/api/db/leaveRequests')).docs;
  // 27 December 2026 is a Sunday, so only two of the three days count.
  assert.deepEqual([data.employeeId, data.status, data.days], [id, 'pending', 2]);
  for (const [method, path] of [['POST', '/api/db/staff'], ['PUT', `/api/db/staff/${id}`], ['PATCH', '/api/db/attendance/2026-12-25'], ['POST', `/api/faces/${id}`], ['POST', '/api/restore']]) {
    assert.equal((await staff(method, path, { x: 1 })).status, 403, path);
  }
  for (const path of ['/api/backup', '/api/punches']) assert.equal((await staff('GET', path)).status, 403, path);
});

test('managers do not see pay and cannot change staff', async (t) => {
  const { admin, addStaff, signIn, id } = await setup(t);
  await addStaff({ name: 'Boss', phone: '9000000004', pin: '555555', code: 'T4', access: 'manager' });
  await admin('PUT', `/api/db/payroll/${id}_2026-11`, { staffId: id, month: '2026-11', net: 1 });
  const manager = await signIn('9000000004', '555555');
  assert.ok((await manager('GET', '/api/db/staff')).docs.every((d) => !('monthlySalary' in d.data)));
  assert.deepEqual((await manager('GET', '/api/db/payroll')).docs, []);
  assert.equal((await manager('PUT', `/api/db/staff/${id}`, { name: 'x', code: 'x' })).status, 403);
  assert.equal((await manager('PUT', '/api/db/settings/punch', { matchPercent: 60, maxAccuracy: 1000, headTurn: false })).status, 403);
  assert.equal((await manager('PUT', '/api/db/attendance/2026-12-24', { date: '2026-12-24', month: '2026-12', marks: { [id]: { s: 'P' } } })).status, 200);
});

test('strangers get nothing', async (t) => {
  const { client } = await setup(t);
  const c = client();
  assert.equal((await c('GET', '/api/me')).role, null);
  for (const path of ['/api/changes', '/api/db/staff', '/api/punches', '/api/backup']) assert.equal((await c('GET', path)).status, 401, path);
});

test('PINs are never sent back, and changing one signs the person out', async (t) => {
  const { admin, staff, id } = await setup(t);
  const { data } = (await admin('GET', '/api/db/staff')).docs.find((d) => d.id === id);
  assert.deepEqual([data.hasPin, data.hasFace, 'pin' in data], [true, true, false]);
  await admin('PUT', `/api/db/staff/${id}`, { ...data, pin: '' });
  assert.equal((await staff('GET', '/api/me')).role, 'staff');
  await admin('PUT', `/api/db/staff/${id}`, { ...data, pin: '777777' });
  assert.equal((await staff('GET', '/api/me')).role, null);
});

test('two people cannot share a mobile number', async (t) => {
  const { admin } = await setup(t);
  for (const phone of ['9000000001', '9000000000']) {
    assert.equal((await admin('POST', '/api/db/staff', { name: 'X', code: 'T9', phone, pin: '666666' })).error, 'mobile_taken');
  }
});

test('five wrong PINs lock the number', async (t) => {
  const { client } = await setup(t);
  const c = client();
  const tries = await Promise.all(Array.from({ length: 8 }, () => c('POST', '/api/login', { mobile: '9000000001', pin: '999999' })));
  assert.equal(tries.filter((r) => r.error === 'wrong_login').length, 5);
  assert.equal((await c('POST', '/api/login', { mobile: '9000000001', pin: '222222' })).error, 'locked');
});

test('one face cannot be saved for two people, and consent is required', async (t) => {
  const { admin, other } = await setup(t);
  assert.equal((await admin('POST', `/api/faces/${other}`, { photos: PHOTOS })).error, 'consent_needed');
  assert.equal((await admin('POST', `/api/faces/${other}`, { consent: true, photos: PHOTOS })).error, 'face_already_used');
});

test('deleting staff ends the login, frees the number and keeps the punch log', async (t) => {
  const { admin, staff, punch, id, addStaff } = await setup(t);
  await punch();
  await admin('DELETE', `/api/db/staff/${id}`);
  assert.equal((await staff('GET', '/api/me')).role, null);
  assert.ok(await addStaff({ name: 'New', phone: '9000000001', pin: '444444' }));
  assert.equal((await admin('GET', '/api/punches?date=2026-12-25')).punches[0].name, 'Asha');
});

test('deleted staff stay in past records, and can be restored', async (t) => {
  const { admin, id, punch, client } = await setup(t);
  await punch();
  const read = async (col) => (await admin('GET', `/api/db/${col}`)).docs;
  const person = async () => (await read('staff')).find((d) => d.id === id)?.data;
  const before = await person();
  const marks = await read('attendance');
  await admin('PUT', '/api/db/payments/p1', { staffId: id, amount: 500, date: '2026-12-25', kind: 'salary' });
  assert.equal((await admin('DELETE', `/api/db/staff/${id}`)).status, 200);
  const { facePhoto, ...kept } = before;
  assert.ok(facePhoto);
  assert.deepEqual(await person(), { ...kept, active: false, deletedOn: '2026-12-25', hasPin: false, hasFace: false });
  assert.deepEqual(await read('attendance'), marks);
  assert.equal((await read('payments')).length, 1);

  const { hasPin, hasFace, ...rest } = await person();
  assert.equal((await admin('PUT', `/api/db/staff/${id}`, { ...rest, active: true, pin: '222222' })).status, 200);
  assert.equal((await person()).deletedOn, undefined);
  assert.equal((await client()('POST', '/api/login', { mobile: '9000000001', pin: '222222' })).status, 200);

  await admin('DELETE', `/api/db/staff/${id}?forever=1`);
  assert.equal(await person(), undefined);
});

test('the Android app downloads as an installable file', async (t) => {
  const { base } = await setup(t);
  const res = await fetch(`${base}/TDSC_HRMS_APP.apk`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/vnd.android.package-archive');
  assert.equal(Buffer.from(await res.arrayBuffer()).subarray(0, 2).toString(), 'PK');
  assert.equal((await fetch(`${base}/download.html`)).status, 200);
});

test('employee data is filled in, verified by the branch manager, approved by the admin, then locked', async (t) => {
  const { admin, id, staff, other, addStaff, signIn } = await setup(t);
  const people = Object.fromEntries((await admin('GET', '/api/db/staff')).docs.map((d) => [d.id, d.data]));
  await admin('PUT', `/api/db/staff/${id}`, { ...people[id], branch: 'North' });
  await addStaff({ name: 'Boss', phone: '9000000003', pin: '444444', code: 'T3', access: 'branch', branch: 'North' });
  await addStaff({ name: 'Far', phone: '9000000004', pin: '555555', code: 'T4', access: 'branch', branch: 'South' });
  await addStaff({ name: 'Lead', phone: '9000000005', pin: '666666', code: 'T5', access: 'manager' });
  const [boss, far, lead] = await Promise.all([signIn('9000000003', '444444'), signIn('9000000004', '555555'), signIn('9000000005', '666666')]);
  const pdf = Buffer.from('%PDF-1.4 test');
  const upload = (as) => as('POST', '/api/profile/files?kind=PAN+card&title=PAN', pdf, 'application/octet-stream');
  const seen = async (as) => (await as('GET', '/api/db/profiles')).docs;
  const values = { father: 'Ram', pan: 'abcde 1234 f', account: '123456789012', leaveDate: '2020-01-01', monthlySalary: 99999 };

  // Only with permission: one person, or everyone.
  assert.equal((await staff('PUT', '/api/profile', { values })).error, 'profile_not_allowed');
  assert.equal((await staff('POST', '/api/profile/allow', { on: true })).status, 403);
  await admin('POST', '/api/profile/allow', { on: true });
  assert.equal((await staff('GET', '/api/profile')).allowed, true);
  await admin('POST', '/api/profile/allow', { on: false });
  await admin('POST', '/api/profile/allow', { staffId: id, on: true });
  assert.equal((await boss('GET', '/api/profile')).allowed, false);

  assert.equal((await staff('POST', '/api/profile/submit', { values: {} })).error, 'profile_empty');
  assert.deepEqual(await staff('PUT', '/api/profile', { values: { pan: '12' } }), { status: 422, error: 'bad_field', field: 'pan' });
  assert.equal((await upload(staff)).status, 200);
  const [doc] = (await staff('GET', '/api/profile')).profile.docs;
  assert.equal((await boss('GET', `/_blob/${doc.id}`)).status, 404, 'not before it is sent');
  assert.equal((await staff('POST', '/api/profile/submit', { values })).status, 200);

  // Sent: closed for the employee, and only the right people see and check it.
  assert.equal((await staff('PUT', '/api/profile', { values })).error, 'profile_locked');
  assert.equal((await upload(staff)).error, 'profile_locked');
  assert.deepEqual((await seen(boss))[0].data.values, { father: 'Ram', pan: 'ABCDE1234F', account: '123456789012' });
  assert.equal((await boss('GET', `/_blob/${doc.id}`)).status, 200);
  for (const as of [far, lead]) {
    assert.deepEqual(await seen(as), []);
    assert.equal((await as('GET', `/_blob/${doc.id}`)).status, 404);
    assert.equal((await as('POST', `/api/profile/${id}/verify`, {})).status, 403);
    assert.equal((await as('DELETE', `/api/files/${doc.id}`)).status, 403);
  }
  assert.equal((await staff('POST', `/api/profile/${id}/verify`, {})).status, 403);
  assert.equal((await admin('POST', `/api/profile/${id}/approve`, {})).error, 'profile_changed', 'not before it is verified');
  assert.equal((await boss('PUT', `/api/db/profiles/${id}`, { staffId: id, status: 'approved', values: {}, docs: [] })).status, 403);

  assert.equal((await boss('POST', `/api/profile/${id}/return`, { note: '' })).error, 'note_needed');
  assert.equal((await boss('POST', `/api/profile/${id}/return`, { note: 'Add address' })).status, 200);
  assert.equal((await staff('POST', '/api/profile/submit', { values: { ...values, address: 'Road 2' } })).status, 200);
  assert.equal((await boss('POST', `/api/profile/${id}/verify`, {})).status, 200);
  assert.equal((await boss('POST', `/api/profile/${id}/approve`, {})).status, 403);
  assert.equal((await admin('POST', `/api/profile/${id}/approve`, {})).status, 200);

  // Approved: in the staff record, and only the admin can change it.
  const person = async () => (await admin('GET', '/api/db/staff')).docs.find((d) => d.id === id).data;
  assert.deepEqual((await person()).info, { father: 'Ram', address: 'Road 2', pan: 'ABCDE1234F', account: '123456789012' });
  assert.equal((await person()).monthlySalary, 20000);
  const [saved] = (await admin('GET', '/api/db/staffDocs')).docs;
  assert.equal(saved.data.locked, true);
  assert.equal((await staff('PUT', '/api/profile', { values })).error, 'profile_locked');
  assert.equal((await boss('POST', `/api/profile/${id}/return`, { note: 'x' })).error, 'profile_changed');
  assert.deepEqual((await seen(boss))[0].data.values, {});
  assert.equal((await boss('DELETE', `/api/db/staffDocs/${saved.id}`)).error, 'approved_locked');
  assert.equal((await boss('PUT', `/api/db/staffDocs/${saved.id}`, { ...saved.data, locked: false })).error, 'approved_locked');
  assert.equal((await boss('PATCH', `/api/db/staffDocs/${saved.id}`, { title: 'x' })).error, 'approved_locked');
  assert.equal((await boss('DELETE', `/api/files/${doc.id}`)).status, 403);

  // The admin can open it again. The approved file stays until the new version is approved.
  await admin('POST', '/api/profile/allow', { on: false });
  assert.equal((await admin('POST', `/api/profile/${id}/return`, { note: 'New PAN' })).status, 200);
  assert.equal((await staff('DELETE', `/api/profile/files/${doc.id}`)).status, 200);
  assert.equal((await admin('GET', `/_blob/${doc.id}`)).status, 200);
  await staff('POST', '/api/profile/submit', { values });
  assert.equal((await admin('POST', `/api/profile/${id}/verify`, {})).status, 200);
  assert.equal((await admin('POST', `/api/profile/${id}/approve`, {})).status, 200);
  assert.deepEqual((await admin('GET', '/api/db/staffDocs')).docs, []);
  assert.equal((await admin('GET', `/_blob/${doc.id}`)).status, 404);
});

test('a branch manager cannot check their own form', async (t) => {
  const { admin, addStaff, signIn } = await setup(t);
  const id = await addStaff({ name: 'Boss', phone: '9000000003', pin: '444444', code: 'T3', access: 'branch', branch: 'North' });
  const boss = await signIn('9000000003', '444444');
  await admin('POST', '/api/profile/allow', { on: true });
  assert.equal((await boss('POST', '/api/profile/submit', { values: { father: 'Ram' } })).status, 200);
  assert.equal((await boss('POST', `/api/profile/${id}/verify`, {})).error, 'own_profile');
});

test('an office location can come from Google Maps', async (t) => {
  const { admin, staff } = await setup(t);
  assert.deepEqual(await admin('POST', '/api/map-link', { link: '25.197300, 85.518600' }), { status: 200, lat: 25.1973, lng: 85.5186 });
  assert.equal((await admin('POST', '/api/map-link', { link: 'https://example.com/@25.1,85.5' })).error, 'bad_map_link');
  assert.equal((await staff('POST', '/api/map-link', { link: '25.1, 85.5' })).status, 403);
});

test('bad records are refused', async (t) => {
  const { admin, id } = await setup(t);
  const bad = [
    ['attendance/2026-12-25', { date: '2026-12-25', month: '2026-12', marks: { [id]: { s: '<img>' } } }],
    ['attendance/2026-02-31', { date: '2026-02-31', month: '2026-02', marks: {} }],
    ['offices/a', { branch: '', name: 'A', address: 'B', lat: 200, lng: 1, radius: 50 }],
    ['settings/punch', { matchPercent: 10, maxAccuracy: 100, headTurn: true }],
  ];
  for (const [path, body] of bad) assert.equal((await admin('PUT', `/api/db/${path}`, body)).status, 422, path);
  assert.equal((await admin('PUT', '/api/db/sessions/a', { a: 1 })).status, 404);
});

test('files are kept for the office only, and only photos and PDFs', async (t) => {
  const { admin, staff } = await setup(t);
  const pdf = Buffer.from('%PDF-1.4 test');
  const { url } = await admin('POST', '/api/files', pdf, 'application/octet-stream');
  assert.equal((await admin('GET', url)).status, 200);
  assert.equal((await staff('GET', url)).status, 404);
  assert.equal((await admin('POST', '/api/files', Buffer.from('<html>'), 'application/octet-stream')).error, 'unsupported_type');
});

test('a backup restores into an empty app, and a broken one changes nothing', async (t) => {
  const first = await setup(t);
  await first.punch();
  await first.admin('POST', '/api/files', Buffer.from('%PDF-1.4 test'), 'application/octet-stream');
  const { status, ...backup } = await first.admin('GET', '/api/backup');
  assert.equal(status, 200);

  const second = await setup(t);
  const before = (await second.admin('GET', '/api/db/staff')).docs;
  const broken = { ...backup, docs: [...backup.docs, { col: 'settings', id: 'punch', data: { matchPercent: 1 } }] };
  assert.equal((await second.admin('POST', '/api/restore', broken)).error, 'bad_backup');
  assert.deepEqual((await second.admin('GET', '/api/db/staff')).docs, before);

  assert.equal((await second.admin('POST', '/api/restore', backup)).status, 200);
  assert.deepEqual((await second.admin('GET', '/api/db/staff')).docs, (await first.admin('GET', '/api/db/staff')).docs);
  assert.equal((await second.markOf('2026-12-25', first.id)).in, '09:05');
  assert.equal((await second.admin('GET', '/api/punches?date=2026-12-25')).punches.length, 1);
  assert.equal((await (await second.signIn('9000000001', '222222'))('GET', '/api/me')).id, first.id);
});

const putStaff = async (admin, id, change) => {
  const { data } = (await admin('GET', '/api/db/staff')).docs.find((d) => d.id === id);
  return admin('PUT', `/api/db/staff/${id}`, { ...data, ...change });
};

test('a branch admin sees and changes only their own branch, and never pay', async (t) => {
  const { admin, addStaff, signIn, id, markOf } = await setup(t);
  await addStaff({ name: 'Head', phone: '9000000005', pin: '555555', code: 'T5', access: 'branch', branch: 'Gaya' });
  const mina = await addStaff({ name: 'Mina', phone: '9000000006', code: 'T6', branch: 'Gaya', monthlySalary: 9000 });
  const head = await signIn('9000000005', '555555');
  const day = { date: '2026-12-24', month: '2026-12' };
  await admin('PUT', '/api/db/attendance/2026-12-24', { ...day, marks: { [id]: { s: 'P' }, [mina]: { s: 'A' } } });
  await admin('POST', '/api/db/staffNotes', { staffId: id, text: 'other branch' });

  const seen = (await head('GET', '/api/db/staff')).docs;
  assert.deepEqual(seen.map((d) => d.data.name).sort(), ['Head', 'Mina']);
  assert.ok(seen.every((d) => !('monthlySalary' in d.data)));
  assert.deepEqual((await head('GET', '/api/db/attendance')).docs[0].data.marks, { [mina]: { s: 'A' } });
  assert.deepEqual((await head('GET', '/api/db/staffNotes')).docs, []);

  assert.equal((await head('PATCH', '/api/db/attendance/2026-12-24', { marks: { [id]: { s: 'A' } } })).status, 403);
  assert.equal((await head('PUT', '/api/db/attendance/2026-12-24', { ...day, marks: { [mina]: { s: 'P' } } })).status, 200);
  assert.deepEqual([(await markOf('2026-12-24')).s, (await markOf('2026-12-24', mina)).s], ['P', 'P']);
  assert.equal((await head('POST', '/api/db/staffNotes', { staffId: id, text: 'x' })).status, 403);
  assert.equal((await head('POST', '/api/db/staffNotes', { staffId: mina, text: 'x' })).status, 200);
  assert.equal((await head('DELETE', '/api/db/attendance/2026-12-24')).status, 403);
  assert.equal((await head('PUT', `/api/db/staff/${mina}`, { name: 'M', code: 'T6' })).status, 403);
});

test('managers register faces in their reach, and an assistant manager only marks days besides', async (t) => {
  const { admin, addStaff, signIn, id } = await setup(t);
  await addStaff({ name: 'Boss', phone: '9000000004', pin: '444444', code: 'T4', access: 'manager' });
  await addStaff({ name: 'Head', phone: '9000000005', pin: '555555', code: 'T5', access: 'branch', branch: 'Gaya' });
  await addStaff({ name: 'Help', phone: '9000000006', pin: '666666', code: 'T6', access: 'assistant', branch: 'Gaya' });
  await addStaff({ name: 'Desk', phone: '9000000007', pin: '777777', code: 'T7', access: 'marker' });
  const mina = await addStaff({ name: 'Mina', phone: '9000000008', code: 'T8', branch: 'Gaya', monthlySalary: 9000 });
  const [boss, head, help, desk] = [await signIn('9000000004', '444444'), await signIn('9000000005', '555555'), await signIn('9000000006', '666666'), await signIn('9000000007', '777777')];
  const face = { consent: true, photos: ['m', 'm', 'm'] };

  for (const user of [boss, head, help]) assert.equal((await user('POST', `/api/faces/${mina}`, face)).status, 200);
  assert.equal((await boss('POST', `/api/faces/${id}`, { consent: true, photos: PHOTOS })).status, 200);
  for (const user of [head, help]) {
    assert.equal((await user('POST', `/api/faces/${id}`, face)).status, 404);
    assert.equal((await user('POST', `/api/face-links/${id}`, {})).status, 404);
    assert.equal((await user('DELETE', `/api/faces/${id}`)).status, 404);
    // Someone in another branch has this face. Their name stays private.
    assert.equal((await user('POST', `/api/faces/${mina}`, { consent: true, photos: PHOTOS })).name, 'someone else');
  }
  assert.equal((await desk('POST', `/api/faces/${mina}`, face)).status, 403);
  assert.equal((await desk('POST', `/api/face-links/${mina}`, {})).status, 403);

  const seen = (await help('GET', '/api/db/staff')).docs;
  assert.deepEqual(seen.map((d) => d.data.name).sort(), ['Head', 'Help', 'Mina']);
  assert.ok(seen.every((d) => !('monthlySalary' in d.data)));
  assert.deepEqual((await help('GET', '/api/db/leaveRequests')).docs, []);
  const day = { date: '2026-12-24', month: '2026-12' };
  await admin('PUT', '/api/db/attendance/2026-12-24', { ...day, marks: { [id]: { s: 'P' } } });
  assert.equal((await help('PUT', '/api/db/attendance/2026-12-24', { ...day, marks: { [mina]: { s: 'P' } } })).status, 200);
  assert.equal((await help('PATCH', '/api/db/attendance/2026-12-24', { marks: { [id]: { s: 'A' } } })).status, 403);
  assert.equal((await help('POST', '/api/db/staffNotes', { staffId: mina, text: 'x' })).status, 403);
});

test('only an admin can register two people who look alike, and each punches with their own face', async (t) => {
  const { admin, addStaff, signIn, punch, id, other } = await setup(t);
  await addStaff({ name: 'Mala', phone: '9000000005', pin: '555555', code: 'T5', access: 'manager' });
  const manager = await signIn('9000000005', '555555');
  const save = (as, over) => as('POST', `/api/faces/${other}`, { consent: true, photos: ['e', 'e', 'e'], ...over });

  const asked = await save(admin);
  assert.deepEqual([asked.error, asked.name, asked.mayConfirm, Math.floor(asked.percent)], ['face_already_used', 'Asha', true, 88]);
  const refused = await save(manager, { differentPeople: true });
  assert.deepEqual([refused.error, refused.mayConfirm, refused.percent], ['face_already_used', false, undefined]);
  assert.equal((await save(admin, { differentPeople: true })).status, 200);

  const { limit, faces } = await admin('GET', '/api/faces');
  assert.equal(limit, 80);
  assert.deepEqual(faces.map((f) => [f.id, f.near.id, Math.floor(f.near.percent)]).sort(), [[id, other, 88], [other, id, 88]].sort());
  assert.equal((await manager('GET', '/api/faces')).status, 403);

  const ravi = await signIn('9000000002', '333333');
  assert.equal((await punch({ front: 'a' }, ravi)).error, 'face_like_other');
  assert.equal((await punch({ front: 'e' }, ravi)).punch.kind, 'in');
  assert.equal((await punch({ front: 'e' })).error, 'face_like_other');
  assert.equal((await punch({ front: 'a' })).punch.kind, 'in');
});

test('a face registered before photos were kept gets its photo from the next punch, once', async (t) => {
  const { db, admin, punch, time, id } = await setup(t);
  const photo = async () => (await admin('GET', '/api/db/staff')).docs.find((d) => d.id === id).data.facePhoto;
  db.exec("DELETE FROM docs WHERE col = 'facePhotos'");
  assert.equal(await photo(), undefined);
  assert.equal((await punch({ front: 'z' })).error, 'face_mismatch');
  assert.equal(await photo(), undefined);
  await punch();
  const added = await photo();
  assert.match(added, /^fp_/);
  time.now += 9 * HOUR;
  assert.equal((await punch()).kind, 'out');
  assert.equal(await photo(), added);
});

test('a punch is refused when it is nearer to someone whose saved face is under the limit', async (t) => {
  const { admin, signIn, punch, other } = await setup(t);
  assert.equal((await admin('POST', `/api/faces/${other}`, { consent: true, photos: ['m', 'm', 'm'] })).status, 200);
  assert.equal((await punch({ front: 'n' })).error, 'face_like_other');
  assert.equal((await punch({ front: 'n' }, await signIn('9000000002', '333333'))).punch.kind, 'in');
});

test('the registered face and each punch keep a photo that only the right people see', async (t) => {
  const { base, admin, staff, punch, addStaff, signIn, markOf, id } = await setup(t);
  const person = async () => (await admin('GET', '/api/db/staff')).docs.find((d) => d.id === id).data;
  const see = async (as, photo) => (await as('GET', `/_blob/${photo}`)).status;
  const { facePhoto } = await person();
  assert.match(facePhoto, /^fp_/);

  await punch();
  const { photo } = (await markOf('2026-12-25')).inAt;
  assert.match(photo, /^pp_20261225_/);

  await addStaff({ name: 'Bina', phone: '9000000006', pin: '666666', code: 'T6', access: 'branch', branch: 'Patna' });
  await addStaff({ name: 'Mala', phone: '9000000005', pin: '555555', code: 'T5', access: 'manager' });
  await addStaff({ name: 'Anil', phone: '9000000007', pin: '777777', code: 'T7', access: 'accountant' });
  const [ravi, bina, mala, anil] = [await signIn('9000000002', '333333'), await signIn('9000000006', '666666'), await signIn('9000000005', '555555'), await signIn('9000000007', '777777')];
  for (const p of [facePhoto, photo]) {
    assert.deepEqual([await see(admin, p), await see(staff, p), await see(mala, p)], [200, 200, 200]);
    assert.deepEqual([await see(ravi, p), await see(bina, p), await see(anil, p)], [404, 404, 404]);
    assert.equal((await fetch(`${base}/_blob/${p}`)).status, 404);
    assert.equal((await mala('DELETE', `/api/files/${p}`)).status, 403);
  }
  assert.deepEqual((await mala('GET', '/api/db/facePhotos')).docs, []);

  // Saving the staff record does not copy the photo into it, and a new face replaces the old photo.
  await admin('PUT', `/api/db/staff/${id}`, await person());
  await admin('POST', `/api/faces/${id}`, { consent: true, photos: PHOTOS });
  const renewed = (await person()).facePhoto;
  assert.notEqual(renewed, facePhoto);
  assert.equal(await see(admin, facePhoto), 404);

  const backup = await admin('GET', '/api/backup');
  assert.deepEqual(backup.files.map((f) => f.id), [renewed]);
  assert.equal((await admin('POST', '/api/restore', backup)).status, 200);
  assert.deepEqual([await see(admin, renewed), await see(admin, photo)], [200, 200]);

  await admin('DELETE', `/api/faces/${id}`);
  assert.deepEqual([(await person()).hasFace, (await person()).facePhoto, await see(admin, renewed), await see(admin, photo)], [false, undefined, 404, 200]);
  assert.equal((await admin('GET', '/api/db/facePhotos')).docs.length, 0);
});

test('a face link registers one person, once, within a day', async (t) => {
  const { admin, addStaff, client, id, time } = await setup(t);
  const other = await addStaff({ name: 'Omi', phone: '9000000004', code: 'T4' });
  const visitor = client();
  const link = async (who = other) => (await admin('POST', `/api/face-links/${who}`, {})).code;
  const send = (code, letter = 'o') => visitor('POST', '/api/face-link', { code, consent: true, photos: [letter, letter, letter] });
  const hasFace = async () => (await admin('GET', '/api/db/staff')).docs.find((d) => d.id === other).data.hasFace;

  const first = await link();
  const code = await link();
  assert.equal((await send(first)).error, 'bad_face_link');
  assert.equal((await visitor('GET', `/api/face-link?code=${code}`)).name, 'Omi');
  assert.equal((await visitor('POST', '/api/face-link', { code, photos: ['o', 'o', 'o'] })).error, 'consent_needed');
  // A refused photo does not use the link up, and does not say whose face it is.
  await admin('POST', `/api/faces/${id}`, { consent: true, photos: PHOTOS });
  const refused = await send(code, 'a');
  assert.deepEqual([refused.error, refused.name], ['face_already_used', 'someone else']);
  assert.equal(await hasFace(), false);
  assert.equal((await send(code)).status, 200);
  assert.equal(await hasFace(), true);
  assert.equal((await send(code)).error, 'bad_face_link');

  const old = await link();
  time.now += 24 * HOUR + 1;
  assert.equal((await visitor('GET', `/api/face-link?code=${old}`)).error, 'bad_face_link');
  assert.equal((await visitor('GET', '/api/face-link')).error, 'bad_face_link');
});

test('an accountant reads pay but changes nothing, and an attendance manager only marks days', async (t) => {
  const { admin, addStaff, signIn, id } = await setup(t);
  await addStaff({ name: 'CA', phone: '9000000005', pin: '555555', code: 'T5', access: 'accountant' });
  await addStaff({ name: 'Desk', phone: '9000000006', pin: '666666', code: 'T6', access: 'marker' });
  await admin('POST', '/api/db/payments', { staffId: id, amount: 5 });
  await admin('POST', '/api/db/staffNotes', { staffId: id, text: 'private' });
  const [ca, desk] = [await signIn('9000000005', '555555'), await signIn('9000000006', '666666')];
  assert.equal((await ca('GET', '/api/db/payments')).docs.length, 1);
  assert.equal((await ca('GET', '/api/db/staffNotes')).docs.length, 0);
  const mark = { marks: { [id]: { s: 'P' } } };
  await admin('PUT', '/api/db/attendance/2026-12-24', { date: '2026-12-24', month: '2026-12', marks: {} });
  for (const [method, path, body] of [['POST', '/api/db/payments', { staffId: id }], ['PATCH', '/api/db/attendance/2026-12-24', mark], ['GET', '/api/backup'], ['GET', '/api/punches']]) {
    assert.equal((await ca(method, path, body)).status, 403, path);
  }
  assert.equal((await desk('PATCH', '/api/db/attendance/2026-12-24', mark)).status, 200);
  assert.equal((await desk('GET', '/api/db/payments')).docs.length, 0);
  assert.equal((await desk('GET', '/api/db/staffNotes')).docs.length, 0);
  assert.equal((await desk('PUT', '/api/db/leaveRequests/x', { employeeId: id, type: 'CL', from: '2026-12-28', to: '2026-12-28' })).status, 403);
});

test('leave that needs the admin cannot be approved by a manager', async (t) => {
  const { admin, addStaff, signIn, id } = await setup(t);
  await addStaff({ name: 'Boss', phone: '9000000004', pin: '555555', code: 'T4', access: 'manager' });
  await putStaff(admin, id, { approval: 'two' });
  const manager = await signIn('9000000004', '555555');
  const leave = { employeeId: id, type: 'CL', from: '2026-12-28', to: '2026-12-28', status: 'pending' };
  const { id: req } = await manager('POST', '/api/db/leaveRequests', leave);
  assert.equal((await manager('PATCH', `/api/db/leaveRequests/${req}`, { status: 'approved' })).error, 'admin_approval');
  assert.equal((await manager('POST', '/api/db/leaveRequests', { ...leave, status: 'approved' })).error, 'admin_approval');
  assert.equal((await manager('PATCH', `/api/db/leaveRequests/${req}`, { firstOk: { by: 'Boss' } })).status, 200);
  assert.equal((await admin('PATCH', `/api/db/leaveRequests/${req}`, { status: 'approved' })).status, 200);
});

test('each person can have their own punch checks', async (t) => {
  const { admin, staff, punch, id, time, markOf } = await setup(t);
  assert.equal((await putStaff(admin, id, { modes: { face: false, gps: false, qr: false } })).error, 'bad_modes');
  await putStaff(admin, id, { modes: { app: false } });
  assert.equal((await punch()).error, 'app_punch_off');
  assert.equal((await punch({ staffId: id, start: { staffId: id } }, admin)).kind, 'in');

  time.now += HOUR;
  await putStaff(admin, id, { modes: { anywhere: true } });
  const away = { lat: 26.5, lng: 84, accuracy: 10 };
  const out = await punch({ ...away, start: away });
  assert.deepEqual([out.kind, out.punch.place, out.punch.lat], ['out', 'Away from office', 26.5]);

  time.now += 24 * HOUR;
  await putStaff(admin, id, { modes: { face: false, gps: false, qr: true } });
  assert.equal((await staff('POST', '/api/punch/start', {})).error, 'no_office_qr');
  await admin('PATCH', '/api/db/offices/main', { qr: 'secret-code' });
  const go = async (qr) => staff('POST', '/api/punch/finish', { challengeId: (await staff('POST', '/api/punch/start', {})).challengeId, qr });
  assert.equal((await go('guess')).error, 'wrong_qr');
  assert.equal((await go('secret-code')).kind, 'in');
  assert.deepEqual([(await markOf('2026-12-26')).inAt.place, (await markOf('2026-12-26')).inAt.match], ['Main', null]);
  assert.deepEqual((await staff('GET', '/api/db/offices')).docs, []);
});

test('with device check on, a second phone waits for the admin', async (t) => {
  const { admin, staff, punch, signIn, id, time } = await setup(t);
  await admin('PUT', '/api/db/settings/punch', { matchPercent: 80, maxAccuracy: 100, headTurn: true, deviceCheck: true });
  assert.equal((await punch()).kind, 'in');
  time.now += HOUR;
  const second = await signIn('9000000001', '222222');
  assert.equal((await punch({}, second)).error, 'device_not_approved');
  const { data } = (await admin('GET', '/api/db/devices')).docs[0];
  assert.ok(data.pending.device && data.pending.device !== data.device);
  assert.deepEqual((await staff('GET', '/api/db/devices')).docs, []);
  await admin('PUT', `/api/db/devices/${id}`, { staffId: id, ...data.pending, pending: null });
  assert.equal((await punch({}, second)).kind, 'out');
  time.now += 24 * HOUR;
  assert.equal((await punch()).error, 'device_not_approved');
});

test('automatic rules turn late or short days into half days and absences', async (t) => {
  const { admin, punch, id, time, markOf } = await setup(t);
  await admin('PUT', '/api/db/settings/rules', { halfLate: 60, halfHours: 3, fullHours: 7 });
  time.now += 90 * 60e3; // 10:35 for a 09:00 shift
  await punch();
  assert.equal((await markOf('2026-12-25')).s, 'H');
  time.now += 2 * HOUR;
  await punch();
  assert.equal((await markOf('2026-12-25')).s, 'A');
  time.now = Date.parse('2026-12-26T03:30:00Z');
  await putStaff(admin, id, { auto: { fullHours: 0 } });
  await punch();
  time.now += 5 * HOUR;
  await punch();
  assert.equal((await markOf('2026-12-26')).s, 'P');
});

test('auto present skips week offs, and a cleared mark stays cleared', async (t) => {
  const { admin, id, other, markOf } = await setup(t);
  await putStaff(admin, id, { auto: { autoPresent: true } });
  await putStaff(admin, other, { auto: { autoPresent: true }, week: { 5: 'off' } }); // 25 December 2026 is a Friday
  assert.equal((await markOf('2026-12-25')).s, 'P');
  assert.equal(await markOf('2026-12-25', other), undefined);
  await admin('PATCH', '/api/db/attendance/2026-12-25', { marks: { [id]: null } });
  assert.equal(await markOf('2026-12-25'), undefined);
});

test('staff add their own expenses and visits, always as new ones', async (t) => {
  const { admin, staff, id, other, time } = await setup(t);
  await staff('POST', '/api/db/expenses', { staffId: other, status: 'paid', date: '2026-12-25', kind: 'Travel', amount: 120 });
  const [{ data: claim, id: claimId }] = (await admin('GET', '/api/db/expenses')).docs;
  assert.deepEqual([claim.staffId, claim.status, claim.amount], [id, 'pending', 120]);
  assert.equal((await staff('POST', '/api/db/expenses', { date: '2026-12-25', kind: 'Travel', amount: -5 })).status, 422);
  assert.equal((await staff('PATCH', `/api/db/expenses/${claimId}`, { status: 'approved' })).status, 403);

  const trip = { kind: 'trip', title: 'Client office', start: HERE };
  const { id: visit } = await staff('POST', '/api/db/visits', trip);
  assert.equal((await staff('POST', '/api/db/visits', trip)).error, 'visit_open');
  time.now += HOUR;
  assert.equal((await staff('POST', `/api/visits/${visit}/end`, { end: FAR, km: '' })).status, 200);
  const done = (await staff('GET', '/api/db/visits')).docs[0].data;
  assert.deepEqual([done.km, done.straightKm, done.endAt - done.startAt], [null, 0.11, HOUR]);
  assert.equal((await staff('POST', '/api/db/constructor', {})).status, 404);
});

test('the join link works only while it is on, and only leaves a request', async (t) => {
  const { admin, client, staff } = await setup(t);
  const visitor = client();
  const me = { code: 'ABC123', name: 'New Person', phone: '+91 98888 77777' };
  assert.equal((await visitor('POST', '/api/join', me)).status, 404);
  await admin('PUT', '/api/db/settings/join', { on: true, code: 'ABC123' });
  assert.equal((await visitor('GET', '/api/join?code=ABC123')).company, 'Triveni Dsc & etender Service Private Limited');
  assert.equal((await visitor('POST', '/api/join', { ...me, code: 'nope' })).status, 404);
  assert.equal((await visitor('POST', '/api/join', me)).status, 200);
  assert.equal((await visitor('POST', '/api/join', me)).status, 200);
  const asked = (await admin('GET', '/api/db/joinRequests')).docs;
  assert.deepEqual(asked.map((d) => d.data.phone), ['9888877777']);
  assert.equal((await admin('GET', '/api/db/staff')).docs.length, 2);
  assert.deepEqual((await staff('GET', '/api/db/joinRequests')).docs, []);
});

test('photos open for the person and the office, and hidden attendance keeps only the current day', async (t) => {
  const { admin, staff, signIn, id, other } = await setup(t);
  const { id: photo } = await admin('POST', '/api/files', Buffer.from([0xff, 0xd8, 0xff, 0]), 'application/octet-stream');
  await putStaff(admin, id, { photo, viewAtt: false });
  assert.equal((await staff('GET', `/_blob/${photo}`)).status, 200);
  const ravi = await signIn('9000000002', '333333');
  assert.equal((await ravi('GET', `/_blob/${photo}`)).status, 404);
  for (const date of ['2026-12-20', '2026-12-25']) await admin('PUT', `/api/db/attendance/${date}`, { date, month: '2026-12', marks: { [id]: { s: 'P' }, [other]: { s: 'P' } } });
  assert.deepEqual((await staff('GET', '/api/db/attendance')).docs.map((d) => d.id), ['2026-12-25']);
  assert.equal((await ravi('GET', '/api/db/attendance')).docs.length, 2);
});
