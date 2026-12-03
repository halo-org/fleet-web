import test from 'node:test';
import assert from 'node:assert/strict';
import { fieldKind, parseLines, schemaSummary, valueType } from '../public/schema.js';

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

const record = {
  type: 'object',
  properties: { name: { type: 'string' } },
  required: ['name'],
  additionalProperties: false,
};

test('a schema chooses the control its value is edited with', () => {
  assert.equal(fieldKind({ enum: ['a', 'b'] }), 'choice');
  assert.equal(fieldKind({ type: ['boolean', 'null'] }), 'toggle');
  assert.equal(fieldKind({ type: ['integer', 'null'] }), 'text');
  assert.equal(fieldKind({ type: ['array', 'null'], items: { type: 'string' } }), 'lines');
  assert.equal(
    fieldKind({ type: 'array', uniqueItems: true, items: { enum: ['read', 'write'] } }),
    'options',
  );
  assert.equal(fieldKind({ type: 'array', items: record }), 'entries');
  assert.equal(fieldKind(record), 'group');
  assert.equal(fieldKind({ type: 'object', additionalProperties: record }), 'map');
});

test('values without a schema to lay them out keep the JSON field', () => {
  assert.equal(fieldKind({}), 'json');
  assert.equal(fieldKind({ type: 'object' }), 'json');
  assert.equal(fieldKind({ type: 'object', properties: {} }), 'json');
  assert.equal(fieldKind({ type: 'array' }), 'json');
  assert.equal(fieldKind({ type: 'array', items: { type: 'array' } }), 'json');
  // Fields could not hold what an open object or one with no properties may hold.
  const open = { type: 'object', properties: { name: { type: 'string' } } };
  const bare = { type: 'object', properties: {}, additionalProperties: false };
  assert.equal(fieldKind(open), 'json');
  assert.equal(fieldKind({ type: 'array', items: open }), 'json');
  assert.equal(fieldKind({ type: 'array', items: bare }), 'json');
  assert.equal(fieldKind({ type: 'object', additionalProperties: open }), 'json');
});

test('a saved value its control could not show faithfully keeps the JSON field', () => {
  const names = { type: 'array', items: { type: 'string' } };
  assert.equal(fieldKind(names, ['helper', 'research*']), 'lines');
  assert.equal(fieldKind(names, null), 'lines');
  assert.equal(fieldKind(names, ['two\nlines']), 'json');
  assert.equal(fieldKind(names, ['two\rlines']), 'json');
  assert.equal(fieldKind(names, [' padded']), 'json');
  assert.equal(fieldKind(names, ['']), 'json');
  assert.equal(fieldKind(names, [5]), 'json');
  assert.equal(fieldKind(names, 'helper'), 'json');
  assert.equal(fieldKind({ type: 'array', items: { type: 'integer' } }, [1, 2.5]), 'json');
  assert.equal(fieldKind({ type: 'array', items: record }, [{ name: 'a' }, 'b']), 'json');
  assert.equal(fieldKind(record, ['a']), 'json');
  const map = { type: 'object', additionalProperties: record };
  assert.equal(fieldKind(map, { a: { name: 'x' } }), 'map');
  assert.equal(fieldKind(map, { a: 1 }), 'json');
  assert.equal(fieldKind(map, { ' a ': { name: 'x' } }), 'json');
  assert.equal(fieldKind(map, { 'b\nc': { name: 'x' } }), 'json');
  const any = { type: 'array', uniqueItems: true, items: { enum: ['read', 'write', 'share'] } };
  assert.equal(fieldKind(any, ['read', 'share']), 'options');
  assert.equal(fieldKind(any, ['write', 'read']), 'json');
  assert.equal(fieldKind(any, ['legacy', 'read']), 'json');
  assert.equal(fieldKind(any, ['read', 'read']), 'json');
});

test('lines are read as items, skipping blank ones', () => {
  assert.deepEqual(parseLines(' helper \n\nresearch*\n', 'string'), ['helper', 'research*']);
  assert.deepEqual(parseLines('', 'string'), []);
  assert.deepEqual(parseLines('1\n2.5', 'number'), [1, 2.5]);
  assert.throws(() => parseLines('1\ntwo', 'integer'), /Line 2 is not a whole number/);
  assert.throws(() => parseLines('2.5', 'integer'), /Line 1 is not a whole number/);
  assert.throws(() => parseLines('1\n\noops', 'number'), /Line 3 is not a number/);
});
