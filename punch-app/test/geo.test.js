'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { checkLocation, distanceMetres, readMapLink } = require('../lib/geo');

const office = { lat: 25.6, lng: 85.1, radius: 50 };
const north = (metres) => ({ lat: office.lat + metres / 111195, lng: office.lng, accuracy: 10 });

test('distance matches a known value', () => {
  // One degree of latitude is about 111.2 km.
  assert.ok(Math.abs(distanceMetres({ lat: 25, lng: 85 }, { lat: 26, lng: 85 }) - 111195) < 5);
});

test('49 m is inside a 50 m radius and 51 m is outside', () => {
  assert.equal(checkLocation(north(49), office, 100).ok, true);
  assert.equal(checkLocation(north(51), office, 100).reason, 'too_far');
});

test('vague or missing readings are refused', () => {
  assert.equal(checkLocation({ ...north(0), accuracy: 101 }, office, 100).reason, 'location_vague');
  for (const bad of [{}, { lat: '25.6', lng: 85.1, accuracy: 5 }, { lat: 25.6, lng: 85.1 }, { lat: 99, lng: 85.1, accuracy: 5 }]) {
    assert.equal(checkLocation(bad, office, 100).reason, 'location_missing');
  }
});

test('reads the point from what Google Maps lets people copy', async () => {
  const none = () => assert.fail('no request expected');
  const P = { lat: 25.1973, lng: 85.5186 };
  for (const text of [
    '25.1973, 85.5186', '(25.1973, 85.5186)', 'https://www.google.com/maps?q=25.1973,85.5186', 'https://maps.google.com/?q=25.1973%2C85.5186',
    'https://www.google.com/maps/search/?api=1&query=25.1973,85.5186', 'https://www.google.com/maps/search/25.1973,+85.5186?entry=tts',
    'https://www.google.com/maps/place/Office/@25.1,85.4,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d25.1973!4d85.5186',
    'My office\nhttps://www.google.co.in/maps/place/Office/@25.1,85.4,17z/data=!8m2!3d25.1973!4d85.5186',
  ]) assert.deepEqual(await readMapLink(text, none), P, text);
  assert.deepEqual(await readMapLink('https://www.google.com/maps/@25.1973,85.5186,17z', none), { ...P, rough: true });
  const pin = await readMapLink(`25°11'50.3"N 85°31'07.0"E`, none);
  assert.ok(Math.abs(pin.lat - 25.19731) < 1e-4 && Math.abs(pin.lng - 85.51861) < 1e-4);
});

test('follows short map links, and never leaves Google Maps', async () => {
  const to = (location) => async () => new Response(null, { status: 302, headers: { location } });
  const short = 'https://maps.app.goo.gl/abc123';
  assert.deepEqual(await readMapLink(short, to('https://www.google.com/maps/place/A/data=!3d25.1973!4d85.5186')), { lat: 25.1973, lng: 85.5186 });
  assert.deepEqual(await readMapLink(short, to('https://maps.google.com/maps?q=Office,+Bihar+Sharif&ftid=0x0:0x1')), { address: 'Office, Bihar Sharif' });
  assert.equal(await readMapLink(short, to('http://169.254.169.254/latest')), null);
  assert.equal(await readMapLink('https://google.com.evil.example/maps/@1.1,2.2', () => assert.fail('no request expected')), null);
});
