'use strict';

// Shift and lateness rules. These mirror X.shiftOf, X.dayWork and openShiftDate in public/hr-extras.js.

const IST_MS = 5.5 * 3600 * 1000;
const DAY_MS = 24 * 3600 * 1000;
const DEFAULT_SHIFT = { name: 'General', start: '09:00', end: '18:00', break: 60, grace: '' };
const DEFAULT_LATE_GRACE = 10;

const istDate = (ms) => new Date(ms + IST_MS).toISOString().slice(0, 10);
const istClock = (ms) => new Date(ms + IST_MS).toISOString().slice(11, 16);
const minutes = (hm) => {
  const [h, m] = String(hm).split(':').map(Number);
  return h * 60 + m;
};

function isDate(date) {
  const at = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T00:00:00Z`) : NaN;
  return !Number.isNaN(at) && new Date(at).toISOString().startsWith(date);
}

/** Start and end of an Indian calendar day, as UTC milliseconds. */
function dayRange(date) {
  const start = Date.parse(`${date}T00:00:00Z`) - IST_MS;
  return [start, start + DAY_MS];
}

function shiftFor(store, staffId, date) {
  const shifts = store.list('shifts');
  const byId = (id) => shifts.find((s) => s.id === id)?.data;
  return (
    byId(store.get('roster', date)?.map?.[staffId]) || byId(store.get('staff', staffId)?.shiftId) || shifts[0]?.data || DEFAULT_SHIFT
  );
}

function isLate(store, shift, clock) {
  const start = minutes(shift.start);
  let end = minutes(shift.end);
  if (end <= start) end += 1440;
  let at = minutes(clock);
  if (end > 1440 && at <= end - 1440 + 180) at += 1440;
  const own = shift.grace !== '' && shift.grace != null;
  const grace = Number(own ? shift.grace : store.get('settings', 'rules')?.lateGrace ?? DEFAULT_LATE_GRACE) || 0;
  return at - start > grace;
}

const markOn = (store, staffId, date) => store.get('attendance', date)?.marks?.[staffId];

/** The day a punch belongs to, and whether it is the "in", the "out", or one too many. */
function nextPunch(store, staffId, now) {
  const today = istDate(now);
  const yesterday = istDate(now - DAY_MS);
  const before = markOn(store, staffId, yesterday);
  const night = shiftFor(store, staffId, yesterday);
  const openNight =
    before?.in && !before.out && minutes(night.end) <= minutes(night.start) && !markOn(store, staffId, today)?.in;
  const date = openNight ? yesterday : today;
  const mark = markOn(store, staffId, date);
  return { date, kind: !mark?.in ? 'in' : !mark.out ? 'out' : null };
}

/** Writes an accepted punch into the attendance register that salary is worked out from. */
function applyPunch(store, staffId, { date, kind }, now, proof) {
  const clock = istClock(now);
  const day = store.get('attendance', date) || { date, month: date.slice(0, 7), marks: {} };
  const mark = { ...day.marks[staffId], src: 'face' };
  if (kind === 'in') {
    mark.in = clock;
    mark.inAt = proof;
    mark.s = isLate(store, shiftFor(store, staffId, date), clock) ? 'LT' : 'P';
  } else {
    mark.out = clock;
    mark.outAt = proof;
    mark.s ||= 'P';
  }
  store.set('attendance', date, { ...day, marks: { ...day.marks, [staffId]: mark } });
  return { date, kind, clock, late: kind === 'in' && mark.s === 'LT' };
}

module.exports = { istDate, isDate, dayRange, shiftFor, isLate, nextPunch, applyPunch };
