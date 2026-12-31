// Face and location punching, face registration, the punch log, and their settings.
import { openCamera, readLocation, takePhoto, wait } from './device.js';

const { api, db, refresh, downloads } = window.tdscHost;
const $ = (id) => document.getElementById(id);
const box = $('punchBox');
const IST = 'Asia/Kolkata';
const PUNCH_RULES = { matchPercent: 80, maxAccuracy: 100, headTurn: true, deviceCheck: false };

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
  no_saved_face: 'This face is not registered yet. Ask your office to register it or to send you the link.',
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
  face_like_other: 'Your face looked closer to a colleague\'s this time. Try again in good light, looking straight at the camera.',
  photos_differ: 'The three photos did not look like the same person. Take them again in good light.',
  bad_photo: 'The photo did not come out. Try again.',
  consent_needed: 'Tick the box to confirm the employee has agreed.',
  own_consent_needed: 'Tick the box to agree first.',
  bad_face_link: 'This link has been used or is too old. Ask your office for a new one.',
  name_and_address_needed: 'Fill in the place name and address.',
  bad_location: 'The location is not set yet. Choose it on Google Map, or press the green button while you are at the office.',
  bad_map_link: 'That is not a Google Map link or location. Copy it again from Google Map.',
  bad_radius: 'The distance must be between 10 and 5000 metres.',
  bad_match_percent: 'The face match must be between 60 and 99.',
  bad_accuracy: 'The GPS error limit must be between 10 and 1000 metres.',
  address_lookup_failed: 'The address could not be found. Type it in instead.',
  bad_backup: 'That file is not a complete backup of this app. Nothing was changed.',
  too_big: 'That file is too big.',
  bad_modes: 'Choose at least one of face, location or QR code.',
  app_punch_off: 'Punching from your own phone is turned off for you. Use the check-in screen at the office.',
  no_office_qr: 'The office QR code is not made yet. Ask your admin to make it in Settings.',
  wrong_qr: 'That is not the QR code of your office. Scan the poster at your own office.',
  device_not_approved: 'This is not the phone you usually punch from. A request was sent to your admin. Try again after they approve this phone.',
  offline: 'No connection to the server. Check your internet and try again.',
  storage_unavailable: 'The database did not answer, so this was not saved. Wait a minute and try again.',
};

function explain(err) {
  const d = err.details || {};
  if (err.code === 'too_far') return `You are ${metres(d.distance)} from the office. Come within ${metres(d.radius)} to punch.`;
  if (err.code === 'location_vague') return `The GPS reading is not clear yet (it could be off by ${metres(d.accuracy)}). Move near a window or outside and try again.`;
  if (err.code === 'map_link_no_point') return 'This link does not hold the exact point. In Google Map, press and hold on the office (right-click on a computer), then copy the two numbers and paste them here.';
  if (err.code === 'face_mismatch') return `The face matched ${percent(d.matchPercent)}, and ${d.minPercent}% is needed. Try again in good light.`;
  if (err.code === 'face_already_used') {
    if (!d.mayConfirm) return `This face looks like the one saved for ${d.name}. Ask your admin to register it.`;
    return `This face looks ${percent(d.percent)} like the one saved for ${d.name}. If the wrong person was registered there, remove that face first. If they are two different people, press the button below.`;
  }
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

/** Films until the office's QR code is seen, and returns what it says. */
async function scanQr(mine, title) {
  await window.tdscX.loadLib('vendor/jsqr-1.4.0.js', 'jsQR');
  const { video, cue } = await startCamera(mine, title, 'Scan the QR code on the office poster.', 'environment', true);
  cue.textContent = 'Point the camera at the office QR code';
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  for (;;) {
    stillOpen(mine);
    const scale = Math.min(1, 640 / Math.max(video.videoWidth, 1));
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const found = window.jsQR(data, width, height);
    if (found?.data) {
      stopCamera();
      return found.data;
    }
    await wait(200);
  }
}

async function startCamera(mine, title, intro, facing, plain = false) {
  const video = h('video', { playsInline: true, muted: true });
  const cue = h('p', { className: 'cue', role: 'status' }, 'Opening the camera');
  const frame = h('div', { className: `camera ${facing === 'user' ? 'mirror' : ''} ${plain ? 'plain' : ''}` }, video, cue);
  fill(title, h('p', {}, intro), frame, closeButton('Cancel'));
  const close = await openCamera(video, facing);
  if (mine !== turn) {
    close();
    throw new Closed();
  }
  closeCamera = close;
  if (plain) return { video, cue, frame };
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
    const modes = window.tdscX.modesOf(staff);
    // The shared check-in screen always checks the location when it does not check the face.
    const gps = modes.gps || (window.tdscX.auth.role !== 'staff' && !modes.face);
    if (gps) fill(staff.name, h('p', { role: 'status' }, 'Checking your location. This can take up to 12 seconds.'), closeButton('Cancel'));
    const first = gps ? await readLocation() : {};
    stillOpen(mine);
    const task = await api('POST', '/api/punch/start', { staffId: staff.id, ...first });
    stillOpen(mine);

    const qr = task.qr ? await scanQr(mine, verb(task.kind)) : undefined;
    let front;
    const turned = [];
    if (task.face) {
      const intro = task.distance == null ? 'Look at the camera.' : `Location is fine: ${metres(task.distance)} from ${task.place}.`;
      const { video, cue, frame } = await startCamera(mine, verb(task.kind), intro, 'user');
      front = takePhoto(video);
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
    }
    fill(verb(task.kind), h('p', { role: 'status' }, task.face ? 'Matching your face. This takes a few seconds.' : 'Saving your punch.'));
    const second = !gps ? {} : await readLocation({ goodEnough: Math.max(20, first.accuracy), timeout: 8000 });
    stillOpen(mine);
    const done = await api('POST', '/api/punch/finish', { staffId: staff.id, challengeId: task.challengeId, front, turned, qr, ...second });
    await refresh('attendance');
    if (mine === turn) {
      const p = done.punch;
      fill(
        `Punched ${done.kind} at ${clock(p.at)}`,
        done.late && h('p', { className: 'warn' }, 'This counts as late for your shift.'),
        facts([
          ['Place', p.place],
          p.address && ['Address', p.address],
          p.lat !== null && ['Latitude', coord(p.lat)],
          p.lat !== null && ['Longitude', coord(p.lng)],
          p.distance !== null && ['Distance from office', metres(p.distance)],
          p.matchPercent !== null && ['Face match', percent(p.matchPercent)],
        ].filter(Boolean)),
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
const PHOTOS = 3;
const sendPhotos = (staff) => async (photos, differentPeople) => {
  await api('POST', `/api/faces/${staff.id}`, { consent: true, photos, differentPeople });
  await refresh('staff');
};

/** The camera stays open until three photos are taken by hand and the server has accepted them. */
async function takeThree(name, facing, save, done) {
  const mine = turn;
  try {
    const { video, cue, frame } = await startCamera(mine, name, 'Press the button for each photo. Tap a photo to take it again.', facing);
    const shots = Array(PHOTOS).fill(null);
    const note = h('p', { className: 'warn', role: 'alert' });
    const strip = h('div', { className: 'shots' });
    const press = h('button', { type: 'button', className: 'btn pri' });
    const different = h('button', { type: 'button', className: 'btn', hidden: true }, 'They are two different people, save');
    const next = () => shots.indexOf(null);
    const draw = () => {
      strip.replaceChildren(...shots.map((shot, i) => h('button', {
        type: 'button', className: `shot ${i === next() ? 'now' : ''}`, disabled: !shot, ariaLabel: shot ? `Take photo ${i + 1} again` : `Photo ${i + 1}, not taken yet`,
        onclick: () => { shots[i] = null; note.textContent = ''; different.hidden = true; draw(); },
      }, shot ? h('img', { src: shot, alt: '' }) : String(i + 1))));
      cue.textContent = next() < 0 ? 'All 3 photos are taken. Press Save' : `Photo ${next() + 1} of ${PHOTOS}. Look straight, then press the button`;
      press.textContent = next() < 0 ? 'Save these photos' : `Take photo ${next() + 1} of ${PHOTOS}`;
    };
    const work = async (differentPeople) => {
      if (press.disabled) return;
      note.textContent = '';
      different.hidden = true;
      press.disabled = true;
      strip.inert = true;
      try {
        if (next() >= 0) shots[next()] = takePhoto(video);
        else {
          press.textContent = 'Saving';
          cue.textContent = 'Checking the photos. This takes a few seconds';
          await save([...shots], differentPeople);
          stopCamera();
          if (mine === turn) done();
          return;
        }
      } catch (err) {
        // Only the photo that was refused has to be taken again.
        if (err.details?.photo) shots[err.details.photo - 1] = null;
        else if (err.code === 'photos_differ') shots.fill(null);
        note.textContent = `${err.details?.photo ? `Photo ${err.details.photo}: ` : ''}${explain(err)}`;
        different.hidden = !err.details?.mayConfirm;
        if (err.code === 'bad_face_link') return;
      }
      strip.inert = false;
      press.disabled = false;
      draw();
    };
    press.addEventListener('click', () => work(false));
    different.addEventListener('click', () => work(true));
    frame.after(strip, note, h('div', { className: 'row' }, press, different));
    draw();
  } catch (err) {
    stopCamera();
    if (err instanceof Closed) return;
    if (mine === turn) fill(name, h('p', { role: 'alert' }, explain(err)), h('div', { className: 'row' }, h('button', { type: 'button', className: 'btn pri', onclick: () => takeThree(name, facing, save, done) }, 'Try again'), closeButton()));
  }
}

const GOOD_LIGHT = 'Use good light, no mask and no sunglasses. Only this person should be in front of the camera.';

function registerFace(staff) {
  open();
  const note = h('p', { className: 'warn', role: 'alert' });
  const consent = h('input', { type: 'checkbox' });
  const camera = h('select', {}, h('option', { value: 'user' }, 'Front (selfie)'), h('option', { value: 'environment' }, 'Back'));
  let armed = false;

  const capture = action(note, async () => {
    if (!consent.checked) throw Object.assign(new Error(), { code: 'consent_needed' });
    await takeThree(staff.name, camera.value, sendPhotos(staff), () => fill(staff.name, h('p', {}, 'The face is registered. This person can now punch in.'), closeButton('Done', true)));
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
    staff.hasFace ? `${staff.name}'s registered face` : `Register ${staff.name}'s face`,
    staff.facePhoto && h('img', { className: 'fbig', src: `/_blob/${staff.facePhoto}`, alt: `Registered face of ${staff.name}` }),
    staff.hasFace && !staff.facePhoto && h('p', { className: 'note' }, 'This face was registered before the app kept photos. The photo is added at the next punch, or take new photos now. The saved face stays until the new photos are accepted.'),
    h('p', {}, GOOD_LIGHT),
    h('p', {}, h('label', { className: 'chk' }, consent, ' The employee knows that their face photo, and a photo at each punch, are kept for attendance, and has agreed.')),
    h('p', {}, h('label', {}, 'Camera', camera)),
    note,
    h('div', { className: 'row' },
      h('button', { type: 'button', className: 'btn pri', onclick: capture }, staff.hasFace ? 'Take new photos' : 'Open the camera'),
      h('button', { type: 'button', className: 'btn', onclick: () => sendFaceLink(staff) }, 'Send a one-time link'),
      staff.hasFace && h('button', { type: 'button', className: 'btn danger', onclick: forget }, 'Remove face data'),
      closeButton()),
  );
}

/** Makes a link that lets this one person register their own face, once. */
async function sendFaceLink(staff) {
  const mine = open();
  fill(staff.name, h('p', { role: 'status' }, 'Making the link.'), closeButton('Cancel'));
  try {
    const { code, expires } = await api('POST', `/api/face-links/${staff.id}`, {});
    if (mine !== turn) return;
    const until = new Date(expires).toLocaleString('en-IN', { timeZone: IST, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    const url = `${location.origin}/?face=${code}`;
    const message = `Hello ${staff.name}, open this link on your phone to register your face for attendance: ${url}\nIt works once, until ${until}. Do not forward it.`;
    const phone = window.tdscX.ui.digits(staff.phone);
    const note = h('p', { role: 'status' });
    fill(
      `Face link for ${staff.name}`,
      h('p', {}, `Send this to ${staff.name} only. It works once, until ${until}. Whoever opens it registers their face as ${staff.name}, so check the first punch.`),
      staff.hasFace && h('p', { className: 'warn' }, 'A face is already registered. Using this link replaces it.'),
      h('textarea', { readOnly: true, value: message, ariaLabel: 'Message with the link' }),
      note,
      h('div', { className: 'row' },
        h('a', { className: 'btn dl', href: `https://wa.me/${phone.length === 10 ? `91${phone}` : ''}?text=${encodeURIComponent(message)}`, target: '_blank', rel: 'noopener' }, 'Send on WhatsApp'),
        h('button', { type: 'button', className: 'btn', onclick: action(note, async () => { await navigator.clipboard.writeText(message); note.textContent = 'Copied.'; }) }, 'Copy'),
        closeButton('Done', true)),
    );
  } catch (err) {
    if (mine === turn) fill(staff.name, h('p', { role: 'alert' }, explain(err)), closeButton());
  }
}

/** What someone sees after opening their link. They need no login for it. */
async function openFaceLink(code) {
  const mine = open();
  const leave = () => location.replace('/');
  try {
    const { name } = await api('GET', `/api/face-link?code=${encodeURIComponent(code)}`);
    if (mine !== turn) return;
    const note = h('p', { className: 'warn', role: 'alert' });
    const consent = h('input', { type: 'checkbox' });
    const start = action(note, async () => {
      if (!consent.checked) throw Object.assign(new Error(), { code: 'own_consent_needed' });
      await takeThree(name, 'user', (photos) => api('POST', '/api/face-link', { code, consent: true, photos }), () =>
        fill('Your face is registered', h('p', {}, 'You can now sign in with your mobile number and PIN, and punch in.'), h('button', { type: 'button', className: 'btn pri', onclick: leave }, 'Go to sign in')));
    });
    fill(
      `Register your face, ${name}`,
      h('p', {}, 'Use good light, no mask and no sunglasses. Be alone in front of the camera.'),
      h('p', {}, h('label', { className: 'chk' }, consent, ` I am ${name}. I agree that my face photo, and a photo at each punch, are kept for attendance.`)),
      note,
      h('button', { type: 'button', className: 'btn pri', onclick: start }, 'Open the camera'),
    );
  } catch (err) {
    if (mine === turn) fill('Register your face', h('p', { role: 'alert' }, explain(err)), h('button', { type: 'button', className: 'btn', onclick: leave }, 'Go to sign in'));
  }
}
const faceCode = new URLSearchParams(location.search).get('face');
if (faceCode) window.tdscHost.ready.then(() => openFaceLink(faceCode));

/** Shows one face photo large. */
function showPhoto(id, title) {
  open();
  fill(title, h('img', { className: 'fbig', src: `/_blob/${id}`, alt: title }), closeButton('Close', true));
}

document.addEventListener('click', (e) => {
  const pic = e.target.closest('[data-facepic]');
  if (pic) return showPhoto(pic.dataset.facepic, pic.dataset.title);
  const card = e.target.closest('[data-facecard]');
  const person = card && window.tdsc.staff.get(card.dataset.facecard);
  if (person) return window.tdscX.canFace() && person.active !== false ? registerFace(person) : showPhoto(person.facePhoto, `${person.name}'s registered face`);
  const button = e.target.closest('[data-face],[data-facelink]');
  const staff = button && window.tdsc.staff.get(button.dataset.face || button.dataset.facelink);
  if (staff) (button.dataset.face ? registerFace : sendFaceLink)(staff);
});

// ---- punch log ----
const REASONS = { too_far: 'Too far away', location_vague: 'GPS not clear', location_missing: 'No location', face_mismatch: 'Face did not match', face_like_other: 'Looked closer to a colleague', no_head_turn: 'No head turn', wrong_qr: 'Wrong QR code' };

function logRow(p) {
  const details = [
    p.lat !== null && `Lat ${coord(p.lat)}, Long ${coord(p.lng)}`,
    p.distance !== null && `${metres(p.distance)} from the office`,
    p.matchPercent !== null && `face match ${percent(p.matchPercent)}`,
  ].filter(Boolean);
  return h('div', { className: 'pl-row' },
    h('div', { className: 'pl-top' }, h('b', {}, p.name), h('b', { className: p.ok ? '' : 'warn' }, `${p.ok ? (p.kind === 'in' ? 'In' : 'Out') : REASONS[p.reason] || p.reason}, ${clock(p.at)}`)),
    p.place && h('p', {}, [p.place, p.address].filter(Boolean).join(', ')),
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
  const name = h('input', { value: office?.name ?? (branch || `${window.tdscCompany()} Head Office`), maxLength: 80 });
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
  const pasted = h('input', { placeholder: 'Paste the link or the two numbers', maxLength: 2000 });
  const useMap = action(note, async () => {
    note.textContent = 'Reading the location from Google Map.';
    let spot;
    try {
      spot = await api('POST', '/api/map-link', { link: pasted.value });
    } catch (err) {
      address.value ||= err.details?.address || '';
      throw err;
    }
    lat.value = coord(spot.lat);
    lng.value = coord(spot.lng);
    check.href = mapLink(spot);
    check.hidden = false;
    // An address that someone typed stays as it is.
    if (!address.value.trim()) address.value = await api('POST', '/api/address', spot).then((r) => r.address, () => '');
    note.textContent = `${spot.rough ? 'This link shows only the middle of the map, so the point may be off. ' : ''}Press See on map to check the point. Change the address if you like, then press Save location.`;
  });
  pasted.addEventListener('paste', () => setTimeout(useMap));
  const check = h('a', { href: office ? mapLink(office) : '#', target: '_blank', rel: 'noopener noreferrer', hidden: !office }, 'See on map');
  const findAddress = action(note, async () => {
    address.value = (await api('POST', '/api/address', { lat: number(lat), lng: number(lng) })).address;
    note.textContent = 'Address © OpenStreetMap contributors. Correct it if needed.';
  });
  const save = action(note, async () => {
    const data = { ...offices.get(id), branch, name: name.value.trim(), address: address.value.trim(), lat: number(lat), lng: number(lng), radius: number(radius) };
    await db.doc(`offices/${id}`).set(data);
    offices.set(id, data);
    drawn = settingsState();
    if (missing) missing.remove();
    check.href = mapLink(data);
    check.hidden = false;
    posterButton.hidden = false;
    note.textContent = 'Saved.';
  });
  const poster = action(note, async () => {
    const saved = offices.get(id);
    if (!saved.qr) {
      const data = { ...saved, qr: crypto.randomUUID() };
      await db.doc(`offices/${id}`).set(data);
      offices.set(id, data);
    }
    const make = await window.tdscX.loadLib('vendor/qrcode-1.4.4.js', 'qrcode');
    const code = make(0, 'M');
    code.addData(offices.get(id).qr);
    code.make();
    const title = document.createElement('p');
    title.textContent = saved.name;
    await downloads.save({
      filename: `TDSC office QR ${saved.name.replace(/[^\w -]/g, '')}.html`,
      data: `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Office QR code</title><style>body{font:28px system-ui,sans-serif;text-align:center;margin:40px}svg{width:min(80vw,520px);height:auto}h1{margin:0}</style></head><body><h1>Scan to punch in or out</h1>${title.outerHTML}${code.createSvgTag(10, 4)}</body></html>`,
    });
    note.textContent = 'Poster downloaded. Print it and put it up at the office. It works for people whose punch checks include the office QR code.';
  });
  // A poster needs a saved location to belong to.
  const posterButton = h('button', { type: 'button', className: 'btn', onclick: poster, hidden: !office }, 'Office QR poster');
  return h('div', { className: 'loc' },
    h('b', {}, branch || 'Staff with no branch'),
    missing,
    h('p', {}, h('button', { type: 'button', className: 'btn em', onclick: here }, 'I am at the office, use this location')),
    h('div', { className: 'box' },
      h('h3', {}, 'Or choose it on Google Map'),
      h('ol', { className: 'steps' },
        h('li', {}, 'Open Google Map and find the office.'),
        h('li', {}, 'On a computer, right-click on the office and click the two numbers at the top. They are copied. On a phone, press and hold on the office and copy the numbers, or tap Share and copy the link.'),
        h('li', {}, 'Paste it here.')),
      h('div', { className: 'row' }, h('a', { className: 'btn dl', href: office ? mapLink(office) : 'https://www.google.com/maps', target: '_blank', rel: 'noopener noreferrer' }, 'Open Google Map')),
      field('Google Map link or location', pasted),
      h('p', {}, h('button', { type: 'button', className: 'btn', onclick: useMap }, 'Use this link'))),
    h('div', { className: 'setg' }, field('Place name', name), field('Allowed distance (metres)', radius), field('Latitude', lat), field('Longitude', lng)),
    field('Address (write it the way you want it shown)', address),
    note,
    h('div', { className: 'row' },
      h('button', { type: 'button', className: 'btn pri', onclick: save }, 'Save location'),
      h('button', { type: 'button', className: 'btn', onclick: findAddress }, 'Find address from location'),
      posterButton,
      check));
}

function rulesForm() {
  const note = h('p', { className: 'note', role: 'status' });
  const match = h('input', { type: 'number', min: 60, max: 99, value: rules.matchPercent });
  const accuracy = h('input', { type: 'number', min: 10, max: 1000, value: rules.maxAccuracy });
  const turnHead = h('input', { type: 'checkbox', checked: rules.headTurn });
  const device = h('input', { type: 'checkbox', checked: rules.deviceCheck });
  const save = action(note, async () => {
    const next = { matchPercent: number(match), maxAccuracy: number(accuracy), headTurn: turnHead.checked, deviceCheck: device.checked };
    await db.doc('settings/punch').set(next);
    rules = next;
    drawn = settingsState();
    note.textContent = 'Saved.';
  });
  return h('div', { className: 'box' },
    h('h3', {}, 'Face match and device check'),
    h('div', { className: 'setg' }, field('Lowest face match allowed (%)', match), field('Largest GPS error allowed (metres)', accuracy)),
    h('p', {}, h('label', { className: 'chk' }, turnHead, ' Ask people to turn their head, so a printed photo cannot punch in')),
    h('p', {}, h('label', { className: 'chk' }, device, ' Let staff punch from one phone only. A new phone waits for your approval on Home')),
    note,
    h('button', { type: 'button', className: 'btn pri', onclick: save }, 'Save face match'));
}

/** Shows whose face is saved, and who looks alike to the app. */
function faceCheckBox() {
  const note = h('p', { className: 'note', role: 'status' });
  const list = h('div');
  const check = action(note, async () => {
    const { limit, faces } = await api('GET', '/api/faces');
    const saved = new Map(faces.map((f) => [f.id, f]));
    const people = [...window.tdsc.staff.values()].filter((s) => s.active !== false).sort((a, b) => a.name.localeCompare(b.name));
    const alike = (s) => (saved.get(s.id)?.near?.percent ?? 0) >= limit;
    const says = (s) => {
      if (!saved.has(s.id)) return 'Face not registered';
      const { near } = saved.get(s.id);
      if (!near) return 'Registered';
      const name = window.tdsc.staff.get(near.id)?.name ?? 'someone else';
      return alike(s) ? `Registered, but looks ${percent(near.percent)} like ${name}` : `Registered. Nearest is ${name}, ${percent(near.percent)}`;
    };
    list.replaceChildren(...people.map((s) => h('div', { className: 'fc-row' },
      h('span', {}, h('b', {}, s.name), ` ${s.code || ''}`, h('br'), h('small', { className: alike(s) ? 'fc-alike' : 'note' }, says(s))),
      h('button', { type: 'button', className: 'btn', onclick: () => registerFace(s) }, saved.has(s.id) ? 'Face' : 'Register face'))));
    const count = people.filter(alike).length;
    note.textContent = count
      ? `${count} people look alike to the app. If a wrong person was registered, remove that face and register again. If they are different people, nothing needs changing: a punch is accepted only when it is nearer to the person's own face.`
      : `No two registered people reach ${limit}%.`;
  });
  return h('div', { className: 'box' },
    h('h3', {}, 'Check registered faces'),
    h('p', { className: 'note', style: 'margin-top:0' }, 'Compares every saved face with the others, to find a face saved for the wrong person.'),
    h('button', { type: 'button', className: 'btn em', onclick: check }, 'Check all faces'),
    note, list);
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
    h('p', { className: 'note', style: 'margin-top:0' }, 'Saves all staff, attendance, leave, salary, face and punch records in one file. The photos taken at each punch are not in it. Keep the file private, because anyone who has it can read salaries.'),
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
    rulesForm(), faceCheckBox(), backupBox());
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
