// Face and location punching, face registration, the punch log, and their settings.
import { openCamera, readLocation, takePhoto, wait } from './device.js';

const { api, db, refresh, downloads } = window.tdscHost;
const $ = (id) => document.getElementById(id);
const box = $('punchBox');
const IST = 'Asia/Kolkata';
const PUNCH_RULES = { matchPercent: 80, maxAccuracy: 100, headTurn: true };

/** Builds an element. Strings always go in as text, never as HTML. */
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key in el) el[key] = value;
    else el.setAttribute(key, value);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

const metres = (m) => (m < 1000 ? `${Math.round(m)} metres` : `${(m / 1000).toFixed(1)} km`);
// Rounded down, so a refused 79.6% never shows as 80%.
const percent = (p) => `${Math.floor(p)}%`;
const coord = (v) => v.toFixed(6);
const clock = (ms) => new Date(ms).toLocaleTimeString('en-IN', { timeZone: IST, hour: 'numeric', minute: '2-digit' });
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: IST });
const mapLink = (p) => `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`;

const MESSAGES = {
  no_office: 'The punch-in location for this branch is not set. Ask your admin to set it in Settings.',
  no_saved_face: 'This face is not registered yet. Ask your admin to register it from the Staff list.',
  just_punched: 'A punch was saved less than a minute ago. Wait a minute, then try again.',
  day_complete: 'Punch in and punch out are both done for today.',
  too_many_attempts: 'Too many tries. Wait 10 minutes, then try again.',
  challenge_expired: 'That took too long. Start again.',
  location_missing: 'No location was found. Turn on GPS and try again.',
  gps_denied: 'Location is blocked. Allow Location for this site in your browser settings, then try again.',
  gps_unavailable: 'No location was found. Turn on GPS and move near a window or outside.',
  camera_denied: 'The camera is blocked. Allow Camera for this site in your browser settings, then try again.',
  camera_unavailable: 'The camera did not open. Close any other app that is using it.',
  no_face: 'No face was seen. Stand in good light and keep your face inside the oval.',
  many_faces: 'More than one face was seen. Stand alone in front of the camera.',
  face_too_small: 'Hold the phone a little closer to your face.',
  look_straight: 'Look straight at the camera for the first photo.',
  no_head_turn: 'The head turn was not clear. Turn a little further towards the arrow.',
  photos_differ: 'The three photos did not match each other. Take them again in good light.',
  bad_photo: 'The photo did not come out. Try again.',
  consent_needed: 'Tick the box to confirm the employee has agreed.',
  name_and_address_needed: 'Fill in the place name and address.',
  bad_location: 'Check the latitude and longitude.',
  bad_radius: 'The distance must be between 10 and 5000 metres.',
  bad_match_percent: 'The face match must be between 60 and 99.',
  bad_accuracy: 'The GPS error limit must be between 10 and 1000 metres.',
  address_lookup_failed: 'The address could not be found. Type it in instead.',
  bad_backup: 'That file is not a complete backup of this app. Nothing was changed.',
  too_big: 'That file is too big.',
  offline: 'No connection to the server. Check your internet and try again.',
};

function explain(err) {
  const d = err.details || {};
  if (err.code === 'too_far') return `You are ${metres(d.distance)} from the office. Come within ${metres(d.radius)} to punch.`;
  if (err.code === 'location_vague') return `The GPS reading is not clear yet (it could be off by ${metres(d.accuracy)}). Move near a window or outside and try again.`;
  if (err.code === 'face_mismatch') return `The face matched ${percent(d.matchPercent)}, and ${d.minPercent}% is needed. Try again in good light.`;
  if (err.code === 'face_already_used') return `This face is already registered for ${d.name}.`;
  if (!MESSAGES[err.code]) console.error(err);
  return MESSAGES[err.code] || 'Something went wrong. Try again.';
}

/** Runs a button's work once at a time and shows what went wrong in `note`. */
const action = (note, work) => async (event) => {
  event.preventDefault();
  const button = event.submitter || event.currentTarget;
  if (button.disabled) return;
  button.disabled = true;
  note.textContent = '';
  try {
    await work(button);
  } catch (err) {
    note.textContent = explain(err);
  } finally {
    button.disabled = false;
  }
};

// ---- the dialog ----
let closeCamera = () => {};
/** Changes when the dialog closes, so work still running for it knows to stop. */
let turn = 0;

function stopCamera() {
  closeCamera();
  closeCamera = () => {};
}
function fill(title, ...children) {
  box.replaceChildren(h('h2', { id: 'punchTitle' }, title), ...children.filter(Boolean));
}
function open() {
  turn++;
  if (!box.open) box.showModal();
  return turn;
}
box.addEventListener('close', () => {
  turn++;
  stopCamera();
  box.replaceChildren();
});
const closeButton = (label = 'Close', main = false) => h('button', { type: 'button', className: `btn ${main ? 'pri' : ''}`, onclick: () => box.close() }, label);

class Closed extends Error {}
const stillOpen = (mine) => {
  if (mine !== turn) throw new Closed();
};

async function startCamera(mine, title, intro, facing) {
  const video = h('video', { playsInline: true, muted: true });
  const cue = h('p', { className: 'cue', role: 'status' }, 'Opening the camera');
  const frame = h('div', { className: `camera ${facing === 'user' ? 'mirror' : ''}` }, video, cue);
  fill(title, h('p', {}, intro), frame, closeButton('Cancel'));
  const close = await openCamera(video, facing);
  if (mine !== turn) {
    close();
    throw new Closed();
  }
  closeCamera = close;
  cue.textContent = 'Keep your face in the oval and look straight ahead';
  await wait(2500);
  stillOpen(mine);
  return { video, cue, frame };
}

// ---- punching ----
const verb = (kind) => (kind === 'in' ? 'Punch in' : 'Punch out');

function facts(pairs) {
  return h('dl', { className: 'facts' }, pairs.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));
}

/** Runs one punch for `staff`. Returns what was saved, or null if it was refused or closed. */
async function punch(staff) {
  const mine = open();
  try {
    fill(staff.name, h('p', { role: 'status' }, 'Checking your location. This can take up to 12 seconds.'), closeButton('Cancel'));
    const first = await readLocation();
    stillOpen(mine);
    const task = await api('POST', '/api/punch/start', { staffId: staff.id, ...first });
    stillOpen(mine);

    const { video, cue, frame } = await startCamera(mine, verb(task.kind), `Location is fine: ${metres(task.distance)} from ${task.place}.`, 'user');
    const front = takePhoto(video);
    const turned = [];
    if (task.turn) {
      cue.textContent = `Now slowly turn your head to your ${task.turn}`;
      frame.append(h('span', { className: `arrow ${task.turn}`, ariaHidden: 'true' }, task.turn === 'left' ? '←' : '→'));
      for (const pause of [1600, 700, 700]) {
        await wait(pause);
        stillOpen(mine);
        turned.push(takePhoto(video));
      }
    }
    stopCamera();
    fill(verb(task.kind), h('p', { role: 'status' }, 'Matching your face. This takes a few seconds.'));
    const second = await readLocation({ goodEnough: Math.max(20, first.accuracy), timeout: 8000 });
    stillOpen(mine);
    const done = await api('POST', '/api/punch/finish', { staffId: staff.id, challengeId: task.challengeId, front, turned, ...second });
    await refresh('attendance');
    if (mine === turn) {
      const p = done.punch;
      fill(
        `Punched ${done.kind} at ${clock(p.at)}`,
        done.late && h('p', { className: 'warn' }, 'This counts as late for your shift.'),
        facts([
          ['Place', p.place],
          ['Address', p.address],
          ['Latitude', coord(p.lat)],
          ['Longitude', coord(p.lng)],
          ['Distance from office', metres(p.distance)],
          ['Face match', percent(p.matchPercent)],
        ]),
        closeButton('Done', true),
      );
    }
    return done;
  } catch (err) {
    stopCamera();
    if (err instanceof Closed) return null;
    if (err.code === 'login_needed') location.reload();
    if (mine === turn) fill('Punch not saved', h('p', { role: 'alert' }, explain(err)), h('div', { className: 'row' }, h('button', { type: 'button', className: 'btn pri', onclick: () => punch(staff) }, 'Try again'), closeButton()));
    return null;
  }
}

// ---- face registration ----
function registerFace(staff) {
  open();
  const note = h('p', { className: 'warn', role: 'alert' });
  const consent = h('input', { type: 'checkbox' });
  const camera = h('select', {}, h('option', { value: 'user' }, 'Front (selfie)'), h('option', { value: 'environment' }, 'Back'));
  let armed = false;

  const capture = action(note, async () => {
    if (!consent.checked) throw Object.assign(new Error(), { code: 'consent_needed' });
    const mine = turn;
    try {
      const { video, cue } = await startCamera(mine, staff.name, 'Three photos will be taken.', camera.value);
      const photos = [];
      for (let i = 1; i <= 3; i++) {
        cue.textContent = `Photo ${i} of 3. Keep looking straight ahead`;
        await wait(900);
        stillOpen(mine);
        photos.push(takePhoto(video));
      }
      stopCamera();
      fill(staff.name, h('p', { role: 'status' }, 'Saving the face.'));
      await api('POST', `/api/faces/${staff.id}`, { consent: true, photos });
      await refresh('staff');
      if (mine === turn) fill(staff.name, h('p', {}, 'The face is registered. This person can now punch in.'), closeButton('Done', true));
    } catch (err) {
      stopCamera();
      if (err instanceof Closed) return;
      if (mine === turn) fill(staff.name, h('p', { role: 'alert' }, explain(err)), h('div', { className: 'row' }, h('button', { type: 'button', className: 'btn pri', onclick: () => registerFace(staff) }, 'Try again'), closeButton()));
    }
  });
  const forget = action(note, async (button) => {
    if (!armed) {
      armed = true;
      button.textContent = 'Press again to remove';
      return;
    }
    await api('DELETE', `/api/faces/${staff.id}`);
    await refresh('staff');
    box.close();
  });

  fill(
    `Register ${staff.name}'s face`,
    h('p', {}, 'Use good light, no mask and no sunglasses. Only this person should be in front of the camera.'),
    h('p', {}, h('label', { className: 'chk' }, consent, ' The employee knows their face data is kept only for punching in, and has agreed.')),
    h('p', {}, h('label', {}, 'Camera', camera)),
    note,
    h('div', { className: 'row' },
      h('button', { type: 'button', className: 'btn pri', onclick: capture }, 'Take 3 photos'),
      staff.hasFace && h('button', { type: 'button', className: 'btn danger', onclick: forget }, 'Remove face data'),
      closeButton()),
  );
}
document.addEventListener('click', (e) => {
  const button = e.target.closest('[data-face]');
  const staff = button && window.tdsc.staff.get(button.dataset.face);
  if (staff) registerFace(staff);
});

// ---- punch log ----
const REASONS = { too_far: 'Too far away', location_vague: 'GPS not clear', location_missing: 'No location', face_mismatch: 'Face did not match', no_head_turn: 'No head turn' };

function logRow(p) {
  const details = [
    p.lat !== null && `Lat ${coord(p.lat)}, Long ${coord(p.lng)}`,
    p.distance !== null && `${metres(p.distance)} from the office`,
    p.matchPercent !== null && `face match ${percent(p.matchPercent)}`,
  ].filter(Boolean);
  return h('div', { className: 'pl-row' },
    h('div', { className: 'pl-top' }, h('b', {}, p.name), h('b', { className: p.ok ? '' : 'warn' }, `${p.ok ? (p.kind === 'in' ? 'In' : 'Out') : REASONS[p.reason] || p.reason}, ${clock(p.at)}`)),
    p.place && h('p', {}, `${p.place}, ${p.address}`),
    h('p', { className: 'note' }, details.join(', ')),
    p.lat !== null && h('a', { href: mapLink(p), target: '_blank', rel: 'noopener noreferrer' }, 'See on map'));
}
async function drawLog() {
  $('plDate').value ||= today();
  const date = $('plDate').value;
  try {
    const { punches } = await api('GET', `/api/punches?date=${date}`);
    if ($('plDate').value !== date) return;
    const [good, refused] = [punches.filter((p) => p.ok), punches.filter((p) => !p.ok)];
    $('plBody').replaceChildren(
      h('h3', {}, `Saved (${good.length})`), ...(good.length ? good.map(logRow) : [h('p', { className: 'note' }, 'No punches on this day.')]),
      ...(refused.length ? [h('h3', {}, `Refused (${refused.length})`), ...refused.map(logRow)] : []));
  } catch (err) {
    $('plBody').replaceChildren(h('p', { className: 'warn' }, explain(err)));
  }
}
$('plDate').addEventListener('change', drawLog);

// ---- settings ----
let offices = new Map();
let rules = PUNCH_RULES;
let drawn = '';

/** What the settings forms were drawn from. A save updates it, so the saved form stays as it is. */
const settingsState = () => JSON.stringify([window.tdscX.rules.branches, rules, [...offices.values()].map((o) => o.branch)]);

const number = (input) => (input.value.trim() ? Number(input.value) : NaN);
const field = (label, input) => h('label', {}, label, input);

/** One location per branch, plus one for staff who have no branch. */
function officeForm(branch) {
  const [id, office] = [...offices].find(([, o]) => o.branch === branch) || [crypto.randomUUID(), null];
  const note = h('p', { className: 'note', role: 'status' });
  const missing = !office && h('span', { className: 'warn' }, ' · not set, so these staff cannot punch in');
  const name = h('input', { value: office?.name ?? (branch || 'TDSC Head Office'), maxLength: 80 });
  const lat = h('input', { value: office?.lat ?? '', inputMode: 'decimal', placeholder: 'e.g. 25.610000' });
  const lng = h('input', { value: office?.lng ?? '', inputMode: 'decimal', placeholder: 'e.g. 85.140000' });
  const radius = h('input', { type: 'number', min: 10, max: 5000, value: office?.radius ?? 50 });
  const address = h('textarea', { value: office?.address ?? '', maxLength: 400 });
  // Google Maps copies both numbers together, so a pasted pair fills both boxes.
  lat.addEventListener('input', () => {
    const pair = /^\s*(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)\s*$/.exec(lat.value);
    if (pair) [lat.value, lng.value] = pair.slice(1);
  });
  const here = action(note, async () => {
    note.textContent = 'Reading the location. This can take up to 20 seconds.';
    const spot = await readLocation({ goodEnough: 8, timeout: 20000 });
    lat.value = coord(spot.lat);
    lng.value = coord(spot.lng);
    note.textContent = `Location found. It could be off by ${metres(spot.accuracy)}. Press Save location to keep it.`;
  });
  const findAddress = action(note, async () => {
    address.value = (await api('POST', '/api/address', { lat: number(lat), lng: number(lng) })).address;
    note.textContent = 'Address © OpenStreetMap contributors. Correct it if needed.';
  });
  const save = action(note, async () => {
    const data = { branch, name: name.value.trim(), address: address.value.trim(), lat: number(lat), lng: number(lng), radius: number(radius) };
    await db.doc(`offices/${id}`).set(data);
    offices.set(id, data);
    drawn = settingsState();
    if (missing) missing.remove();
    note.textContent = 'Saved.';
  });
  return h('div', { className: 'loc' },
    h('b', {}, branch || 'Staff with no branch'),
    missing,
    h('p', {}, h('button', { type: 'button', className: 'btn em', onclick: here }, 'I am at the office, use this location')),
    h('div', { className: 'setg' }, field('Place name', name), field('Allowed distance (metres)', radius), field('Latitude', lat), field('Longitude', lng)),
    field('Address', address),
    note,
    h('div', { className: 'row' },
      h('button', { type: 'button', className: 'btn pri', onclick: save }, 'Save location'),
      h('button', { type: 'button', className: 'btn', onclick: findAddress }, 'Find address from location'),
      office && h('a', { href: mapLink(office), target: '_blank', rel: 'noopener noreferrer' }, 'See on map')));
}

function rulesForm() {
  const note = h('p', { className: 'note', role: 'status' });
  const match = h('input', { type: 'number', min: 60, max: 99, value: rules.matchPercent });
  const accuracy = h('input', { type: 'number', min: 10, max: 1000, value: rules.maxAccuracy });
  const turnHead = h('input', { type: 'checkbox', checked: rules.headTurn });
  const save = action(note, async () => {
    const next = { matchPercent: number(match), maxAccuracy: number(accuracy), headTurn: turnHead.checked };
    await db.doc('settings/punch').set(next);
    rules = next;
    drawn = settingsState();
    note.textContent = 'Saved.';
  });
  return h('div', { className: 'box' },
    h('h3', {}, 'Face match'),
    h('div', { className: 'setg' }, field('Lowest face match allowed (%)', match), field('Largest GPS error allowed (metres)', accuracy)),
    h('p', {}, h('label', { className: 'chk' }, turnHead, ' Ask people to turn their head, so a printed photo cannot punch in')),
    note,
    h('button', { type: 'button', className: 'btn pri', onclick: save }, 'Save face match'));
}

function backupBox() {
  const note = h('p', { className: 'note', role: 'status' });
  const picker = h('input', { type: 'file', accept: '.json,application/json' });
  let armed = false;
  const save = action(note, async () => {
    const backup = await api('GET', '/api/backup');
    await downloads.save({ filename: `TDSC backup ${today()}.json`, data: new Blob([JSON.stringify(backup)], { type: 'application/json' }) });
    note.textContent = backup.filesIncluded ? 'Backup downloaded.' : 'Backup downloaded, but without staff documents, because they are too large. Download those separately.';
  });
  const restore = action(note, async (button) => {
    const file = picker.files[0];
    if (!file) {
      note.textContent = 'Choose a backup file first.';
      return;
    }
    if (!armed) {
      armed = true;
      button.textContent = 'Yes, replace everything';
      note.textContent = 'This replaces all records in the app with the ones in the file.';
      return;
    }
    armed = false;
    button.textContent = 'Restore from file';
    let backup;
    try {
      backup = JSON.parse(await file.text());
    } catch {
      throw Object.assign(new Error(), { code: 'bad_backup' });
    }
    await api('POST', '/api/restore', backup);
    location.reload();
  });
  return h('div', { className: 'box' },
    h('h3', {}, 'Backup'),
    h('p', { className: 'note', style: 'margin-top:0' }, 'Saves all staff, attendance, leave, salary, face and punch records in one file. Keep the file private, because anyone who has it can read salaries.'),
    h('p', {}, h('button', { type: 'button', className: 'btn em', onclick: save }, 'Download backup')),
    field('Backup file', picker),
    note,
    h('button', { type: 'button', className: 'btn danger', onclick: restore }, 'Restore from file'));
}

function drawSettings() {
  const branches = window.tdscX.rules.branches;
  const state = settingsState();
  const host = $('hostSettings');
  // Redrawing would throw away a form that is being filled in.
  if (state === drawn || (drawn && host.contains(document.activeElement))) return;
  drawn = state;
  const noBranch = !branches.length || [...window.tdsc.staff.values()].some((s) => !s.branch) || [...offices.values()].some((o) => !o.branch);
  host.replaceChildren(
    h('div', { className: 'box' },
      h('h3', {}, 'Punch-in location'),
      h('p', { className: 'note', style: 'margin-top:0' }, 'Staff can punch only within the allowed distance of their branch. Setting it while standing in the office gives the best result.'),
      ...branches.map(officeForm), noBranch && officeForm('')),
    rulesForm(), backupBox());
}

window.tdscHost.ready.then((me) => {
  if (me.role !== 'admin') return;
  const redraw = () => window.tdsc?.S.view === 'settings' && drawSettings();
  db.collection('offices').onSnapshot((s) => {
    offices = new Map(s.docs.map((d) => [d.id, d.data()]));
    redraw();
  });
  db.doc('settings/punch').onSnapshot((s) => {
    rules = { ...PUNCH_RULES, ...s.data() };
    redraw();
  });
});

window.tdscPunch = { punch, drawLog, drawSettings };
// The first screen may have been drawn before this file loaded.
if (window.tdsc) window.tdsc.render();
