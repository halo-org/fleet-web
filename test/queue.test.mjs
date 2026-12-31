import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Conversation } from '../public/state.js';
import {
  QueueChanges,
  canStashMessage,
  readStash,
  editedContent,
  messageCall,
  messageText,
  moveBefore,
  unsupported,
  visibleMessages,
} from '../public/queue.js';

const text = (text) => ({ type: 'text', text });
const queued = (id, position, content = [text(`Message ${id}`)]) => ({
  status: 'pending',
  id,
  position,
  mode: 'queue',
  content,
  origin: { type: 'client' },
});
const ids = (messages) => messages.map((message) => message.id);
const conversation = (...messages) => {
  const log = new Conversation();
  log.messages.snapshot(messages, '10');
  return log;
};
const ok = () => new Response(null, { status: 204 });
const problem = (status, code) =>
  new Response(JSON.stringify({ error: { code, message: 'Message is not pending' } }), {
    status,
  });

/**
 * A Fleet that answers writes with `respond`, and reads of the pending messages with `pending`
 * at revision `revision`. Returns the requests, and a promise of each read's merge.
 */
function fleet(context, { respond = ok, pending = () => [], revision = '20' } = {}) {
  const requests = [];
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    if (options.method === 'GET')
      return new Response(JSON.stringify(pending()), { headers: { 'read-revision': revision } });
    requests.push({ url, ...options, body: options.body && JSON.parse(options.body) });
    return respond(requests.length);
  });
  return requests;
}
/** Changes for agent 7 whose reads merge into `log`. `nextRead` resolves after the next one. */
function changesFor(log) {
  const reads = [];
  const changes = new QueueChanges('7', (read) => {
    if (read) log.messagePage(read.data, read.revision);
    reads.shift()?.();
  });
  changes.nextRead = () => new Promise((resolve) => reads.push(resolve));
  return changes;
}
const shown = (log, changes) => changes.apply(log.pendingMessages());
/** Fails the next three attempts of a write, which `write` makes before it gives up. */
async function failThrice(context, promise) {
  let error;
  promise.catch((caught) => (error = caught));
  while (!error) {
    await new Promise(setImmediate);
    context.mock.timers.tick(1000);
  }
  return error;
}

test('only a pending queued client message can move to the stash', () => {
  const message = queued('1', '1');
  assert.equal(canStashMessage(message), true);
  assert.equal(canStashMessage({ ...message, mode: 'steer' }), false);
  assert.equal(canStashMessage({ ...message, status: 'deleted' }), false);
  assert.equal(canStashMessage({ ...message, origin: { type: 'tool_call' } }), false);
  assert.equal(canStashMessage({ ...message, origin: undefined }), false);
});

test('the stash probe distinguishes an empty stash, old servers and a failed read', async (context) => {
  const replies = [
    new Response('[]', { headers: { 'read-revision': '14' } }),
    problem(404), problem(405), problem(503),
  ];
  context.mock.method(globalThis, 'fetch', async (url) => {
    assert.equal(url, '/api/agents/7/stash');
    return replies.shift();
  });
  assert.deepEqual(await readStash('7'), { data: [], revision: '14' });
  assert.equal(await readStash('7'), null);
  assert.equal(await readStash('7'), null);
  await assert.rejects(readStash('7'), { status: 503 });
});

test('stashed messages stay newest first and separate from delivery through replay', () => {
  const item = (id, position) => ({ status: 'stashed', id, position, content: [text(id)] });
  const log = conversation(queued('1', '1'));
  log.stash.snapshot([item('2', '999999999999999999')], '12');
  log.update({ stash: [item('3', '1000000000000000000')] }, '14');
  log.update({ stash: [item('4', '2')] }, '11');
  assert.deepEqual(ids(log.stashedMessages()), ['3', '2']);
  assert.deepEqual(ids(log.pendingMessages()), ['1']);

  log.update({ stash: [{ id: '3', status: 'deleted' }] }, '17');
  log.stash.snapshot([item('3', '5')], '16');
  log.stash.snapshot([item('2', '9')], '15');
  log.update({ stash: [item('4', '10')] }, '16');
  assert.deepEqual(log.stashedMessages(), []);
});

test('a message from a tool call names its call, and others come from the person', () => {
  assert.equal(messageCall({ type: 'tool_call', call_id: 'call_1' }), 'call_1');
  assert.equal(messageCall({ type: 'client' }), null);
  // An older Fleet sends no origin.
  assert.equal(messageCall(undefined), null);
});

test('Fleet’s reordered, edited and withdrawn messages show in its order', () => {
  const log = conversation(queued('1', '1'), queued('2', '2'), queued('3', '3'));
  log.update({ messages: [{ ...queued('3', '1'), content: [text('Sooner')] }] }, '11');
  log.update({ messages: [{ ...queued('1', '4') }, { status: 'deleted', id: '2' }] }, '12');

  assert.deepEqual(ids(log.pendingMessages()), ['3', '1']);
  assert.deepEqual(log.pendingMessages()[0].content, [text('Sooner')]);

  // An update from before the snapshot changes nothing.
  log.update({ messages: [queued('2', '0')] }, '9');
  assert.deepEqual(ids(log.pendingMessages()), ['3', '1']);
});

test('a read of the pending messages leaves out the rest, unless an update is newer', () => {
  const log = conversation(queued('1', '1'), queued('2', '2'));
  log.update({ messages: [queued('3', '3')] }, '13');
  log.messagePage([queued('2', '1')], '12');

  assert.deepEqual(ids(log.pendingMessages()), ['2', '3']);
});

test('editing keeps a message’s images and drops its old text', () => {
  const image = { type: 'image', blob_id: '5' };
  const content = [text('First'), image, text('Second')];

  assert.equal(messageText(content), 'First\n\nSecond');
  assert.deepEqual(editedContent(content, 'Both'), [text('Both'), image]);
  assert.deepEqual(editedContent(content, '  '), [image]);
});

test('edits can replace or remove files without losing unfamiliar content', () => {
  const image = { type: 'image', blob_id: '5' };
  const audio = { type: 'attachment', media_type: 'audio/mpeg', blob_id: '7' };
  const other = { type: 'other' };
  const latest = [text('Before'), image, other];
  assert.deepEqual(editedContent(latest, 'After'), [text('After'), image, other]);
  assert.deepEqual(editedContent(latest, 'After', []), [text('After'), other]);
  assert.deepEqual(editedContent(latest, '', [audio]), [other, audio]);
});

test('a message moved to a place goes before the message that follows it there', () => {
  const messages = [queued('1', '1'), queued('2', '2'), queued('3', '3')];

  assert.equal(moveBefore(messages, '3', 0), '1');
  assert.equal(moveBefore(messages, '1', 1), '3');
  assert.equal(moveBefore(messages, '1', 2), null);
  assert.equal(moveBefore(messages, '2', 1), '3');
});

test('chat moves across visible rows in the full queue, leaving trailing tasks in place', async (context) => {
  const task = (id) => ({ ...queued(id, id), origin: { type: 'tool_call', call_id: 'a' } });
  const log = conversation(
    task('1'), queued('2', '2'), task('3'), { ...queued('4', '4'), origin: undefined }, task('5'),
  );
  const changes = changesFor(log);
  const queue = shown(log, changes);
  const chat = visibleMessages(queue, false);
  assert.deepEqual(ids(chat), ['2', '4']);
  assert.deepEqual(visibleMessages([task('1')], false), []);
  assert.equal(moveBefore(queue, '4', 0, chat), '2');

  const requests = fleet(context);
  const move = changes.move('2', moveBefore(queue, '2', 1, chat));
  assert.deepEqual(ids(visibleMessages(shown(log, changes), false)), ['4', '2']);
  assert.deepEqual(ids(visibleMessages(shown(log, changes), true)), ['1', '3', '4', '2', '5']);
  await move;
  assert.deepEqual(requests[0].body, { before: '5' });
});

test('a drop stops before a task that arrived during the drag', () => {
  const rows = [queued('1', '1'), queued('2', '2')];
  const task = { ...queued('3', '3'), origin: { type: 'tool_call', call_id: 'a' } };
  const latest = [rows[0], { ...rows[1] }, task];
  assert.equal(moveBefore(latest, '1', 1, rows), '3');
  assert.equal(moveBefore([rows[0], task], '1', 1, rows), undefined);
  assert.equal(moveBefore([rows[1], task], '1', 1, rows), undefined);
});

test('a move shows at once, until a read shows what Fleet made of it', async (context) => {
  const requests = fleet(context, { pending: () => [queued('3', '0'), queued('1', '1')] });
  const log = conversation(queued('1', '1'), queued('2', '2'), queued('3', '3'));
  const changes = changesFor(log);
  const read = changes.nextRead();

  const moved = changes.move('3', '1');
  assert.deepEqual(ids(shown(log, changes)), ['3', '1', '2']);
  assert.equal(await moved, true);
  assert.equal(requests[0].url, '/api/agents/7/messages/3/moves');
  assert.equal(requests[0].method, 'POST');
  assert.deepEqual(requests[0].body, { before: '1' });
  assert.ok(requests[0].headers['idempotency-key']);

  // Message 2 started its turn meanwhile, and the read shows it.
  await read;
  assert.equal(changes.changes.length, 0);
  assert.deepEqual(ids(shown(log, changes)), ['3', '1']);
});

test('a removal marks the message until Fleet answers, then hides it', async (context) => {
  let answer;
  const requests = fleet(context, { respond: () => new Promise((resolve) => (answer = resolve)) });
  const log = conversation(queued('1', '1'), queued('2', '2'));
  const changes = changesFor(log);

  const removed = changes.remove('1');
  await new Promise(setImmediate);
  assert.equal(requests[0].method, 'DELETE');
  assert.equal(requests[0].url, '/api/agents/7/messages/1');
  assert.equal(shown(log, changes)[0].removing, true);

  answer(ok());
  await removed;
  assert.deepEqual(ids(shown(log, changes)), ['2']);
});

test('a removal after a move stays hidden while the move is reported', async (context) => {
  fleet(context, { pending: () => [queued('2', '2')] });
  const log = conversation(queued('1', '1'), queued('2', '2'));
  const changes = changesFor(log);
  const read = changes.nextRead();

  await Promise.all([changes.move('1', null), changes.remove('1')]);
  // The subscription reports the move before the removal.
  log.update({ messages: [queued('1', '3')] }, '11');
  assert.deepEqual(ids(shown(log, changes)), ['2']);
  await read;
  assert.deepEqual(ids(shown(log, changes)), ['2']);
});

test('moves show in the order they were made, as Fleet makes them', (context) => {
  fleet(context, { respond: () => new Promise(() => {}) });
  const log = conversation(queued('A', '1'), queued('B', '2'), queued('C', '3'), queued('D', '4'));
  const changes = changesFor(log);

  void changes.move('A', 'D');
  assert.deepEqual(ids(shown(log, changes)), ['B', 'C', 'A', 'D']);
  void changes.move('D', 'A');
  assert.deepEqual(ids(shown(log, changes)), ['B', 'C', 'D', 'A']);
  void changes.move('A', 'B');
  assert.deepEqual(ids(shown(log, changes)), ['A', 'B', 'C', 'D']);
});

test('changes reach Fleet one at a time, in the order they were made', async (context) => {
  const answers = [];
  const requests = fleet(context, { respond: () => new Promise((resolve) => answers.push(resolve)) });
  const log = conversation(queued('1', '1'), queued('2', '2'), queued('3', '3'));
  const changes = changesFor(log);

  const first = changes.move('3', '1');
  const second = changes.move('2', '3');
  await new Promise(setImmediate);
  assert.equal(requests.length, 1);
  answers[0](ok());
  await first;
  await new Promise(setImmediate);
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[1].body, { before: '3' });
  answers[1](ok());
  await second;
});

test('a message that started its turn ends the change and refreshes the list', async (context) => {
  fleet(context, {
    respond: () => problem(409, 'message_not_pending'),
    pending: () => [queued('2', '2')],
  });
  const log = conversation(queued('1', '1'), queued('2', '2'));
  const changes = changesFor(log);
  const read = changes.nextRead();

  assert.equal(await changes.edit('1', [text('Too late')]), false);
  await read;
  assert.equal(await changes.move('2', '1'), false);
  assert.deepEqual(ids(shown(log, changes)), ['2']);
  assert.deepEqual(shown(log, changes)[0].content, [text('Message 2')]);
  assert.equal(changes.changes.length, 0);
});

test('retrying an uncertain change repeats its request exactly', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const requests = fleet(context, {
    respond: (count) => {
      if (count <= 3) throw new TypeError('Connection lost');
      return ok();
    },
  });
  const log = conversation(queued('1', '1'), queued('2', '2'));
  const changes = changesFor(log);

  const error = await failThrice(context, changes.edit('2', [text('Mine')]));
  assert.equal(error.uncertain, true);
  // Fleet's state shows meanwhile, even as another client edits the message.
  log.update({ messages: [queued('2', '2', [text('Theirs')])] }, '11');
  assert.deepEqual(shown(log, changes)[1].content, [text('Theirs')]);

  assert.equal(await changes.edit('2', [text('Mine')]), true);
  assert.equal(requests.length, 4);
  assert.equal(requests[3].headers['idempotency-key'], requests[0].headers['idempotency-key']);
  assert.deepEqual(requests[3].body, requests[0].body);
});

test('a new change after an uncertain one is a new request', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const requests = fleet(context, {
    respond: (count) => {
      if (count <= 3) throw new TypeError('Connection lost');
      return ok();
    },
  });
  const log = conversation(queued('1', '1'), queued('2', '2'));
  const changes = changesFor(log);

  await failThrice(context, changes.move('2', '1'));
  await changes.move('2', '1');
  assert.notEqual(requests[3].headers['idempotency-key'], requests[0].headers['idempotency-key']);
  assert.equal(changes.failed('move', '2'), null);
});

test('both transfers consume their source and use a fresh destination ID', async (context) => {
  const requests = fleet(context);
  const queue = new QueueChanges('7', () => {});
  const stash = new QueueChanges('7', () => {}, 'stash');
  await queue.transfer('10');
  const first = requests[0];
  assert.equal(first.url, '/api/agents/7/messages/10/stash');
  assert.deepEqual(Object.keys(first.body), ['id']);
  assert.notEqual(first.body.id, '10');
  await stash.transfer(first.body.id, 'steer');
  const second = requests[1];
  assert.equal(second.url, `/api/agents/7/stash/${first.body.id}/send`);
  assert.equal(second.body.mode, 'steer');
  assert.notEqual(second.body.id, first.body.id);
  for (const request of requests) {
    assert.match(request.body.id, /^\d+$/);
    assert.equal(request.method, 'POST');
    assert.ok(request.headers['idempotency-key']);
  }
});

test('retrying a stash release keeps its destination, delivery mode and key', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const requests = fleet(context, { respond: (n) => n <= 3 ? problem(503) : ok() });
  const stash = new QueueChanges('7', () => {}, 'stash');
  await failThrice(context, stash.transfer('12', 'queue'));
  // The agent may be idle by the time the reader retries.
  assert.equal(stash.apply([{ id: '12' }])[0].retryTransfer, 'queue');
  await stash.transfer('12', 'steer');
  assert.equal(requests[3].body.mode, 'queue');
  assert.deepEqual(requests[3].body, requests[0].body);
  assert.equal(requests[3].headers['idempotency-key'], requests[0].headers['idempotency-key']);
});

test('stash edits and removals handle messages already gone', async (context) => {
  const requests = fleet(context, { respond: () => problem(409, 'message_not_stashed') });
  const stash = new QueueChanges('7', () => {}, 'stash');
  const content = [text('Keep this'), { type: 'image', blob_id: '6' }];
  assert.equal(await stash.edit('12', content), false);
  assert.equal(await stash.remove('12'), false);
  assert.equal(await stash.transfer('12', 'queue'), false);
  assert.equal(requests[0].url, '/api/agents/7/stash/12/content');
  assert.equal(requests[0].method, 'PUT');
  assert.deepEqual(requests[0].body, { content });
  assert.equal(requests[1].url, '/api/agents/7/stash/12');
  assert.equal(requests[1].method, 'DELETE');
  assert.equal(stash.changes.length, 0);
});

test('a Fleet without these requests leaves the queue as it was', async (context) => {
  fleet(context, { respond: () => problem(404, 'not_found') });
  const log = conversation(queued('1', '1'), queued('2', '2'));
  const changes = changesFor(log);

  await assert.rejects(changes.remove('1'), (error) => unsupported(error) && !error.uncertain);
  assert.deepEqual(ids(shown(log, changes)), ['1', '2']);
  assert.equal(changes.changes.length, 0);
  assert.equal(unsupported({ status: 404, code: 'agent_not_found' }), false);
});
