import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lookUpTools, providerTools, splitName } from '../public/role-tools.js';

const list = {
  tools: [
    { name: 'create_issue', title: 'Create issue', description: 'Creates an issue.' },
    { name: 'search', description: '\n  Searches issues.\nReturns at most 50.' },
    { name: 'sync' },
  ],
  toolkits: [
    { name: 'default', tools: { create_issue: 'create_issue', find: 'search', sync: 'sync' } },
    { name: 'empty', tools: {} },
  ],
};
const load = async () => list;

test('names split at the first colon into provider and item', () => {
  assert.deepEqual(splitName('linear:default'), { provider: 'linear', item: 'default' });
  assert.deepEqual(splitName('mcp:server:tool'), { provider: 'mcp', item: 'server:tool' });
  for (const name of ['read', ':read', 'tools:']) assert.equal(splitName(name), null);
});

test('toolkits list their tools by alias with a one-line summary', async () => {
  assert.deepEqual(await lookUpTools(load, 'toolkit', 'linear:default'), {
    status: 'listed',
    tools: [
      { alias: 'create_issue', name: 'create_issue', summary: 'Create issue' },
      { alias: 'find', name: 'search', summary: 'Searches issues.' },
      { alias: 'sync', name: 'sync', summary: '' },
    ],
  });
  assert.deepEqual(await lookUpTools(load, 'toolkit', 'linear:empty'), {
    status: 'listed',
    tools: [],
  });
});

test('tools are found by name', async () => {
  assert.deepEqual(await lookUpTools(load, 'tool', 'linear:create_issue'), {
    status: 'listed',
    tool: list.tools[0],
  });
  assert.deepEqual(await lookUpTools(load, 'tool', 'linear:default'), { status: 'missing' });
  assert.deepEqual(await lookUpTools(load, 'toolkit', 'linear:search'), { status: 'missing' });
});

test('failures are told apart from servers without the route', async (context) => {
  const failure = (status, code) => Response.json({ error: { code, message: code } }, { status });
  const responses = {
    missing: () => failure(404, 'provider_not_found'),
    old: () => failure(404, 'not_found'),
    proxy: () => new Response('Not found', { status: 404 }),
    flaky: () => failure(502, 'provider_failed'),
    offline: () => {
      throw new TypeError('Failed to fetch');
    },
  };
  context.mock.method(globalThis, 'fetch', async (url) => responses[url.split('/')[3]]());
  const load = providerTools(new AbortController().signal);
  const status = async (name) => (await lookUpTools(load, 'toolkit', name)).status;

  assert.equal(await status('missing:default'), 'unknown');
  assert.equal(await status('old:default'), 'unsupported');
  assert.equal(await status('proxy:default'), 'unsupported');
  assert.equal(await status('flaky:default'), 'failed');
  assert.equal(await status('offline:default'), 'failed');
  assert.equal(await status('default'), 'unsupported');
});

test('each provider is fetched once', async (context) => {
  const fetch = context.mock.method(globalThis, 'fetch', async () =>
    Response.json({ tools: [], toolkits: [] }),
  );
  const load = providerTools(new AbortController().signal);

  await Promise.all([load('linear'), load('linear'), load('tools')]);
  await load('linear');

  assert.deepEqual(
    fetch.mock.calls.map((call) => call.arguments[0]),
    ['/api/providers/linear/tools', '/api/providers/tools/tools'],
  );
});
