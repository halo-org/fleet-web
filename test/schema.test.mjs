import test from 'node:test';
import assert from 'node:assert/strict';
import { schemaSummary, valueType } from '../public/schema.js';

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

test('a schema is put in words', () => {
  assert.equal(schemaSummary({ type: 'string' }), 'Text');
  assert.equal(schemaSummary({ type: 'boolean' }), 'On or off');
  assert.equal(
    schemaSummary({ type: 'integer', minimum: 1, maximum: 20 }),
    'Whole number, 1 to 20',
  );
  assert.equal(
    schemaSummary({ type: ['integer', 'null'], minimum: 0, default: 65536 }),
    'Whole number, 0 or more, optional. Default 65536',
  );
  assert.equal(
    schemaSummary({
      oneOf: [
        { const: 'low', title: 'Low' },
        { const: 'high', title: 'High' },
      ],
      default: 'high',
    }),
    'One of Low, High. Default High',
  );
  assert.equal(
    schemaSummary({ type: 'string', format: 'uri', maxLength: 200 }),
    'Web address, up to 200 characters',
  );
  assert.equal(
    schemaSummary({ type: ['array', 'null'], items: { type: 'string' } }),
    'List of text, optional',
  );
  assert.equal(
    schemaSummary({ type: 'array', uniqueItems: true, items: { enum: ['read', 'write'] } }),
    'Any of read, write',
  );
  assert.equal(
    schemaSummary({ type: 'array', items: { enum: ['read', 'write'] } }),
    'List, each one of read, write',
  );
  assert.equal(schemaSummary({ type: 'object', additionalProperties: true }), 'JSON object');
  assert.equal(schemaSummary({}), 'Any value');
});

test('a schema that says more than a line can is left to be shown in full', () => {
  for (const schema of [
    { type: 'string', pattern: '^a' },
    { type: 'integer', multipleOf: 2 },
    { type: 'object', additionalProperties: false },
    { type: ['string', 'number'] },
    { type: 'string', format: 'uuid' },
    { type: 'string', minimum: 1 },
    { type: 'array', uniqueItems: true, items: { type: 'string' } },
    { type: 'array', items: { type: 'string', default: 'ABC' } },
    { type: 'array', items: { type: ['string', 'null'] } },
    { type: 'array', items: { type: 'object', required: ['a'] } },
    { type: 'object', default: { a: 1 } },
    { oneOf: 'abc' },
    { oneOf: [{ type: 'string' }, { type: 'number' }] },
  ])
    assert.equal(schemaSummary(schema), null, JSON.stringify(schema));
});
