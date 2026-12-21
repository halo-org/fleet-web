import assert from 'node:assert/strict';
import { test } from 'node:test';
import { demo } from './review.mjs';
import {
  grant, listProviders, previewPlugin, previewProvider, replacements, saveProvider,
  upgradePlugin, workspaceChoice,
} from '../public/providers.js';

test('review, create, edit and upgrade with the Fleet fixture only', async (t) => {
  const server = demo();
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  const fetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (path, options) => fetch(origin + path, options));
  const plugin = 'model';
  const review = await previewProvider({ plugin, config: {} });
  function approve({ own, review }) {
    return grant({ workspaces: 'own' }, { own: { own, review } });
  }
  const capabilities = approve(review.workspace_choices[0]);
  assert.equal(workspaceChoice(review, capabilities).own, 'dev:default');
  await saveProvider('work', { plugin, config: {}, capabilities });
  const work = (await listProviders()).find((p) => p.name === 'work');
  assert.deepEqual(work.capabilities, capabilities);
  await saveProvider('work', { plugin, config: {}, capabilities: {} }, work.version);
  const url = 'https://example.invalid/model';
  const preview = await previewPlugin({ url, name: plugin });
  const [personal] = preview.providers;
  const next = approve(personal.workspace_choices[0]);
  assert.notDeepEqual(next, capabilities);
  const providers = replacements(await listProviders(), new Map([[personal.name, next]]));
  await upgradePlugin(plugin, { ...preview, url, providers }, '1');
  const saved = await listProviders();
  assert.deepEqual(saved.find((p) => p.name === 'personal').capabilities, next);
  assert.deepEqual(saved.find((p) => p.name === 'work').capabilities, {});
  await assert.rejects(saveProvider('old', { plugin, config: {}, capabilities }), /Review access/);
});
