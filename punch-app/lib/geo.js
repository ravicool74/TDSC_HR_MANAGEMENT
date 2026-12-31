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

const NUM = String.raw`(-?\d{1,3}(?:\.\d+)?)`;
const PAIR = new RegExp(`^${NUM}\\s*,\\s*${NUM}$`);

/** The exact point in a Google Maps address, the pin first and the middle of the map last. */
function pointInUrl(url) {
  const whole = decodeURIComponent(url.href);
  const pins = [...whole.matchAll(new RegExp(`!3d${NUM}!4d${NUM}`, 'g'))];
  const asked = ['q', 'query', 'destination', 'll'].map((k) => PAIR.exec((url.searchParams.get(k) || '').replace(/^loc:/, '').trim()));
  const inPath = /\/(?:search|place|dir)\/+([^/@]+)/.exec(decodeURIComponent(url.pathname))?.[1].replace(/\+/g, ' ').trim();
  const exact = pins.at(-1) || asked.find(Boolean) || PAIR.exec(inPath || '');
  const found = exact || new RegExp(`/@${NUM},${NUM}`).exec(whole);
  return found ? { lat: Number(found[1]), lng: Number(found[2]), ...(!exact && { rough: true }) } : null;
}

/** "25°11'50.6\"N 85°31'12.0\"E", the way Google Maps writes a dropped pin. */
function pointInDegrees(text) {
  const parts = [...text.matchAll(/(\d{1,3})°\s*(\d{1,2})['′]\s*(\d{1,2}(?:\.\d+)?)["″]\s*([NSEW])/g)];
  if (parts.length !== 2 || !/[NS]/.test(parts[0][4]) || !/[EW]/.test(parts[1][4])) return null;
  const [lat, lng] = parts.map(([, d, m, s, side]) => (Number(d) + m / 60 + s / 3600) * (/[SW]/.test(side) ? -1 : 1));
  return { lat, lng };
}

const isGoogleMaps = ({ protocol, hostname, pathname }) =>
  protocol === 'https:' &&
  (hostname === 'maps.app.goo.gl' || (hostname === 'goo.gl' && pathname.startsWith('/maps')) || /^(www\.|maps\.)?google\.(com|co\.in)$/.test(hostname));

/**
 * Reads the point from what someone copied in Google Maps: two numbers, a pin or a link.
 * Short links are followed, but only from one Google Maps address to another.
 */
async function readMapLink(text, get = fetch) {
  const pair = PAIR.exec(text.replace(/^\(|\)$/g, '').trim());
  const typed = pair ? { lat: Number(pair[1]), lng: Number(pair[2]) } : pointInDegrees(text);
  if (typed) return typed;
  const link = /https?:\/\/\S+/.exec(text)?.[0];
  if (!link) return null;
  let url = new URL(link.replace(/^http:/, 'https:'));
  for (let hop = 0; hop < 5; hop++) {
    if (!isGoogleMaps(url)) return null;
    const point = pointInUrl(url);
    if (point) return point;
    if (!url.hostname.endsWith('goo.gl')) break;
    const res = await get(url, { redirect: 'manual', signal: AbortSignal.timeout(8000) });
    const next = res.headers.get('location');
    if (!next) break;
    url = new URL(next, url);
    // Google may ask for cookie consent first. The map's address is inside that one.
    if (url.hostname === 'consent.google.com' && url.searchParams.get('continue')) url = new URL(url.searchParams.get('continue'));
  }
  return { address: (url.searchParams.get('q') || '').slice(0, 400) };
}

module.exports = { distanceMetres, isPoint, checkLocation, lookupAddress, readMapLink };
