'use strict';

const { isDate } = require('./attendance');
const { isPoint } = require('./geo');
const { isMap } = require('./store');

const COLLECTIONS = [
  'staff', 'attendance', 'shifts', 'roster', 'settings', 'offices',
  'leaveRequests', 'leaveOpening', 'leaveHolidays', 'leaveTypes',
  'payExtras', 'payroll', 'payments', 'staffDocs', 'reviews', 'staffNotes',
  'announcements', 'expenses', 'visits', 'devices', 'joinRequests', 'profiles', 'facePhotos',
];
const PROFILE_STATUSES = new Set(['draft', 'submitted', 'verified', 'returned', 'approved']);
const MANAGER_WRITES = new Set(['attendance', 'leaveRequests', 'staffDocs', 'reviews', 'staffNotes']);
const MANAGER_HIDDEN = new Set(['payExtras', 'payroll', 'payments', 'expenses', 'devices', 'joinRequests']);
const PAY_FIELDS = [
  'monthlySalary', 'payRate', 'payType', 'breakup', 'sheet', 'info', 'pf', 'esi', 'pt',
  'lwf', 'addPay', 'addCut', 'payHistory', 'verify', 'custom',
];
// People who mark attendance and approve nothing.
const ATTENDANCE_ONLY = new Set(['marker', 'assistant']);
const MARKER_READS = new Set(['staff', 'attendance', 'shifts', 'roster', 'settings', 'leaveTypes', 'leaveHolidays', 'announcements']);
// Accountants read everything about pay and attendance, and change nothing.
const ACCOUNTANT_HIDDEN = new Set(['staffDocs', 'reviews', 'staffNotes', 'devices', 'joinRequests', 'offices']);
/** The field that says whose record it is. */
const OWNER = {
  leaveRequests: 'employeeId', leaveOpening: 'employeeId', payExtras: 'staffId', payroll: 'staffId', payments: 'staffId',
  staffDocs: 'staffId', reviews: 'staffId', staffNotes: 'staffId', expenses: 'staffId', visits: 'staffId', devices: 'staffId',
  profiles: 'staffId',
};
// What a staff member may read. `true` is everyone's; otherwise the field that must hold their own ID.
const STAFF_READS = {
  leaveTypes: true, leaveHolidays: true, shifts: true, settings: true,
  leaveRequests: 'employeeId', leaveOpening: 'employeeId', payroll: 'staffId', payments: 'staffId',
  expenses: 'staffId', visits: 'staffId',
};
const OWN_ENTRY = { attendance: 'marks', roster: 'map' };

const STATUSES = new Set(['P', 'A', 'H', 'LT', 'L', 'WO', 'HL']);
const LEAVE_TYPES = new Set(['CL', 'SL', 'PL', 'LWP']);
const ACCESS = new Set(['staff', 'marker', 'assistant', 'manager', 'branch', 'accountant', 'admin']);
const APPROVALS = new Set(['any', 'admin', 'two']);
const EXPENSE_STATUSES = new Set(['pending', 'approved', 'rejected', 'paid']);
const DEFAULT_MODES = { app: true, face: true, qr: false, gps: true, anywhere: false };
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const DEFAULT_PUNCH_RULES = { matchPercent: 80, maxAccuracy: 100, headTurn: true, deviceCheck: false };

const COMPANY = 'Triveni Dsc & etender Service Private Limited';
/** The company's name for people outside. The old short name in Settings does not count. */
const companyName = (saved) => (!saved?.trim() || /^tdsc$/i.test(saved.trim()) ? COMPANY : saved.trim());

const between = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const label = (v, max) => typeof v === 'string' && v.trim() !== '' && v.length <= max;

/** Branch managers and their assistants only deal with people of their own branch. */
const ownBranchOnly = (user) => user.role === 'branch' || user.role === 'assistant';

function canWrite(user, col) {
  // Employee data moves only through its own steps, and a face photo only together with the face.
  if (col === 'profiles' || col === 'facePhotos') return false;
  if (user.role === 'admin') return true;
  if (user.role === 'manager' || user.role === 'branch') return MANAGER_WRITES.has(col);
  return ATTENDANCE_ONLY.has(user.role) && col === 'attendance';
}

const withoutPay = ({ id, data }) => ({ id, data: Object.fromEntries(Object.entries(data).filter(([k]) => !PAY_FIELDS.includes(k))) });
const forBranch = (branch, col, docs, branchOf) => {
  if (col === 'staff' || col === 'offices') return docs.filter((d) => (d.data.branch || '') === branch);
  if (col === 'announcements') return docs.filter((d) => !d.data.branch || d.data.branch === branch);
  if (OWN_ENTRY[col]) {
    const field = OWN_ENTRY[col];
    return docs.map(({ id, data }) => ({ id, data: { ...data, [field]: Object.fromEntries(Object.entries(data[field] || {}).filter(([who]) => branchOf(who) === branch)) } }));
  }
  return OWNER[col] ? docs.filter((d) => branchOf(d.data[OWNER[col]]) === branch) : docs;
};

/** Everyone sees their own form. A branch manager sees the branch's forms, and what is in them only while checking. */
function visibleProfiles(user, docs, branchOf) {
  const own = docs.filter((d) => d.id === user.id);
  if (user.role !== 'branch') return own;
  const branch = forBranch(user.data.branch || '', 'profiles', docs.filter((d) => d.id !== user.id), branchOf);
  return [...own, ...branch.map(({ id, data }) => ({ id, data: ['submitted', 'verified'].includes(data.status) ? data : { ...data, values: {}, docs: [] } }))];
}

/** The records of a collection that this person may see, cut down to what they may see of each. */
function visible(user, col, docs, { branchOf = () => '', since = '' } = {}) {
  if (user.role === 'admin') return docs;
  if (col === 'facePhotos') return [];
  if (col === 'profiles') return visibleProfiles(user, docs, branchOf);
  if (user.role === 'accountant') return ACCOUNTANT_HIDDEN.has(col) ? [] : docs;
  if (user.role !== 'staff') {
    if (MANAGER_HIDDEN.has(col) || (ATTENDANCE_ONLY.has(user.role) && !MARKER_READS.has(col))) return [];
    const mine = ownBranchOnly(user) ? forBranch(user.data.branch || '', col, docs, branchOf) : docs;
    return col === 'staff' ? mine.map(withoutPay) : mine;
  }
  if (col === 'announcements') return forBranch(user.data.branch || '', col, docs, branchOf);
  // Someone who may not look back still needs the current day to punch in and out.
  if (col === 'attendance' && user.data.viewAtt === false) docs = docs.filter((d) => d.id >= since);
  if (col === 'staff') return docs.filter((d) => d.id === user.id);
  if (OWN_ENTRY[col]) {
    const field = OWN_ENTRY[col];
    return docs.map(({ id, data }) => {
      const own = data[field]?.[user.id];
      return { id, data: { ...data, [field]: own ? { [user.id]: own } : {} } };
    });
  }
  const rule = STAFF_READS[col];
  if (!rule) return [];
  return rule === true ? docs : docs.filter((d) => d.data[rule] === user.id);
}

const validMark = (m) =>
  isMap(m) && STATUSES.has(m.s) && (m.lt == null || LEAVE_TYPES.has(m.lt)) && [m.in, m.out].every((t) => t == null || t === '' || CLOCK.test(t));

/** Says what is wrong with a record, or returns null when it can be saved. */
function problem(col, id, data) {
  if (!/^[\w-]{1,120}$/.test(id) || JSON.stringify(data).length > 200_000) return 'invalid_record';
  if (col === 'attendance' || col === 'roster') {
    const entries = data[OWN_ENTRY[col]];
    if (!isDate(id) || data.date !== id || data.month !== id.slice(0, 7) || !isMap(entries)) return 'invalid_record';
    if (col === 'attendance' && !Object.values(entries).every(validMark)) return 'invalid_record';
  }
  if (col === 'leaveHolidays' && !isDate(id)) return 'invalid_record';
  if (col === 'leaveRequests' && !(LEAVE_TYPES.has(data.type) && isDate(data.from) && isDate(data.to))) return 'invalid_record';
  if (col === 'shifts' && !(CLOCK.test(data.start) && CLOCK.test(data.end))) return 'invalid_record';
  if (col === 'staff' && !(label(data.name, 80) && label(data.code, 20) && ACCESS.has(data.access || 'staff') && APPROVALS.has(data.approval || 'any'))) return 'invalid_record';
  if (col === 'staff' && data.modes) {
    const m = isMap(data.modes) ? { ...DEFAULT_MODES, ...data.modes } : {};
    if (!Object.values(m).every((v) => typeof v === 'boolean') || !(m.face || m.qr || m.gps)) return 'bad_modes';
  }
  if (col === 'announcements' && !(label(data.title, 120) && typeof data.text === 'string' && data.text.length <= 3000)) return 'invalid_record';
  if (col === 'expenses' && !(isDate(data.date) && between(data.amount, 1, 1e7) && EXPENSE_STATUSES.has(data.status) && label(data.kind, 60))) return 'invalid_record';
  if (col === 'visits' && !(isDate(data.date) && ['meeting', 'trip'].includes(data.kind) && label(data.title, 120))) return 'invalid_record';
  if (col === 'profiles' && !(data.staffId === id && PROFILE_STATUSES.has(data.status) && isMap(data.values) && Array.isArray(data.docs))) return 'invalid_record';
  if (col === 'offices') {
    if (!label(data.name, 80) || !label(data.address, 400)) return 'name_and_address_needed';
    if (typeof data.branch !== 'string' || !isPoint(data)) return 'bad_location';
    if (!between(data.radius, 10, 5000)) return 'bad_radius';
  }
  if (col === 'settings' && id === 'punch') {
    if (!between(data.matchPercent, 60, 99)) return 'bad_match_percent';
    if (!between(data.maxAccuracy, 10, 1000)) return 'bad_accuracy';
    if (typeof data.headTurn !== 'boolean' || !['boolean', 'undefined'].includes(typeof data.deviceCheck)) return 'invalid_record';
  }
  return null;
}

module.exports = {
  companyName, ownBranchOnly, COLLECTIONS, DEFAULT_MODES, DEFAULT_PUNCH_RULES, LEAVE_TYPES, OWNER, canWrite, visible, problem };
