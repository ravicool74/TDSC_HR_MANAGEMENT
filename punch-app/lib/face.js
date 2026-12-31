'use strict';

const path = require('node:path');
const jpeg = require('jpeg-js');

// The face library reports a distance between two faces: 0 is identical, and
// about 0.5 is where the same person stops and other people start. The match
// percentage is set so that 80% sits exactly on that 0.5 line.
const LINE_DISTANCE = 0.5;
const LINE_PERCENT = 80;

// The turned photo is harder to match, so it gets the library's own 0.6 limit.
const TURNED_MAX_DISTANCE = 0.6;
const MIN_TURN = 0.12;
const MAX_FRONT_YAW = 0.2;
const MIN_FACE_WIDTH = 90;

class FaceError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

function matchPercent(distance) {
  const pct =
    distance <= LINE_DISTANCE
      ? 100 - ((100 - LINE_PERCENT) * distance) / LINE_DISTANCE
      : LINE_PERCENT * (1 - (distance - LINE_DISTANCE) / LINE_DISTANCE);
  return Math.max(0, pct);
}

function faceDistance(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += (a[i] - b[i]) ** 2;
  return Math.sqrt(sum);
}

const bestDistance = (face, saved) => Math.min(...saved.map((s) => faceDistance(face, s)));

/**
 * How far the head is turned, from where the nose sits between the eyes.
 * Positive means turned to the person's own left in an unmirrored photo.
 * Tilting a flat printed photo barely changes this, which is why it is used.
 */
function headTurn(points) {
  const [nose, right, left] = [points[30], points[36], points[45]];
  return (nose.x - (right.x + left.x) / 2) / (left.x - right.x);
}

function hasTurned(frontYaw, turnedYaw, side) {
  const change = turnedYaw - frontYaw;
  return (side === 'left' ? change : -change) >= MIN_TURN;
}

let engine;
function load() {
  engine ??= (async () => {
    const tf = require('@tensorflow/tfjs');
    const wasm = require('@tensorflow/tfjs-backend-wasm');
    const faceapi = require('@vladmandic/face-api/dist/face-api.node-wasm.js');
    wasm.setThreadsCount(1);
    wasm.setWasmPaths(path.dirname(require.resolve('@tensorflow/tfjs-backend-wasm/package.json')) + '/dist/');
    await tf.setBackend('wasm');
    await tf.ready();
    const models = path.join(path.dirname(require.resolve('@vladmandic/face-api/package.json')), 'model');
    for (const net of ['tinyFaceDetector', 'faceLandmark68Net', 'faceRecognitionNet']) {
      await faceapi.nets[net].loadFromDisk(models);
    }
    return { tf, faceapi };
  })();
  return engine;
}

function decode(dataUrl) {
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(typeof dataUrl === 'string' ? dataUrl : '');
  if (!m) throw new FaceError('bad_photo');
  try {
    return jpeg.decode(Buffer.from(m[1], 'base64'), {
      useTArray: true,
      formatAsRGBA: false,
      maxResolutionInMP: 2,
      maxMemoryUsageInMB: 64,
    });
  } catch {
    throw new FaceError('bad_photo');
  }
}

/** A small JPEG of a photo, to keep with a record. */
function thumbnail(dataUrl, width = 240) {
  const from = decode(dataUrl);
  const height = Math.round((from.height * width) / from.width);
  const data = Buffer.alloc(width * height * 4, 255);
  for (let y = 0; y < height; y++) {
    const [top, bottom] = [Math.floor((y * from.height) / height), Math.max(Math.ceil(((y + 1) * from.height) / height), 1)];
    for (let x = 0; x < width; x++) {
      const [left, right] = [Math.floor((x * from.width) / width), Math.max(Math.ceil(((x + 1) * from.width) / width), 1)];
      for (let c = 0; c < 3; c++) {
        let sum = 0;
        for (let j = top; j < bottom; j++) for (let i = left; i < right; i++) sum += from.data[(j * from.width + i) * 3 + c];
        data[(y * width + x) * 4 + c] = sum / ((bottom - top) * (right - left));
      }
    }
  }
  return jpeg.encode({ data, width, height }, 80).data;
}

// One photo at a time keeps memory flat when many people punch in together.
let queue = Promise.resolve();
function readFace(dataUrl) {
  const job = queue.then(() => analyse(dataUrl));
  queue = job.catch(() => {});
  return job;
}

async function analyse(dataUrl) {
  const image = decode(dataUrl);
  const { tf, faceapi } = await load();
  const tensor = tf.tensor3d(image.data, [image.height, image.width, 3], 'int32');
  try {
    const faces = await faceapi
      .detectAllFaces(tensor, new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.5 }))
      .withFaceLandmarks()
      .withFaceDescriptors();
    if (faces.length === 0) throw new FaceError('no_face');
    if (faces.length > 1) throw new FaceError('many_faces');
    const [face] = faces;
    if (face.detection.box.width < MIN_FACE_WIDTH) throw new FaceError('face_too_small');
    return { descriptor: Array.from(face.descriptor), yaw: headTurn(face.landmarks.positions) };
  } finally {
    tensor.dispose();
  }
}

/** Reads the enrolment photos and makes sure they all show one person. */
async function readEnrolment(photos) {
  const faces = [];
  for (const [i, photo] of photos.entries()) {
    try {
      const face = await readFace(photo);
      if (Math.abs(face.yaw) > MAX_FRONT_YAW) throw new FaceError('look_straight');
      faces.push(face.descriptor);
    } catch (err) {
      // Which photo it was, so that only that one has to be taken again.
      if (err instanceof FaceError) err.photo = i + 1;
      throw err;
    }
  }
  for (const f of faces) {
    if (faceDistance(f, faces[0]) > LINE_DISTANCE) throw new FaceError('photos_differ');
  }
  return faces;
}

/** True when a face is at least as near to one of these other people as to its own saved photos. */
const nearerToOther = (face, saved, others) => others.some((other) => bestDistance(face, other) <= bestDistance(face, saved));

/**
 * Compares a punch with the saved face. `turned` is null when the head-turn check is off.
 * `lookalikes` holds the saved faces of people who look like this person: the punch must be nearer to its own.
 */
async function verify({ front, turned, side, saved, lookalikes = [], minPercent }) {
  const face = await readFace(front);
  if (Math.abs(face.yaw) > MAX_FRONT_YAW) throw new FaceError('look_straight');
  const percent = matchPercent(bestDistance(face.descriptor, saved));
  if (percent < minPercent) return { ok: false, reason: 'face_mismatch', percent };
  if (nearerToOther(face.descriptor, saved, lookalikes)) return { ok: false, reason: 'face_like_other', percent };
  if (!turned) return { ok: true, percent };

  // The front photo was just matched and shares the same light, so it may vouch for the turned one.
  const known = [...saved, face.descriptor];
  for (const photo of turned) {
    let other;
    try {
      other = await readFace(photo);
    } catch (err) {
      if (err instanceof FaceError) continue;
      throw err;
    }
    if (hasTurned(face.yaw, other.yaw, side) && bestDistance(other.descriptor, known) <= TURNED_MAX_DISTANCE) {
      return { ok: true, percent };
    }
  }
  return { ok: false, reason: 'no_head_turn', percent };
}

module.exports = { FaceError, load, thumbnail, matchPercent, faceDistance, bestDistance, nearerToOther, headTurn, hasTurned, readFace, readEnrolment, verify };
