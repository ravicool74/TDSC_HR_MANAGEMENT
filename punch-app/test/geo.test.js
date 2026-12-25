'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { checkLocation, distanceMetres } = require('../lib/geo');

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
