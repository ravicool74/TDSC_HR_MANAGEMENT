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

const weekday = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();
/** Whether this is the person's weekly day off. Sunday, unless they have their own week. */
const isWeekOff = (staff, date) => (staff?.week ? staff.week[weekday(date)] === 'off' : weekday(date) === 0);

function shiftFor(store, staffId, date) {
  const shifts = store.list('shifts');
  const byId = (id) => shifts.find((s) => s.id === id);
  const staff = store.get('staff', staffId);
  const found =
    byId(store.get('roster', date)?.map?.[staffId]) || byId(staff?.week?.[weekday(date)]) || byId(staff?.shiftId) || shifts[0];
  return found ? { id: found.id, ...found.data } : DEFAULT_SHIFT;
}

/** Minutes late, or 0 while still inside the grace time. */
function lateBy(store, staffId, shift, clock) {
  const start = minutes(shift.start);
  let end = minutes(shift.end);
  if (end <= start) end += 1440;
  let at = minutes(clock);
  if (end > 1440 && at <= end - 1440 + 180) at += 1440;
  const set = (v) => v !== '' && v != null;
  const grace = Number([store.get('staff', staffId)?.penalty?.lateGrace, shift.grace, store.get('settings', 'rules')?.lateGrace].find(set) ?? DEFAULT_LATE_GRACE) || 0;
  return at - start > grace ? at - start : 0;
}

/** The company's automatic rules, with this person's own values on top. */
function autoRules(store, staffId) {
  const { autoPresent, halfLate, halfHours, fullHours } = store.get('settings', 'rules') || {};
  return { autoPresent, halfLate, halfHours, fullHours, ...store.get('staff', staffId)?.auto };
}

/** Unpaid minutes in a shift: its own break, plus any unpaid breaks from Settings. */
function breakMinutes(store, shift) {
  const extra = (store.get('settings', 'rules')?.breaks || []).filter((b) => !b.paid && (!b.shift || b.shift === shift.id));
  return (Number(shift.break) || 0) + extra.reduce((a, b) => a + (Number(b.min) || 0), 0);
}

/** The status a day gets from its punches. */
function statusFor(store, staffId, date, mark) {
  const shift = shiftFor(store, staffId, date);
  const rules = autoRules(store, staffId);
  const late = lateBy(store, staffId, shift, mark.in);
  let status = late ? 'LT' : 'P';
  if (late && rules.halfLate > 0 && late >= rules.halfLate) status = 'H';
  if (mark.out) {
    let span = minutes(mark.out) - minutes(mark.in);
    if (span < 0) span += 1440;
    const hours = Math.max(0, span - breakMinutes(store, shift)) / 60;
    if (rules.halfHours > 0 && hours < rules.halfHours) status = 'A';
    else if (rules.fullHours > 0 && hours < rules.fullHours) status = 'H';
  }
  return { status, late: late > 0 };
}

/** Marks today present for everyone whose attendance does not wait for a punch. Returns who was marked. */
function markAutoPresent(store, now, done) {
  const date = istDate(now);
  if (store.get('leaveHolidays', date)) return;
  const day = store.get('attendance', date) || { date, month: date.slice(0, 7), marks: {} };
  const marks = {};
  for (const { id, data } of store.list('staff')) {
    // Once a day each, so a mark that the office clears stays cleared.
    if (done.has(`${date} ${id}`) || data.active === false || data.officeUser || day.marks[id] || (data.joinDate && data.joinDate > date)) continue;
    if (!autoRules(store, id).autoPresent || isWeekOff(data, date)) continue;
    done.add(`${date} ${id}`);
    marks[id] = { s: 'P', src: 'auto' };
  }
  if (Object.keys(marks).length) store.set('attendance', date, { ...day, marks: { ...day.marks, ...marks } });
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
  } else {
    mark.out = clock;
    mark.outAt = proof;
  }
  const { status, late } = statusFor(store, staffId, date, mark);
  // A punch-out only lowers the day; what the office marked by hand stays otherwise.
  if (kind === 'in' || !mark.s || status === 'A' || (status === 'H' && mark.s !== 'A')) mark.s = status;
  store.set('attendance', date, { ...day, marks: { ...day.marks, [staffId]: mark } });
  return { date, kind, clock, late: kind === 'in' && late };
}

module.exports = { istDate, isDate, dayRange, isWeekOff, shiftFor, nextPunch, applyPunch, markAutoPresent };
