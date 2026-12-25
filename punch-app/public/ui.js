const IST = 'Asia/Kolkata';

/** Builds an element. Strings always go in as text, never as HTML. */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key in el && key !== 'list') el[key] = value;
    else el.setAttribute(key, value);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

export const metres = (m) => (m < 1000 ? `${Math.round(m)} meter` : `${(m / 1000).toFixed(1)} km`);
// Rounded down, so a refused 79.6% never shows as 80%.
export const percent = (p) => `${Math.floor(p)}%`;
export const coord = (v) => v.toFixed(6);
export const clock = (ms) => new Date(ms).toLocaleTimeString('en-IN', { timeZone: IST, hour: 'numeric', minute: '2-digit' });
export const longDate = (ms) => new Date(ms).toLocaleDateString('en-IN', { timeZone: IST, day: 'numeric', month: 'long', year: 'numeric' });
export const mapLink = (p) => `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`;

export function facts(pairs) {
  return h('dl', { className: 'facts' }, pairs.filter((p) => p[1] !== null && p[1] !== undefined).flatMap(([k, v]) => [h('dt', {}, k), h('dd', { className: 'num' }, v)]));
}

let toastTimer;
export function toast(message) {
  const el = document.getElementById('toast');
  el.textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.textContent = ''), 5000);
}

const MESSAGES = {
  wrong_login: 'Mobile number ya PIN galat hai.',
  locked: 'Bahut baar galat PIN dala gaya. 15 minute baad koshish karein.',
  login_needed: 'Dobara login karein.',
  not_allowed: 'Aapko iski anumati nahi hai.',
  no_office: 'Aapka office set nahi hai. Admin se kahein.',
  no_saved_face: 'Aapka chehra register nahi hai. Admin se register karwayein.',
  just_punched: 'Abhi-abhi punch ho chuka hai. Ek minute baad koshish karein.',
  too_many_attempts: 'Bahut zyada koshish ho gayi. 10 minute baad phir karein.',
  challenge_expired: 'Samay khatam ho gaya. Phir se shuru karein.',
  location_missing: 'Location nahi mili. GPS chalu karke phir koshish karein.',
  gps_denied: 'Location ki anumati band hai. Browser ki settings mein Location allow karein.',
  gps_unavailable: 'Location nahi mili. GPS chalu karein aur khuli jagah ke paas jayein.',
  camera_denied: 'Camera ki anumati band hai. Browser ki settings mein Camera allow karein.',
  camera_unavailable: 'Camera nahi khula. Doosri app camera use kar rahi ho toh use band karein.',
  no_face: 'Chehra nahi dikha. Roshni mein aakar chehra gole ke andar rakhein.',
  many_faces: 'Ek se zyada chehre dikh rahe hain. Camera ke saamne akele rahein.',
  face_too_small: 'Phone ko chehre ke thoda paas layein.',
  look_straight: 'Pehli photo mein camera ki taraf seedha dekhein.',
  no_head_turn: 'Sir ghumana theek se nahi dikha. Teer ki taraf thoda zyada ghumayein.',
  photos_differ: 'Teeno photo ek jaise nahi lage. Achhi roshni mein phir lein.',
  bad_photo: 'Photo theek nahi aayi. Phir koshish karein.',
  consent_needed: 'Employee ki sahmati zaroori hai.',
  name_needed: 'Naam bharein.',
  address_needed: 'Pata bharein.',
  bad_location: 'Latitude aur longitude sahi bharein.',
  bad_radius: 'Daayra 10 se 5000 meter ke beech rakhein.',
  bad_match_percent: 'Face match 60 se 99 ke beech rakhein.',
  bad_accuracy: 'GPS ki galti ki seema 10 se 1000 meter ke beech rakhein.',
  bad_mobile: 'Mobile number 10 ank ka hona chahiye.',
  mobile_taken: 'Yeh mobile number pehle se kisi aur ka hai.',
  bad_pin: 'PIN 6 ank ka hona chahiye.',
  office_needed: 'Office chunein.',
  address_lookup_failed: 'Pata nahi mil paya. Khud likh dein.',
  offline: 'Internet nahi chal raha. Phir koshish karein.',
};

export function explain(err) {
  const d = err.details || {};
  if (err.code === 'too_far') return `Aap office se ${metres(d.distance)} door hain. ${metres(d.radius)} ke andar aakar punch karein.`;
  if (err.code === 'location_vague') return `GPS abhi saaf nahi hai (galti ${metres(d.accuracy)} tak). Khidki ya khuli jagah ke paas jaakar phir karein.`;
  if (err.code === 'face_mismatch') return `Chehra ${percent(d.matchPercent)} mila, ${d.minPercent}% chahiye. Achhi roshni mein phir koshish karein.`;
  if (err.code === 'face_already_used') return `Yeh chehra ${d.name} ke naam par pehle se register hai.`;
  if (!MESSAGES[err.code]) console.error(err);
  return MESSAGES[err.code] || 'Kuch gadbad ho gayi. Phir koshish karein.';
}

const SHORT_REASONS = {
  too_far: 'Office se door', location_vague: 'GPS saaf nahi', location_missing: 'Location nahi mili',
  face_mismatch: 'Chehra nahi mila', no_head_turn: 'Sir nahi ghumaya',
};
export const shortReason = (code) => SHORT_REASONS[code] || code;

export async function api(method, url, body) {
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body && JSON.stringify(body),
    });
  } catch {
    throw Object.assign(new Error('offline'), { code: 'offline' });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error), { code: data.error, details: data });
  return data;
}

/** Runs a button's work once at a time and shows what went wrong. */
export function action(work) {
  return async (event) => {
    event.preventDefault();
    const button = event.submitter || event.currentTarget;
    if (button.disabled) return;
    button.disabled = true;
    try {
      await work(event);
    } catch (err) {
      toast(explain(err));
    } finally {
      button.disabled = false;
    }
  };
}
