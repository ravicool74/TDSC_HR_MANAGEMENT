'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const jpeg = require('jpeg-js');
const face = require('../lib/face');

test('80% sits on the 0.5 distance line', () => {
  assert.equal(face.matchPercent(0), 100);
  assert.equal(face.matchPercent(0.5), 80);
  assert.ok(face.matchPercent(0.501) < 80);
  assert.equal(face.matchPercent(1.2), 0);
});

test('head turn must be far enough and to the asked side', () => {
  assert.equal(face.hasTurned(0, 0.2, 'left'), true);
  assert.equal(face.hasTurned(0, 0.2, 'right'), false);
  assert.equal(face.hasTurned(0, -0.2, 'right'), true);
  assert.equal(face.hasTurned(0.05, 0.1, 'left'), false);
});

test('a photo without a face, or a file that is not a photo, is refused', async () => {
  const blank = jpeg.encode({ width: 480, height: 640, data: Buffer.alloc(480 * 640 * 4, 128) }, 80).data;
  await assert.rejects(face.readFace(`data:image/jpeg;base64,${blank.toString('base64')}`), { code: 'no_face' });
  await assert.rejects(face.readFace('data:image/jpeg;base64,AAAA'), { code: 'bad_photo' });
  await assert.rejects(face.readFace(null), { code: 'bad_photo' });
});

test('a small photo keeps its shape and colours', () => {
  const data = Buffer.alloc(480 * 640 * 4, 255);
  for (let i = 0; i < 480 * 320; i++) data.set([200, 40, 40], i * 4);
  const small = face.thumbnail(`data:image/jpeg;base64,${jpeg.encode({ width: 480, height: 640, data }, 90).data.toString('base64')}`);
  const got = jpeg.decode(small);
  assert.deepEqual([got.width, got.height], [240, 320]);
  assert.ok(Math.abs(got.data[0] - 200) < 8 && got.data[1] < 60);
  assert.ok(got.data[(310 * 240 + 100) * 4 + 1] > 245);
});
