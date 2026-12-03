import { test } from 'node:test';
import assert from 'node:assert/strict';
import { followPosition, glideTop, switchedPosition } from '../public/scroll.js';

const view = { scrollTop: 1000, scrollHeight: 1800, clientHeight: 800 };

test('following scrolls to the end while the newest response fits', () => {
  assert.deepEqual(followPosition({ ...view, scrollHeight: 1900, responseTop: 1400 }), {
    top: 1100,
    follow: true,
    smooth: false,
  });
});

test('a streaming response stops at its top and releases following', () => {
  assert.deepEqual(followPosition({ ...view, scrollHeight: 1850, responseTop: 1030 }), {
    top: 1030,
    follow: false,
    smooth: false,
  });
});

test('a large response whose start is visible does not move the view', () => {
  assert.deepEqual(followPosition({ ...view, scrollHeight: 2600, responseTop: 1400 }), {
    top: 1000,
    follow: false,
    smooth: false,
  });
});

test('a large response that starts low glides to its start', () => {
  assert.deepEqual(followPosition({ ...view, scrollHeight: 3000, responseTop: 1700 }), {
    top: 1700,
    follow: false,
    smooth: true,
  });
});

test('a response already scrolled past keeps following to the end', () => {
  assert.deepEqual(
    followPosition({ ...view, scrollTop: 1600, scrollHeight: 2600, responseTop: 1500 }),
    { top: 1800, follow: true, smooth: false },
  );
});

test('following never scrolls back up when content shrinks', () => {
  assert.deepEqual(followPosition({ ...view, scrollHeight: 1700 }), {
    top: 1000,
    follow: true,
    smooth: false,
  });
});

test('switching views keeps the reader at the end or at the same event', () => {
  assert.deepEqual(switchedPosition({ end: true }, undefined, false), { end: true });
  assert.deepEqual(switchedPosition({ cursor: '40', offset: 120 }, undefined, false), {
    cursor: '40',
    offset: 120,
  });
  // Partway through a long message, the other view starts at that message.
  assert.deepEqual(switchedPosition({ cursor: '40', offset: -900 }, undefined, false), {
    cursor: '40',
    offset: 0,
  });
});

test('switching back without scrolling returns to the exact position', () => {
  const saved = { cursor: '40', offset: -900 };
  const here = { cursor: '40', offset: 0 };
  assert.equal(switchedPosition(here, saved, true), saved);
  assert.deepEqual(switchedPosition(here, saved, false), here);
});

test('a glide eases out and arrives when its time is up', () => {
  const tops = [0, 40, 80, 120, 160, 200, 240, 280, 320, 400].map((time) =>
    glideTop(0, 2000, time),
  );
  assert.equal(tops[0], 0);
  assert.equal(tops.at(-2), 2000);
  assert.equal(tops.at(-1), 2000);
  const steps = tops.slice(1, -1).map((top, index) => top - tops[index]);
  assert.ok(steps.every((step, index) => index === 0 || step <= steps[index - 1]));
  assert.ok(tops[1] > 2000 * 0.3, `the first frames cover ground, at ${tops[1]}`);
});

test('a glide reaches a target that keeps moving', () => {
  let end = 1000;
  let top = 0;
  for (let time = 0; time <= 320; time += 16) {
    end += 40;
    top = glideTop(0, end, time);
    assert.ok(top <= end);
  }
  assert.equal(top, end);
});

test('a glide does not move before it starts', () => {
  assert.equal(glideTop(500, 2000, -8), 500);
  assert.equal(glideTop(500, 2000, 0), 500);
  assert.equal(glideTop(2000, 500, 160) > 500, true);
});
