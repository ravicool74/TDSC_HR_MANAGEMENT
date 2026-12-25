import { adminScreen } from './admin.js';
import { openCamera, readLocation, takePhoto, wait } from './device.js';
import { action, api, clock, coord, explain, facts, h, longDate, metres, percent } from './ui.js';

const app = document.getElementById('app');

export function show(...children) {
  app.replaceChildren(...children);
  window.scrollTo(0, 0);
}

export function header(name) {
  return h('header', {},
    h('img', { src: 'logo.png', alt: 'TDSC' }),
    h('div', {}, h('h1', {}, name), h('p', { className: 'small mute' }, longDate(Date.now()))),
    h('button', { onclick: action(async () => { await api('POST', '/api/logout', {}); start(); }) }, 'Logout'));
}

function loginScreen() {
  app.className = '';
  const mobile = h('input', { type: 'tel', inputMode: 'numeric', autocomplete: 'username', maxLength: 10, required: true });
  const pin = h('input', { type: 'password', inputMode: 'numeric', autocomplete: 'current-password', maxLength: 6, required: true });
  show(
    h('header', {}, h('img', { src: 'logo.png', alt: 'TDSC' }), h('div', {}, h('h1', {}, 'TDSC Punch-in'))),
    h('form', {
      className: 'stack',
      onsubmit: action(async () => {
        await api('POST', '/api/login', { mobile: mobile.value.trim(), pin: pin.value });
        await start();
      }),
    },
    h('h2', {}, 'Login karein'),
    h('label', {}, 'Mobile number', mobile),
    h('label', {}, '6 ank ka PIN', pin),
    h('button', { className: 'main big' }, 'Login')));
}

const verb = (kind) => (kind === 'in' ? 'Punch In' : 'Punch Out');

function staffScreen(me, top) {
  app.className = '';
  const blocked = !me.office ? 'no_office' : !me.hasFace ? 'no_saved_face' : null;
  show(header(me.name), h('div', { className: 'stack' },
    top,
    me.office && h('section', { className: 'card tight' },
      h('p', { className: 'small mute' }, 'Aapka office'),
      h('h2', {}, me.office.name),
      h('p', { className: 'small' }, me.office.address),
      h('p', { className: 'small mute' }, `Punch sirf ${metres(me.office.radius)} ke andar hoga.`)),
    blocked
      ? h('p', { className: 'notice' }, explain({ code: blocked }))
      : h('button', { className: 'main big', onclick: () => punch(me) }, verb(me.next)),
    h('section', { className: 'tight' },
      h('h3', {}, 'Aaj ke punch'),
      me.today.length
        ? h('ul', { className: 'list' }, me.today.map((p) =>
          h('li', { className: 'row spread' }, h('span', {}, `${verb(p.kind)}, ${p.place}`), h('strong', { className: 'num' }, clock(p.at)))))
        : h('p', { className: 'mute' }, 'Aaj abhi koi punch nahi hua.'))));
}

function progress(title, detail) {
  return h('section', { className: 'card tight', role: 'status' }, h('h2', {}, title), h('p', { className: 'mute' }, detail));
}

async function punch(me) {
  let closeCamera = () => {};
  try {
    show(header(me.name), progress('Location dekh rahe hain', 'Is mein 12 second tak lag sakte hain.'));
    const first = await readLocation();
    const task = await api('POST', '/api/punch/start', first);

    const video = h('video', { playsInline: true, muted: true });
    const cue = h('p', { className: 'cue', role: 'status' }, 'Camera khul raha hai');
    const frame = h('div', { className: 'camera mirror' }, video, cue);
    show(header(me.name), h('div', { className: 'stack' },
      h('p', { className: 'good' }, `Location sahi hai. Aap ${task.place} se ${metres(task.distance)} par hain.`), frame));
    closeCamera = await openCamera(video, 'user');

    cue.textContent = 'Chehra gole mein rakhein aur seedha dekhein';
    await wait(2500);
    const front = takePhoto(video);

    const turned = [];
    if (task.turn) {
      cue.textContent = `Ab sir dheere se apne ${task.turn === 'left' ? 'baayein (left)' : 'daayein (right)'} ghumayein`;
      frame.append(h('span', { className: `arrow ${task.turn}`, ariaHidden: 'true' }, task.turn === 'left' ? '←' : '→'));
      for (const pause of [1600, 700, 700]) {
        await wait(pause);
        turned.push(takePhoto(video));
      }
    }
    closeCamera();
    show(header(me.name), progress('Chehra mila rahe hain', 'Bas kuch second rukiye.'));
    const second = await readLocation({ goodEnough: Math.max(20, first.accuracy), timeout: 8000 });
    const { punch: done } = await api('POST', '/api/punch/finish', { challengeId: task.challengeId, front, turned, ...second });

    staffScreen(await api('GET', '/api/me'), h('section', { className: 'card done stack', role: 'status' },
      h('h2', {}, `${verb(done.kind)} ho gaya, ${clock(done.at)}`),
      facts([
        ['Jagah', done.place],
        ['Pata', done.address],
        ['Latitude', coord(done.lat)],
        ['Longitude', coord(done.lng)],
        ['Office se doori', metres(done.distance)],
        ['Face match', percent(done.matchPercent)],
      ])));
  } catch (err) {
    closeCamera();
    if (err.code === 'login_needed') return start();
    staffScreen(me, h('section', { className: 'notice tight', role: 'alert' },
      h('h2', {}, `${verb(me.next)} nahi hua`), h('p', {}, explain(err))));
  }
}

export async function start() {
  try {
    const me = await api('GET', '/api/me');
    if (me.role === 'admin') {
      app.className = 'wide';
      await adminScreen(me);
    } else staffScreen(me);
  } catch (err) {
    if (err.code === 'login_needed') return loginScreen();
    show(h('div', { className: 'stack', style: 'padding-top:24px' },
      h('p', { className: 'notice' }, explain(err)), h('button', { onclick: start }, 'Phir koshish karein')));
  }
}

start();
