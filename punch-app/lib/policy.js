'use strict';

const { isDate } = require('./attendance');
const { isPoint } = require('./geo');
const { isMap } = require('./store');

const COLLECTIONS = [
  'staff', 'attendance', 'shifts', 'roster', 'settings', 'offices',
  'leaveRequests', 'leaveOpening', 'leaveHolidays', 'leaveTypes',
  'payExtras', 'payroll', 'payments', 'staffDocs', 'reviews', 'staffNotes',
];
const MANAGER_WRITES = new Set(['attendance', 'leaveRequests', 'staffDocs', 'reviews', 'staffNotes']);
const MANAGER_HIDDEN = new Set(['payExtras', 'payroll', 'payments']);
const PAY_FIELDS = ['monthlySalary', 'payRate', 'payType', 'breakup', 'sheet', 'info', 'pf', 'esi', 'pt'];
// What a staff member may read. `true` is everyone's; otherwise the field that must hold their own ID.
const STAFF_READS = {
  leaveTypes: true, leaveHolidays: true, shifts: true, settings: true,
  leaveRequests: 'employeeId', leaveOpening: 'employeeId', payroll: 'staffId', payments: 'staffId',
};
const OWN_ENTRY = { attendance: 'marks', roster: 'map' };

const STATUSES = new Set(['P', 'A', 'H', 'LT', 'L', 'WO', 'HL']);
const LEAVE_TYPES = new Set(['CL', 'SL', 'PL', 'LWP']);
const ACCESS = new Set(['staff', 'manager', 'admin']);
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const DEFAULT_PUNCH_RULES = { matchPercent: 80, maxAccuracy: 100, headTurn: true };

const between = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const label = (v, max) => typeof v === 'string' && v.trim() !== '' && v.length <= max;

const canWrite = (user, col) => user.role === 'admin' || (user.role === 'manager' && MANAGER_WRITES.has(col));

/** The records of a collection that this person may see, cut down to what they may see of each. */
function visible(user, col, docs) {
  if (user.role === 'admin') return docs;
  if (user.role === 'manager') {
    if (MANAGER_HIDDEN.has(col)) return [];
    if (col !== 'staff') return docs;
    return docs.map(({ id, data }) => ({ id, data: Object.fromEntries(Object.entries(data).filter(([k]) => !PAY_FIELDS.includes(k))) }));
  }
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
  if (col === 'staff' && !(label(data.name, 80) && label(data.code, 20) && ACCESS.has(data.access || 'staff'))) return 'invalid_record';
  if (col === 'offices') {
    if (!label(data.name, 80) || !label(data.address, 400)) return 'name_and_address_needed';
    if (typeof data.branch !== 'string' || !isPoint(data)) return 'bad_location';
    if (!between(data.radius, 10, 5000)) return 'bad_radius';
  }
  if (col === 'settings' && id === 'punch') {
    if (!between(data.matchPercent, 60, 99)) return 'bad_match_percent';
    if (!between(data.maxAccuracy, 10, 1000)) return 'bad_accuracy';
    if (typeof data.headTurn !== 'boolean') return 'invalid_record';
  }
  return null;
}

module.exports = { COLLECTIONS, DEFAULT_PUNCH_RULES, LEAVE_TYPES, canWrite, visible, problem };
