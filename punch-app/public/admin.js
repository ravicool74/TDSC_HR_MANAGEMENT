import { header, show } from './app.js';
import { openCamera, readLocation, takePhoto, wait } from './device.js';
import { action, api, clock, coord, explain, h, mapLink, metres, percent, shortReason, toast } from './ui.js';

const TABS = { punches: 'Punch record', staff: 'Staff', offices: 'Office', settings: 'Settings' };
let me;
let tab;
let leavePage = () => {};

export async function adminScreen(user) {
  me = user;
  const { offices, staff } = await api('GET', '/api/admin/setup');
  await openTab(!offices.length ? 'offices' : !staff.length ? 'staff' : 'punches');
}

function page(...children) {
  leavePage();
  leavePage = () => {};
  show(header(me.name),
    h('nav', {}, Object.entries(TABS).map(([key, label]) =>
      h('button', { 'aria-current': key === tab ? 'page' : null, onclick: action(() => openTab(key)) }, label))),
    h('main', { className: 'stack' }, ...children));
}

async function openTab(next) {
  const draw = { punches: punchesTab, staff: staffTab, offices: officesTab, settings: settingsTab }[next];
  const data = next === 'punches' ? await api('GET', '/api/admin/punches') : await api('GET', '/api/admin/setup');
  tab = next;
  draw(data);
}

// ---- punch record ----
function punchesTab({ date, punches }) {
  const pick = h('input', { type: 'date', value: date, style: 'width:auto' });
  pick.addEventListener('change', action(async () => {
    if (pick.value) punchesTab(await api('GET', `/api/admin/punches?date=${pick.value}`));
  }));
  const good = punches.filter((p) => p.ok);
  const refused = punches.filter((p) => !p.ok);
  page(
    h('label', { style: 'justify-self:start' }, 'Taareekh', pick),
    h('h2', {}, `${good.length} punch hue`),
    good.length ? h('ul', { className: 'list' }, good.map(punchRow)) : h('p', { className: 'mute' }, 'Is din koi punch nahi hua.'),
    refused.length > 0 && h('h2', {}, `${refused.length} punch roke gaye`),
    refused.length > 0 && h('ul', { className: 'list' }, refused.map(punchRow)));
}

function punchRow(p) {
  return h('li', { className: 'tight' },
    h('div', { className: 'row spread' },
      h('strong', {}, p.name),
      h('span', { className: `num ${p.ok ? 'good' : 'bad'}` }, `${p.ok ? (p.kind === 'in' ? 'In' : 'Out') : shortReason(p.reason)}, ${clock(p.at)}`)),
    p.place && h('p', { className: 'small' }, `${p.place}, ${p.address}`),
    h('p', { className: 'small mute num' }, [
      p.lat !== null && `Lat ${coord(p.lat)}, Long ${coord(p.lng)}`,
      p.distance !== null && `office se ${metres(p.distance)}`,
      p.matchPercent !== null && `face match ${percent(p.matchPercent)}`,
    ].filter(Boolean).join(', ')),
    p.lat !== null && h('a', { className: 'small', href: mapLink(p), target: '_blank', rel: 'noopener noreferrer' }, 'Map par dekhein'));
}

// ---- offices ----
function officesTab({ offices }) {
  page(
    h('div', { className: 'row spread' }, h('h2', {}, 'Office ki location'), h('button', { className: 'main', onclick: () => officeForm() }, 'Office jodein')),
    offices.length
      ? h('ul', { className: 'list' }, offices.map((o) => h('li', { className: 'tight' },
        h('div', { className: 'row spread' }, h('h3', {}, o.name), h('button', { onclick: () => officeForm(o) }, 'Badlein')),
        h('p', { className: 'small' }, o.address),
        h('p', { className: 'small mute num' }, `Lat ${coord(o.lat)}, Long ${coord(o.lng)}, daayra ${metres(o.radius)}`),
        h('a', { className: 'small', href: mapLink(o), target: '_blank', rel: 'noopener noreferrer' }, 'Map par dekhein'))))
      : h('p', { className: 'mute' }, 'Pehle office jodein. Office mein khade hokar location lena sabse sahi rehta hai.'));
}

function officeForm(office) {
  const name = h('input', { value: office?.name ?? '', maxLength: 80, required: true });
  const address = h('textarea', { value: office?.address ?? '', maxLength: 400, rows: 3, required: true });
  const lat = h('input', { value: office?.lat ?? '', inputMode: 'decimal', required: true });
  const lng = h('input', { value: office?.lng ?? '', inputMode: 'decimal', required: true });
  const radius = h('input', { type: 'number', min: 10, max: 5000, value: office?.radius ?? 50, required: true });
  const note = h('p', { className: 'small mute', role: 'status' });
  // Google Maps copies both numbers together, so a pasted pair fills both boxes.
  lat.addEventListener('input', () => {
    const pair = /^\s*(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)\s*$/.exec(lat.value);
    if (pair) [lat.value, lng.value] = pair.slice(1);
  });
  const number = (input) => (input.value.trim() ? Number(input.value) : NaN);
  const point = () => ({ lat: number(lat), lng: number(lng) });

  page(h('form', {
    className: 'stack',
    onsubmit: action(async () => {
      const body = { name: name.value, address: address.value, ...point(), radius: number(radius) };
      await api(office ? 'PUT' : 'POST', office ? `/api/admin/offices/${office.id}` : '/api/admin/offices', body);
      await openTab('offices');
      toast('Office save ho gaya.');
    }),
  },
  h('h2', {}, office ? 'Office badlein' : 'Naya office'),
  h('label', {}, 'Office ka naam', name),
  h('div', { className: 'tight' },
    h('button', {
      type: 'button',
      onclick: action(async () => {
        note.textContent = 'Location le rahe hain. 20 second tak lag sakte hain.';
        try {
          const here = await readLocation({ goodEnough: 8, timeout: 20000 });
          lat.value = coord(here.lat);
          lng.value = coord(here.lng);
          note.textContent = `Location mil gayi. Isme ${metres(here.accuracy)} tak ki galti ho sakti hai.`;
        } catch (err) {
          note.textContent = '';
          throw err;
        }
      }),
    }, 'Main office mein hoon, yahi location lein'), note),
  h('div', { className: 'two' }, h('label', {}, 'Latitude', lat), h('label', {}, 'Longitude', lng)),
  h('label', {}, 'Pata', address),
  h('button', {
    type: 'button',
    onclick: action(async () => { address.value = (await api('POST', '/api/admin/address', point())).address; }),
  }, 'Location se pata bharein'),
  h('p', { className: 'small mute' }, 'Pata © OpenStreetMap contributors se aata hai. Galat ho toh khud theek karein.'),
  h('label', {}, 'Daayra (meter)', radius),
  h('div', { className: 'row' },
    h('button', { className: 'main' }, 'Save karein'),
    h('button', { type: 'button', onclick: action(() => openTab('offices')) }, 'Wapas'))));
}

// ---- staff ----
function staffTab({ staff, offices }) {
  const officeName = Object.fromEntries(offices.map((o) => [o.id, o.name]));
  page(
    h('div', { className: 'row spread' }, h('h2', {}, 'Staff'),
      offices.length > 0 && h('button', { className: 'main', onclick: () => staffForm(offices) }, 'Staff jodein')),
    !offices.length && h('p', { className: 'mute' }, 'Pehle Office tab mein office jodein.'),
    offices.length > 0 && !staff.length && h('p', { className: 'mute' }, 'Abhi koi staff nahi hai.'),
    h('ul', { className: 'list' }, staff.map((s) => h('li', { className: 'tight' },
      h('h3', {}, s.name),
      h('p', { className: 'small mute num' }, `${s.mobile}, ${officeName[s.officeId]}`),
      h('p', { className: `small ${s.hasFace ? 'good' : 'bad'}` }, s.hasFace ? 'Chehra register hai' : 'Chehra register nahi hai'),
      h('div', { className: 'row' },
        h('button', { onclick: () => faceForm(s) }, s.hasFace ? 'Chehra dobara lein' : 'Chehra register karein'),
        h('button', { onclick: () => staffForm(offices, s) }, 'Badlein'))))));
}

/** A delete button that asks for a second tap instead of opening a dialog. */
function deleteButton(label, work) {
  let armed = false;
  return h('button', {
    type: 'button',
    className: 'danger',
    onclick: action(async (event) => {
      if (armed) return work();
      armed = true;
      event.currentTarget.textContent = 'Pakka? Phir se dabayein';
    }),
  }, label);
}

function staffForm(offices, person) {
  const name = h('input', { value: person?.name ?? '', maxLength: 80, required: true });
  const mobile = h('input', { type: 'tel', value: person?.mobile ?? '', inputMode: 'numeric', maxLength: 10, required: true });
  const pin = h('input', { inputMode: 'numeric', maxLength: 6, autocomplete: 'off', required: !person });
  const office = h('select', {}, offices.map((o) => h('option', { value: o.id, selected: o.id === person?.officeId }, o.name)));
  page(h('form', {
    className: 'stack',
    onsubmit: action(async () => {
      const body = { name: name.value, mobile: mobile.value.trim(), pin: pin.value, officeId: Number(office.value) };
      await api(person ? 'PUT' : 'POST', person ? `/api/admin/staff/${person.id}` : '/api/admin/staff', body);
      await openTab('staff');
      toast('Staff save ho gaya.');
    }),
  },
  h('h2', {}, person ? person.name : 'Naya staff'),
  h('label', {}, 'Naam', name),
  h('label', {}, 'Mobile number', mobile),
  h('label', {}, person ? 'Naya PIN (badalna ho tabhi bharein)' : '6 ank ka PIN', pin),
  h('label', {}, 'Office', office),
  h('div', { className: 'row' },
    h('button', { className: 'main' }, 'Save karein'),
    h('button', { type: 'button', onclick: action(() => openTab('staff')) }, 'Wapas')),
  person && h('div', { className: 'row' },
    person.hasFace && deleteButton('Chehre ka data hatayein', async () => {
      await api('DELETE', `/api/admin/staff/${person.id}/face`);
      await openTab('staff');
      toast('Chehre ka data hat gaya.');
    }),
    deleteButton('Staff hatayein', async () => {
      await api('DELETE', `/api/admin/staff/${person.id}`);
      await openTab('staff');
      toast('Staff hat gaya. Purane punch record rahenge.');
    }))));
}

function faceForm(person) {
  const consent = h('input', { type: 'checkbox' });
  const slot = h('div', { className: 'stack' });
  let facing = 'user';
  let close = () => {};
  let leaving = false;

  async function capture() {
    if (!consent.checked) throw Object.assign(new Error(), { code: 'consent_needed' });
    const video = h('video', { playsInline: true, muted: true });
    const cue = h('p', { className: 'cue', role: 'status' }, 'Camera khul raha hai');
    slot.replaceChildren(h('div', { className: `camera ${facing === 'user' ? 'mirror' : ''}`, style: 'width:100%;max-width:420px' }, video, cue));
    slot.scrollIntoView({ block: 'nearest' });
    try {
      close = await openCamera(video, facing);
      if (leaving) return close();
      cue.textContent = 'Chehra gole mein rakhein aur seedha dekhein';
      await wait(2500);
      const photos = [];
      for (let i = 1; i <= 3; i++) {
        if (leaving) return;
        cue.textContent = `Photo ${i} / 3, seedha dekhte rahein`;
        await wait(900);
        photos.push(takePhoto(video));
      }
      close();
      slot.replaceChildren(h('p', { role: 'status' }, 'Chehra register ho raha hai.'));
      await api('POST', `/api/admin/staff/${person.id}/face`, { consent: true, photos });
      if (leaving) return;
      await openTab('staff');
      toast(`${person.name} ka chehra register ho gaya.`);
    } catch (err) {
      close();
      if (!leaving) slot.replaceChildren(h('p', { className: 'notice', role: 'alert' }, explain(err)));
    }
  }

  const camera = h('select', { onchange: () => { facing = camera.value; } },
    h('option', { value: 'user' }, 'Saamne wala (selfie)'), h('option', { value: 'environment' }, 'Peeche wala'));
  page(
    h('h2', {}, `${person.name} ka chehra`),
    h('p', {}, 'Achhi roshni mein, bina mask aur dhoop ke chashme ke, sirf isi employee ko camera ke saamne rakhein.'),
    h('label', { className: 'check' }, consent,
      'Employee ko bataya gaya hai ki chehre ka data sirf punch-in ke liye rakha jayega, aur unhone sahmati di hai.'),
    h('label', {}, 'Camera', camera),
    h('div', { className: 'row' },
      h('button', { className: 'main', onclick: action(capture) }, '3 photo lein'),
      h('button', { onclick: action(() => openTab('staff')) }, 'Wapas')),
    slot);
  leavePage = () => {
    leaving = true;
    close();
  };
}

// ---- settings ----
function settingsTab({ settings }) {
  const match = h('input', { type: 'number', min: 60, max: 99, value: settings.matchPercent, required: true });
  const accuracy = h('input', { type: 'number', min: 10, max: 1000, value: settings.maxAccuracy, required: true });
  const turn = h('input', { type: 'checkbox', checked: settings.headTurn });
  page(h('form', {
    className: 'stack',
    onsubmit: action(async () => {
      await api('POST', '/api/admin/settings', { matchPercent: Number(match.value), maxAccuracy: Number(accuracy.value), headTurn: turn.checked });
      toast('Settings save ho gayi.');
    }),
  },
  h('h2', {}, 'Settings'),
  h('label', {}, 'Kam se kam face match (%)', match),
  h('label', {}, 'GPS ki galti kitne meter tak chalegi', accuracy),
  h('label', { className: 'check' }, turn, 'Punch ke samay sir ghumwayein, taaki kisi ki photo dikhakar punch na ho.'),
  h('p', { className: 'small mute' }, 'Har office ka daayra Office tab mein badlein.'),
  h('button', { className: 'main', style: 'justify-self:start' }, 'Save karein')));
}
