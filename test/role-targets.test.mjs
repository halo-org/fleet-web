import { test } from 'node:test';
import assert from 'node:assert/strict';
import { targetPath, targetValue } from '../public/role-targets.js';

const role = {
  model: { name: 'work:model', config: { effort: 'high' } },
  tools: { read: { name: 'tools:read', config: { limit: 100 } } },
  toolkits: { linear: { name: 'linear:default', config: { team: 'fleet' } } },
};

test('parameter targets point into the tool or toolkit they name', () => {
  const tool = { type: 'tool', tool: 'read', path: ['limit'] };
  const toolkit = { type: 'toolkit', toolkit: 'linear', path: ['team'] };

  assert.equal(targetPath(tool), 'tools.read.limit');
  assert.equal(targetValue(role, tool), 100);
  assert.equal(targetPath(toolkit), 'toolkits.linear.team');
  assert.equal(targetValue(role, toolkit), 'fleet');
});

test('targets without a configured value have none', () => {
  const missing = { type: 'toolkit', toolkit: 'github', path: ['team'] };
  assert.equal(targetValue(role, missing), undefined);
  assert.equal(targetValue({ model: role.model }, missing), undefined);
});
