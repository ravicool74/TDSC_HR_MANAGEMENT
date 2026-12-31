'use strict';

const { isDate, istDate } = require('./attendance');
const { isMap } = require('./store');

/** The details people may fill in for themselves. Pay, joining and leaving dates stay with the admin. */
const FIELDS = {
  father: null, dob: null, gender: null, marital: null, blood: null, email: /^\S+@\S+\.\S+$/, address: null, permAddress: null,
  emName: null, emRel: null, emergency: /^(\+?91)?\d{10}$/, emAddr: null,
  aadhaar4: /^\d{4}$/, pan: /^[A-Z]{5}\d{4}[A-Z]$/, voter: null, dl: null, uan: /^\d{12}$/, esicNo: /^\d{10}(\d{7})?$/,
  holder: null, bank: null, account: /^\d{6,18}$/, ifsc: /^[A-Z]{4}0[A-Z0-9]{6}$/, upi: null,
};
const NO_SPACES = new Set(['emergency', 'aadhaar4', 'pan', 'uan', 'esicNo', 'account', 'ifsc']);
const MAX_DOCS = 15;
const EDITABLE = new Set(['draft', 'returned']);

/**
 * Employees fill in their own details and documents, the branch manager verifies them, and the admin approves them.
 * Only then do they reach the staff record, and from then on only the admin can change them.
 */
function profileRoutes({ route, store, db, storage, fileType, branchOf, now, HttpError, EVERYONE }) {
  const refuse = (status, code, extra) => {
    throw new HttpError(status, code, extra);
  };
  const text = (v, max) => String(v ?? '').trim().slice(0, max);
  const profileOf = (id) => store.get('profiles', id);
  const mayFill = (person) => !person.officeUser && (person.selfFill ?? store.get('settings', 'profile')?.all) === true;

  function log(profile, user, action, note = '') {
    const entry = { at: new Date(now()).toISOString(), by: user.name, role: user.role, action, ...(note && { note }) };
    return [...(profile.history || []), entry].slice(-50);
  }
  function save(id, profile) {
    store.set('profiles', id, profile);
    return {};
  }
  /** The signed-in person's own form, if it is theirs to change now. */
  function editable(user) {
    const person = store.get('staff', user.id);
    if (!person) refuse(403, 'not_allowed');
    const profile = profileOf(user.id) || { staffId: user.id, status: 'draft', values: {}, docs: [], history: [] };
    if (!EDITABLE.has(profile.status)) refuse(409, 'profile_locked');
    if (!mayFill(person)) refuse(403, 'profile_not_allowed');
    return profile;
  }
  function clean(values) {
    if (!isMap(values)) refuse(422, 'invalid_record');
    const out = {};
    for (const [key, pattern] of Object.entries(FIELDS)) {
      let value = text(values[key], 200);
      if (NO_SPACES.has(key)) value = value.replace(/[\s-]/g, '').toUpperCase();
      if (!value) continue;
      if ((pattern && !pattern.test(value)) || (key === 'dob' && !isDate(value))) refuse(422, 'bad_field', { field: key });
      out[key] = value;
    }
    return out;
  }
  async function dropFile(id) {
    await storage.loadFiles(id);
    db.prepare('DELETE FROM blobs WHERE id = ?').run(id);
  }
  const inUse = (assetId) => store.list('staffDocs').some((d) => d.data.assetId === assetId);

  route('POST', /^\/api\/profile\/allow$/, ['admin'], ({ body }) => {
    if (typeof body.on !== 'boolean') refuse(422, 'invalid_record');
    if (body.staffId === undefined) {
      store.set('settings', 'profile', { all: body.on });
      for (const { id, data: { selfFill, ...person } } of store.list('staff')) if (selfFill !== undefined) store.set('staff', id, person);
      return {};
    }
    const person = store.get('staff', String(body.staffId));
    if (!person || person.officeUser) refuse(404, 'not_found');
    store.set('staff', String(body.staffId), { ...person, selfFill: body.on });
    return {};
  });

  route('GET', /^\/api\/profile$/, EVERYONE, ({ user }) => {
    const person = store.get('staff', user.id);
    if (!person) return { allowed: false, profile: null, info: {}, fields: [] };
    const info = Object.fromEntries(Object.entries(person.info || {}).filter(([k]) => k in FIELDS));
    return { allowed: mayFill(person), profile: profileOf(user.id), info, fields: Object.keys(FIELDS) };
  });
  route('PUT', /^\/api\/profile$/, EVERYONE, ({ user, body }) => {
    const profile = editable(user);
    return save(user.id, { ...profile, values: clean(body.values) });
  });
  route('POST', /^\/api\/profile\/files$/, EVERYONE, ({ user, file, query }) => {
    const profile = editable(user);
    if (profile.docs.length >= MAX_DOCS) refuse(409, 'too_many_files');
    const type = fileType(file);
    if (!type) refuse(422, 'unsupported_type');
    const id = store.newId();
    db.prepare('INSERT INTO blobs VALUES (?, ?, ?)').run(id, type, file);
    const kind = text(query.get('kind'), 60) || 'Other';
    const doc = { id, kind, title: text(query.get('title'), 80) || kind, fileName: text(query.get('name'), 120), size: file.length, uploadedOn: istDate(now()) };
    return save(user.id, { ...profile, docs: [...profile.docs, doc] });
  });
  route('DELETE', /^\/api\/profile\/files\/(\w+)$/, EVERYONE, async ({ user, params: [id] }) => {
    if (!editable(user).docs.some((d) => d.id === id)) refuse(404, 'not_found');
    // An approved copy may still use the file. It goes when the admin approves the new version.
    if (!inUse(id)) await dropFile(id);
    const profile = editable(user);
    return save(user.id, { ...profile, docs: profile.docs.filter((d) => d.id !== id) });
  });
  route('POST', /^\/api\/profile\/submit$/, EVERYONE, ({ user, body }) => {
    const profile = editable(user);
    const values = clean(body.values);
    if (!Object.keys(values).length && !profile.docs.length) refuse(422, 'profile_empty');
    return save(user.id, { ...profile, values, status: 'submitted', note: '', submittedAt: new Date(now()).toISOString(), history: log(profile, user, 'submitted') });
  });

  /** Someone else's form, for the people who check it. Nobody checks their own. */
  function toCheck(user, id, statuses) {
    const profile = profileOf(id);
    const person = store.get('staff', id);
    if (!profile || !person) refuse(404, 'not_found');
    if (user.id === id) refuse(403, 'own_profile');
    if (user.role !== 'admin' && branchOf(id) !== (user.data.branch || '')) refuse(403, 'not_allowed');
    if (!statuses.includes(profile.status)) refuse(409, 'profile_changed');
    return { profile, person };
  }
  route('POST', /^\/api\/profile\/([\w-]+)\/verify$/, ['admin', 'branch'], ({ user, params: [id] }) => {
    const { profile } = toCheck(user, id, ['submitted']);
    return save(id, { ...profile, status: 'verified', history: log(profile, user, 'verified') });
  });
  route('POST', /^\/api\/profile\/([\w-]+)\/return$/, ['admin', 'branch'], ({ user, params: [id], body }) => {
    const { profile, person } = toCheck(user, id, user.role === 'admin' ? ['submitted', 'verified', 'approved'] : ['submitted']);
    const note = text(body.note, 300);
    if (!note) refuse(422, 'note_needed');
    // Sending it back is pointless if the person may not change it.
    if (user.role === 'admin' && !mayFill(person)) store.set('staff', id, { ...person, selfFill: true });
    return save(id, { ...profile, status: 'returned', note, history: log(profile, user, 'returned', note) });
  });
  route('POST', /^\/api\/profile\/([\w-]+)\/approve$/, ['admin'], async ({ user, params: [id] }) => {
    const kept = new Set(toCheck(user, id, ['verified']).profile.docs.map((d) => d.id));
    const replaced = store.list('staffDocs').filter((d) => d.data.staffId === id && d.data.fromProfile && !kept.has(d.data.assetId));
    for (const { data } of replaced) await storage.loadFiles(data.assetId);
    const { profile, person } = toCheck(user, id, ['verified']);
    for (const doc of replaced) {
      store.remove('staffDocs', doc.id);
      db.prepare('DELETE FROM blobs WHERE id = ?').run(doc.data.assetId);
    }
    for (const { id: assetId, ...doc } of profile.docs) {
      store.set('staffDocs', assetId, { expires: '', ...doc, staffId: id, assetId, fromProfile: true, locked: true });
    }
    store.set('staff', id, { ...person, info: { ...person.info, ...profile.values } });
    return save(id, { ...profile, status: 'approved', note: '', approvedAt: new Date(now()).toISOString(), history: log(profile, user, 'approved') });
  });
}

module.exports = { profileRoutes };
