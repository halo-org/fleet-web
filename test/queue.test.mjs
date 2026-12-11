import { test } from 'node:test';
import assert from 'node:assert/strict';
import { messageCall } from '../public/queue.js';

test('a message from a tool call names its call, and others come from the person', () => {
  assert.equal(messageCall({ type: 'tool_call', call_id: 'call_1' }), 'call_1');
  assert.equal(messageCall({ type: 'client' }), null);
  // An older Fleet sends no origin.
  assert.equal(messageCall(undefined), null);
});
