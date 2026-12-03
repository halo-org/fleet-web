import test from 'node:test';
import assert from 'node:assert/strict';
import { briefEntries, briefValue, isBlock } from '../public/values.js';

test('short values sit beside their names and longer ones get their own lines', () => {
  assert.equal(isBlock('notes/today.txt'), false);
  assert.equal(isBlock('first\nsecond'), true);
  assert.equal(isBlock('x'.repeat(81)), true);
  assert.equal(isBlock(42), false);
  assert.equal(isBlock(null), false);
  assert.equal(isBlock([]), false);
  assert.equal(isBlock({}), false);
  assert.equal(isBlock(['helper', 'research*']), false);
  assert.equal(isBlock(['first\nsecond']), true);
  assert.equal(isBlock([{ a: 1 }]), true);
  assert.equal(isBlock(Array(40).fill('item')), true);
  assert.equal(isBlock({ a: 1 }), true);
});

test('a value is named in a few words', () => {
  assert.equal(briefValue('bash'), 'bash');
  assert.equal(briefValue(5), '5');
  assert.equal(briefValue(null), 'null');
  assert.equal(briefValue(['a', 2]), 'a, 2');
  assert.equal(briefValue([{ a: 1 }]), '1 item');
  assert.equal(briefValue(Array(5000).fill('x')), '5000 items');
  assert.equal(briefValue([]), 'empty list');
  assert.equal(briefValue({ a: 1, b: 2 }), '2 fields');
  assert.equal(briefValue({}), 'empty');
});

test('an object is summarised by its entries', () => {
  assert.equal(briefEntries({ role: 'helper', depth: 2 }), 'role helper · depth 2');
  assert.equal(briefEntries({ limits: { cpu: 1 } }), 'limits 1 field');
  assert.equal(briefEntries({}), '');
  assert.equal(briefEntries(['a', 'b']), 'a, b');
  const many = Object.fromEntries(Array.from({ length: 500 }, (_, index) => [`k${index}`, index]));
  assert.equal(briefEntries(many).split(' · ').length, 12);
});
