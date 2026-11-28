import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { flightTransform, sparkOffsets } from '../js/effects.js';
import { CORRECT_NOTES, WRONG_NOTES } from '../js/sound.js';

const rect = (x, y, width, height) => ({ x, y, width, height });
const close = (a, b) => Math.abs(a - b) < 1e-9;

describe('flightTransform', () => {
  it('lands the text centre on the target centre', () => {
    const box = rect(100, 300, 200, 100);
    const text = rect(120, 340, 160, 40);
    const target = rect(80, 20, 120, 20);
    const { dx, dy, scale } = flightTransform(box, text, target);
    // Where the text centre ends up after scaling about the box centre and moving.
    const cx = 200 + dx + scale * (200 - 200);
    const cy = 350 + dy + scale * (360 - 350);
    assert.ok(close(cx, 140) && close(cy, 30), `landed at ${cx}, ${cy}`);
  });

  it('scales the text to the target height', () => {
    assert.equal(flightTransform(rect(0, 0, 100, 60), rect(0, 10, 100, 40), rect(0, 0, 50, 20)).scale, 0.5);
  });
});

describe('sparkOffsets', () => {
  it('spreads sparks evenly around the tap', () => {
    const offsets = sparkOffsets(8, 30, 30);
    const sum = offsets.reduce(([sx, sy], [x, y]) => [sx + x, sy + y], [0, 0]);
    assert.ok(Math.abs(sum[0]) <= 2 && Math.abs(sum[1]) <= 2, `off-centre by ${sum}`);
  });

  it('alternates near and far', () => {
    const [far, near] = sparkOffsets(4, 10, 50).map(([x, y]) => Math.round(Math.hypot(x, y)));
    assert.deepEqual([far, near], [50, 10]);
  });
});

describe('answer sounds', () => {
  it('are short enough not to overlap the next answer', () => {
    for (const notes of [CORRECT_NOTES, WRONG_NOTES]) {
      const end = Math.max(...notes.map((n) => n.at + n.dur));
      assert.ok(end < 0.6, `lasts ${end}s`);
    }
  });

  it('give every note time to fade in before it fades out', () => {
    for (const n of [...CORRECT_NOTES, ...WRONG_NOTES]) assert.ok(n.dur > 0.012 && n.peak > 0 && n.peak <= 0.3);
  });

  it('rise for a right answer and fall for a wrong one', () => {
    assert.ok(CORRECT_NOTES[1].freq > CORRECT_NOTES[0].freq);
    assert.ok(WRONG_NOTES.every((n) => n.glideTo < n.freq));
    assert.ok(WRONG_NOTES[1].freq < WRONG_NOTES[0].freq);
  });
});
