'use strict';

const EARTH_RADIUS_M = 6371008.8;
const rad = (deg) => (deg * Math.PI) / 180;

/** Great-circle distance between two {lat, lng} points, in metres. */
function distanceMetres(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

const inRange = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

function isPoint(p) {
  return Boolean(p) && inRange(p.lat, -90, 90) && inRange(p.lng, -180, 180);
}

/**
 * Decides whether a GPS reading counts as "at the office".
 * A reading too vague to prove anything is refused rather than guessed at.
 */
function checkLocation(reading, office, maxAccuracy) {
  if (!isPoint(reading) || !inRange(reading.accuracy, 0, 1e7)) {
    return { ok: false, reason: 'location_missing' };
  }
  const distance = distanceMetres(reading, office);
  if (reading.accuracy > maxAccuracy) return { ok: false, reason: 'location_vague', distance };
  if (distance > office.radius) return { ok: false, reason: 'too_far', distance };
  return { ok: true, distance };
}

/** Looks up a street address for an office. Staff positions are never sent here. */
async function lookupAddress({ lat, lng }) {
  const url = new URL(process.env.GEOCODER_URL || 'https://nominatim.openstreetmap.org/reverse');
  url.search = new URLSearchParams({ format: 'jsonv2', lat, lon: lng, 'accept-language': 'en' });
  const res = await fetch(url, {
    headers: { 'User-Agent': 'office-punch-app/1.0' },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Address lookup failed with ${res.status}`);
  return (await res.json()).display_name || '';
}

module.exports = { distanceMetres, isPoint, checkLocation, lookupAddress };
