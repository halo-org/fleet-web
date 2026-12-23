import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  RoleEdit,
  fieldSettings,
  roleDefinition,
  roleFields,
  roleLoadError,
  settingsSchema,
  workspaceSchema,
} from '../public/role-editor.js';
import { fieldKind } from '../public/schema.js';

const role = {
  name: 'reviewer',
  version: '7',
  title: 'Reviewer',
  hidden: false,
  model: { name: 'work:model', config: { effort: 'high' } },
  tools: {},
  parameters: {},
  system_prompt: 'Review changes.\n',
};

test('edits settings as JSON next to the plain fields', () => {
  const fields = roleFields(role);
  assert.equal(fields.title, 'Reviewer');
  assert.equal(fields.system_prompt, 'Review changes.\n');
  assert.deepEqual(JSON.parse(fields.settings), {
    model: { name: 'work:model', config: { effort: 'high' } },
    tools: {},
    parameters: {},
  });

  assert.deepEqual(
    roleDefinition({ ...fields, title: ' ', description: 'Reviews.', hidden: true }),
    {
      description: 'Reviews.',
      hidden: true,
      model: { name: 'work:model', config: { effort: 'high' } },
      tools: {},
      parameters: {},
      system_prompt: 'Review changes.\n',
    },
  );
  assert.equal(roleDefinition({ ...fields, title: ' Code\treviewer ' }).title, 'Code reviewer');
});

test('rejects settings that are not a JSON object or repeat a field', () => {
  const fields = roleFields(role);
  for (const settings of ['{', '[]', 'null', '{"title": "Other"}'])
    assert.throws(() => roleDefinition({ ...fields, settings }));
});

test('keeps a conflicting draft until the current version is loaded', async (context) => {
  const requests = [];
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, ...options });
    if (requests.length === 1) return Response.json({}, { status: 412 });
    if (requests.length === 2) return Response.json({ ...role, version: '8' });
    return new Response(null, { status: 204 });
  });
  const edit = new RoleEdit(role);
  edit.fields.system_prompt = 'Be brief.\n';

  await assert.rejects(edit.save());
  assert.equal(edit.conflict, true);
  await assert.rejects(edit.save(), /Load the current role/);
  await edit.refresh();
  assert.equal(edit.fields.system_prompt, 'Be brief.\n');
  assert.equal(await edit.save(), 'reviewer');

  const [stale, , saved] = requests;
  assert.equal(stale.headers['if-match'], '"7"');
  assert.equal(saved.url, '/api/roles/reviewer');
  assert.equal(saved.headers['if-match'], '"8"');
  assert.equal(JSON.parse(saved.body).system_prompt, 'Be brief.\n');
});

test('creates a role only if its name is free', async (context) => {
  const fetch = context.mock.method(
    globalThis,
    'fetch',
    async () => new Response(null, { status: 201 }),
  );
  const edit = new RoleEdit();
  edit.fields.name = 'two words';
  await assert.rejects(edit.save(), /letters, digits/);
  assert.equal(fetch.mock.callCount(), 0);

  edit.fields.name = 'assistant';
  edit.fields.settings = '{"model": {"name": "work:model"}}';
  assert.equal(await edit.save(), 'assistant');
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(url, '/api/roles/assistant');
  assert.equal(options.headers['if-none-match'], '*');
  assert.equal(options.headers['if-match'], undefined);
});

test('retries an uncertain delete with the same key and version', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const requests = [];
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, ...options });
    if (requests.length <= 3) throw new TypeError('Connection lost');
    return new Response(null, { status: 204 });
  });
  const edit = new RoleEdit(role);

  const failed = assert.rejects(edit.delete(), /Connection lost/);
  await new Promise(setImmediate);
  context.mock.timers.tick(400);
  await new Promise(setImmediate);
  context.mock.timers.tick(800);
  await failed;
  assert.ok(edit.deletion);
  await edit.delete();

  assert.equal(edit.deletion, null);
  assert.equal(requests.length, 4);
  for (const request of requests) {
    assert.equal(request.url, '/api/roles/reviewer');
    assert.equal(request.method, 'DELETE');
    assert.equal(request.headers['if-match'], '"7"');
    assert.equal(request.headers['idempotency-key'], requests[0].headers['idempotency-key']);
    assert.equal(request.body, undefined);
  }
});

test('a changed role needs another delete and keeps the save precondition', async (context) => {
  const requests = [];
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, ...options });
    if (requests.length === 1) return Response.json({}, { status: 412 });
    if (requests.length === 2) return Response.json({ ...role, version: '8' });
    return new Response(null, { status: 204 });
  });
  const edit = new RoleEdit(role);
  edit.fields.system_prompt = 'Be brief.\n';

  await assert.rejects(edit.delete(), { status: 412 });
  assert.equal(edit.deletion, null);
  assert.equal(edit.version, '7');
  assert.equal(edit.conflict, false);
  assert.equal(edit.fields.system_prompt, 'Be brief.\n');
  await edit.delete();

  const [stale, current, deleted] = requests;
  assert.equal(stale.headers['if-match'], '"7"');
  assert.equal(current.method, 'GET');
  assert.equal(deleted.method, 'DELETE');
  assert.equal(deleted.headers['if-match'], '"8"');
  assert.notEqual(deleted.headers['idempotency-key'], stale.headers['idempotency-key']);
});

test('a role that is already gone counts as deleted', async (context) => {
  const responses = [Response.json({}, { status: 412 }), Response.json({}, { status: 404 })];
  context.mock.method(globalThis, 'fetch', async () => responses.shift());

  await new RoleEdit(role).delete();

  assert.equal(responses.length, 0);
});

test('every setting Fleet stores has fields, apart from free configuration', () => {
  const settings = {
    model: { name: 'work:model', config: { effort: 'high' } },
    tools: { read: { name: 'tools:read', config: {} }, run: { name: 'tools:bash', hidden: true } },
    toolkits: { linear: { name: 'mcp:default', config: {} } },
    workspace: { name: 'sprites:default', id: '42', config: {} },
    parameters: {
      effort: {
        title: 'Effort',
        schema: { type: 'string' },
        target: { type: 'tool', tool: 'read', path: ['limits', 'effort'] },
      },
    },
    compaction: { threshold: 50000, instructions: 'Keep decisions.' },
  };
  const kinds = Object.fromEntries(
    Object.entries(settings).map(([key, value]) => [
      key,
      fieldKind(settingsSchema.properties[key], value),
    ]),
  );
  assert.deepEqual(kinds, {
    model: 'group',
    tools: 'map',
    toolkits: 'map',
    workspace: 'group',
    parameters: 'map',
    compaction: 'group',
  });
  const { target, schema } = settingsSchema.properties.parameters.additionalProperties.properties;
  assert.equal(fieldKind(target, settings.parameters.effort.target), 'group');
  assert.equal(fieldKind(target.properties.path, ['limits', 'effort']), 'lines');
  // A parameter's schema and a provider's configuration have no shape Fleet describes.
  assert.equal(fieldKind(schema, { type: 'string' }), 'json');
  assert.equal(fieldKind(settingsSchema.properties.model.properties.config, {}), 'json');
});

test('settings from the fields are made fit to send', () => {
  const model = { name: 'work:model' };
  const target = (value) => fieldSettings({ model, parameters: { p: { target: value } } });
  assert.deepEqual(
    target({ type: 'model', tool: 'read', toolkit: 'linear', path: ['effort'] }).parameters.p.target,
    { type: 'model', path: ['effort'] },
  );
  assert.deepEqual(
    target({ type: 'toolkit', tool: 'read', toolkit: 'linear', path: [] }).parameters.p.target,
    { type: 'toolkit', toolkit: 'linear', path: [] },
  );
  assert.throws(() => target({ type: 'tool', path: ['limit'] }), /Enter the tool it sets/);
  assert.throws(() => fieldSettings({ model: { name: '' } }), /Model: Name: Enter a value/);
  assert.deepEqual(fieldSettings({ model, tools: {} }), { model, tools: {} });
});

test('settings the fields only reordered are not a change', () => {
  const edit = new RoleEdit(role);
  edit.fields.settings = JSON.stringify({
    parameters: {},
    tools: {},
    model: { config: { effort: 'high' }, name: 'work:model' },
  });
  assert.equal(edit.changed, false);
  edit.fields.settings = JSON.stringify({ model: { name: 'work:other' } });
  assert.equal(edit.changed, true);
  edit.fields.settings = '{';
  assert.equal(edit.changed, true);
});

test('a missing role is not retried, while a failed load is', () => {
  const failure = (status, message = '') => Object.assign(new Error(message), { status });
  assert.deepEqual(roleLoadError('reviewer', failure(404, 'Not found')), {
    message: 'The role reviewer could not be found.',
    detail: '',
    missing: true,
  });
  const failed = roleLoadError('reviewer', failure(502, 'Bad gateway'));
  assert.equal(failed.missing, false);
  assert.equal(failed.detail, 'Bad gateway');
  assert.equal(roleLoadError('reviewer', new TypeError('Failed to fetch')).missing, false);
  // Only a role by name can be missing. The list failing to load is always retried.
  assert.equal(roleLoadError(undefined, failure(404)).missing, false);
});

test('role parameters can supply workspace configuration required of providers', () => {
  const backend = {
    name: 'host:default',
    extensions: { 'fleet.schema': {
      type: 'object',
      properties: { cwd: { type: 'string' } },
      required: ['cwd'],
    } },
  };
  const role = workspaceSchema(backend, true);
  assert.deepEqual(role.required, []);
  assert.equal(role.properties.config.required, undefined);
  assert.ok(role.properties.id);
  const provider = workspaceSchema(backend, false);
  assert.deepEqual(provider.required, ['config']);
  assert.deepEqual(provider.properties.config.required, ['cwd']);
  assert.equal(provider.properties.id, undefined);
});
