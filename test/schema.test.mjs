import test from 'node:test';
import assert from 'node:assert/strict';
import { valueType } from '../public/schema.js';

test('a plain type is used as it is', () => {
  assert.deepEqual(valueType({ type: 'string' }), { type: 'string', nullable: false });
});

test('an optional value keeps the control of its type', () => {
  assert.deepEqual(valueType({ type: ['integer', 'null'] }), { type: 'integer', nullable: true });
  assert.deepEqual(valueType({ type: ['null', 'array'] }), { type: 'array', nullable: true });
});

test('several types or none have no single control', () => {
  assert.deepEqual(valueType({ type: ['string', 'number'] }), { type: undefined, nullable: false });
  assert.deepEqual(valueType({}), { type: undefined, nullable: false });
});
