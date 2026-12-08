import { test } from 'node:test';
import assert from 'node:assert/strict';
import { childStatus } from '../public/subagents.js';

const child = (id, state, since, changes = {}) => ({
  id,
  version: '1',
  role: 'researcher',
  title: null,
  parent: { agent: '1', call: 'a' },
  state,
  since,
  interrupt_pending: false,
  stalled: null,
  stalled_until: null,
  stalled_descendants: 0,
  position: `${state}:${since}:${id}`,
  ...changes,
});

test('a subagent reads as working, idle or ended, with the time in that state', () => {
  assert.deepEqual(childStatus(child('2', 'working', 5)), {
    dot: 'working',
    time: 5,
    label: 'Working',
    reason: '',
  });
  assert.deepEqual(childStatus(child('2', 'idle', 5)), {
    dot: 'idle',
    time: 5,
    label: 'Idle',
    reason: '',
  });
  // Ended is quiet: no pulsing dot, and the time is when it ended.
  assert.deepEqual(childStatus(child('2', 'ended', 9)), {
    dot: 'ended',
    time: 9,
    label: 'Ended',
    reason: '',
  });
  assert.equal(
    childStatus(child('2', 'working', 5, { interrupt_pending: true })).label,
    'Interrupting…',
  );
});

test('a stalled subagent keeps Trace’s wording', () => {
  const stalled = { kind: 'role_not_found', role: 'researcher' };
  assert.deepEqual(childStatus(child('2', 'working', 5, { stalled })), {
    dot: 'stalled',
    time: null,
    label: 'Stalled',
    reason: 'Role “researcher” doesn’t exist.',
  });
  const below = childStatus(child('2', 'idle', 5, { stalled_descendants: 3 }));
  assert.deepEqual([below.dot, below.label, below.reason], ['stalled', '3 subagents stalled', '']);
});
