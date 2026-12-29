import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  traceRows,
  backgroundCalls,
  callName,
  inputSummary,
  outputSummary,
} from '../public/trace.js';
import { compactText } from '../public/values.js';
import { Conversation } from '../public/state.js';

const text = (text) => ({ type: 'text', text });
const event = (cursor, payload) => ({ cursor, status: 'settled', payload });
const call = (id, input = { path: 'public/render.js' }, is_async = false) => ({
  type: 'tool_call',
  id,
  tool: 'read',
  input,
  is_async,
});
const response = (cursor, output) => event(cursor, { type: 'model_response', output });
const result = (cursor, call_id, is_error = false, content = [text('Done')]) =>
  event(cursor, {
    type: 'tool_result',
    call_id,
    output: { is_error, content, structured_content: null },
  });
const pending = (id, is_async = false) => ({ id, tool: 'read', status: 'pending', is_async });
const end = (cursor, reason = 'completed') => event(cursor, { type: 'turn_end', reason });
const preview = (input_cursor, output) => ({ status: 'streaming', input_cursor, output });

test('a silent turn keeps the response and tool result and names the reason in Trace', () => {
  const model = response('1', [text('Checking.'), call('a')]);
  const media = result('2', 'a', false, [{ type: 'image', blob_id: '42' }]);
  const boundary = end('3', 'tool_requested');
  const rows = traceRows([model, media, boundary], [], preview('1', [text('Partial')]));

  assert.deepEqual(rows.map((row) => row.kind), ['text', 'tool', 'turn_end']);
  assert.equal(rows[0].text, 'Checking.');
  assert.equal(rows[1].result, media);
  assert.equal(rows[2].summary, 'Ended at tool’s request');
  assert.equal(rows[2].event, boundary);
});

test('a refused turn replaces the preview with a boundary and the provider message', () => {
  const refusal = event('2', {
    type: 'turn_end',
    reason: 'refused',
    message: 'Request declined.',
    provenance: { provider_id: 'sandbox', model_id: 'scripted' },
    usage: { input: 42, output: 0, cache_read: 0, cache_write: 0, context: 42 },
  });
  const rows = traceRows([refusal], [], preview('1', [text('Partial')]));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].kind, 'turn_end');
  assert.equal(rows[0].summary, 'Request refused');
  assert.equal(rows[0].text, 'Request declined.');
  assert.equal(rows[0].event, refusal);
});

test('splits model output in block order and attaches results to individual calls', () => {
  const a = result('4', 'a');
  const b = result('3', 'b', true, [text('Not found')]);
  const model = response('2', [
    { type: 'reasoning', content: 'Inspect files' },
    text('Checking'),
    call('a'),
    call('b'),
    text('Waiting'),
  ]);
  const rows = traceRows([model, b, a]);

  assert.deepEqual(
    rows.map((row) => row.kind),
    ['reasoning', 'text', 'tool', 'tool', 'text'],
  );
  assert.equal(rows[2].result, a);
  assert.equal(rows[3].result, b);
  assert.equal(rows[2].status, 'complete');
  assert.equal(rows[3].status, 'error');
  assert.equal(rows[2].event, model);
});

test('results take precedence over stale pending snapshots', () => {
  const rows = traceRows([response('1', [call('a')]), result('2', 'a')], [pending('a')]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'complete');
});

test('the same tool key survives preview, pending, and result transitions', () => {
  const partial = preview('1', [
    { index: 0, type: 'tool_call', id: 'a', tool: 'read', input: '{"path":"pub' },
  ]);
  const generating = traceRows([], [], partial)[0];
  const model = response('2', [call('a')]);
  const awaiting = traceRows([model], [pending('a')], partial)[0];
  const completed = traceRows([model, result('3', 'a')], [], partial)[0];

  assert.equal(generating.status, 'generating');
  assert.equal(generating.summary, '{"path":"pub');
  assert.equal(awaiting.status, 'pending');
  assert.equal(completed.status, 'complete');
  assert.equal(generating.key, awaiting.key);
  assert.equal(awaiting.key, completed.key);
  assert.equal(traceRows([model], [pending('a')], partial).length, 1);
});

test('calls to a toolkit’s tools are labelled with the toolkit wherever they appear', () => {
  const toolkit = { toolkit: 'linear', tool: 'create_issue' };
  const log = new Conversation();
  log.previewEvent({ type: 'preview', data: JSON.stringify(preview('1', [])) });
  log.previewEvent({
    type: 'preview_block',
    data: JSON.stringify({ index: 0, type: 'tool_call', id: 'a', ...toolkit }),
  });
  const live = traceRows([], [], log.preview);
  const done = result('3', 'b');
  const rows = traceRows([
    response('2', [{ ...call('a'), ...toolkit }, { ...call('b'), ...toolkit }, call('c')]),
    done,
  ]);
  const orphan = traceRows(
    [result('4', 'e')],
    [
      { ...pending('d'), toolkit: 'github', tool: 'create_issue' },
      { ...pending('e'), ...toolkit },
    ],
  );
  const running = backgroundCalls([], [{ ...pending('f', true), ...toolkit }]);

  assert.equal(live[0].name, 'linear · create_issue');
  assert.deepEqual(
    rows.map((row) => row.name),
    ['linear · create_issue', 'linear · create_issue', 'read'],
  );
  assert.deepEqual(
    rows.map((row) => row.result),
    [undefined, done, undefined],
  );
  assert.deepEqual(
    orphan.map((row) => [row.name, row.status]),
    [
      ['linear · create_issue', 'complete'],
      ['github · create_issue', 'pending'],
    ],
  );
  assert.equal(running[0].name, 'linear · create_issue');
});

test('text and reasoning rows identify the preview they replace', () => {
  const input = event('10', { type: 'input', content: [text('Hello')] });
  const output = [{ type: 'reasoning', content: 'Consider' }, text('Hi')];
  const live = traceRows(
    [input],
    [],
    preview(
      '10',
      output.map((block, index) => ({ ...block, index })),
    ),
  );
  const settled = traceRows([input, response('11', output)]);

  assert.equal(settled[1].previewKey, live[1].key);
  assert.equal(settled[2].previewKey, live[2].key);
  assert.equal(settled[1].key, 'event:11:0');
});

test('orphan results merge into calls loaded later without changing identity', () => {
  const output = result('9', 'call:with/slashes');
  const orphan = traceRows([output])[0];
  const rows = traceRows([response('3', [call('call:with/slashes')]), end('4'), output]);

  assert.equal(orphan.kind, 'tool');
  assert.equal(orphan.status, 'complete');
  assert.equal(orphan.result, output);
  assert.match(orphan.summary, /earlier call not loaded/);
  assert.equal(rows[0].key, orphan.key);
  assert.equal(rows[0].event.cursor, '3');
  assert.equal(rows.length, 2);
});

test('pending calls outside history remain visible without fabricated arguments', () => {
  const row = traceRows([], [pending('a')])[0];
  assert.equal(row.status, 'pending');
  assert.equal(row.name, 'read');
  assert.equal(row.call.input, undefined);
  assert.match(row.summary, /earlier call not loaded/);
  assert.equal(traceRows([], [{ id: 'a', status: 'resolved' }]).length, 0);
});

test('async calls outside history are left to the running list', () => {
  assert.deepEqual(traceRows([], [pending('a', true)]), []);
  assert.equal(backgroundCalls([], [pending('a', true)])[0].loaded, false);
});

test('pending calls show a stop of their own or of the turn', () => {
  const events = [response('1', [call('a'), call('b', {}, true), call('c', {}, true)])];
  const tools = [
    pending('a'),
    pending('b', true),
    { ...pending('c', true), interrupt_pending: true },
  ];
  const statuses = (activity) =>
    traceRows(events, tools, null, undefined, activity).map((row) => row.status);

  assert.deepEqual(statuses(), ['pending', 'pending', 'stopping']);
  assert.deepEqual(statuses({ interrupt_pending: true }), ['stopping', 'pending', 'stopping']);
  assert.deepEqual(
    statuses({ interrupt_pending: true, interrupt_includes_async_tool_calls: true }),
    ['stopping', 'stopping', 'stopping'],
  );
});

test('missing results are not presented as still running', () => {
  const row = traceRows([response('1', [call('a')]), end('2')])[0];
  assert.equal(row.status, 'unavailable');
});

test('async calls remain pending across turn boundaries and resolve in place', () => {
  const events = [
    response('1', [call('a', {}, true)]),
    end('2'),
    response('3', [text('Next turn')]),
  ];
  const rows = traceRows(events, [pending('a')]);
  assert.equal(rows[0].status, 'pending');
  assert.equal(rows[0].call.is_async, true);
  assert.equal(rows[1].reason, 'completed');
  const resolved = traceRows([...events, result('4', 'a')]);
  assert.equal(resolved[0].key, rows[0].key);
  assert.equal(resolved[0].status, 'complete');
  assert.equal(resolved.length, rows.length);
});

test('detached calls run in the background with their interim output until their result', () => {
  const detach = event('2', {
    type: 'tool_call_detached',
    call_id: 'a',
    output: { is_error: false, content: [text('Running in the background as task 7.')] },
  });
  const events = [response('1', [call('a')]), detach, response('3', [text('Waiting')]), end('4')];
  const running = traceRows(events, [pending('a', true)], null, undefined, {
    interrupt_pending: true,
  });

  assert.deepEqual(
    running.map((row) => row.kind),
    ['tool', 'text', 'turn_end'],
  );
  assert.equal(running[0].status, 'pending');
  assert.equal(running[0].detach, detach);
  assert.equal(running[0].result, undefined);
  assert.equal(backgroundCalls(events, [pending('a', true)])[0].id, 'a');

  const done = result('5', 'a');
  const finished = traceRows([...events, done]);
  assert.equal(finished[0].key, running[0].key);
  assert.equal(finished[0].status, 'complete');
  assert.equal(finished[0].detach, detach);
  assert.equal(finished[0].result, done);
  assert.equal(finished.length, running.length);
  assert.deepEqual(backgroundCalls([...events, done], [pending('a', true)]), []);
});

test('a detach and result outside the loaded call share one row', () => {
  const detach = event('2', {
    type: 'tool_call_detached',
    call_id: 'a',
    output: { is_error: false, content: [] },
  });
  const running = traceRows([detach], [pending('a', true)]);
  const finished = traceRows([detach, result('3', 'a')]);

  assert.deepEqual(
    running.map((row) => [row.key, row.status]),
    [['tool:a', 'pending']],
  );
  assert.deepEqual(
    finished.map((row) => [row.key, row.status]),
    [['tool:a', 'complete']],
  );
});

test('background calls list running async calls oldest first, including unloaded ones', () => {
  const events = [
    response('5', [call('b', { title: 'Review auth' }, true), call('c', {}, true)]),
    end('6'),
    response('7', [call('d'), call('e', { command: 'sleep 60' }, true)]),
  ];
  const tools = ['e', 'c', 'b', 'old', 'd'].map((id) => pending(id, id !== 'd'));
  const calls = backgroundCalls(events, tools);

  assert.deepEqual(
    calls.map((call) => [call.id, call.summary, call.loaded]),
    [
      ['old', '', false],
      ['b', 'Review auth', true],
      ['c', '', true],
      ['e', 'sleep 60', true],
    ],
  );
  assert.equal(calls[0].name, 'read');
});

test('background calls leave as soon as the server or a loaded result resolves them', () => {
  const events = [response('1', [call('a', {}, true), call('b', {}, true)])];
  const running = [pending('a', true), pending('b', true)];
  assert.equal(backgroundCalls(events, running).length, 2);
  assert.deepEqual(
    backgroundCalls([...events, result('2', 'a')], running).map((call) => call.id),
    ['b'],
  );
  assert.equal(backgroundCalls(events, [{ id: 'a', status: 'resolved' }, running[1]]).length, 1);
  assert.deepEqual(backgroundCalls(events, []), []);
});

test('background calls carry their subagent counts, including calls outside loaded history', () => {
  const log = new Conversation();
  log.eventPage(
    [{ ...response('5', [call('a', { title: 'Review auth' }, true)]), subagents: { a: 3 } }],
    '20',
  );
  log.toolCallPage(
    [
      { ...pending('a', true), subagents: 2 },
      { ...pending('old', true), subagents: 1 },
      { ...pending('idle', true), subagents: 0 },
    ],
    '19',
  );
  const calls = () => backgroundCalls(log.orderedEvents(), log.tools.values(), log.subagents);
  assert.deepEqual(calls(), [
    { id: 'idle', name: 'read', summary: '', loaded: false, subagents: 0 },
    { id: 'old', name: 'read', summary: '', loaded: false, subagents: 1 },
    { id: 'a', name: 'read', summary: 'Review auth', loaded: true, subagents: 3 },
  ]);

  log.update({ tool_calls: [{ ...pending('old', true), subagents: 2 }] }, '21');
  assert.equal(calls().find((call) => call.id === 'old').subagents, 2);
  assert.equal(backgroundCalls([], [pending('a', true)])[0].subagents, 0);
});

test('compaction does not replay retained inputs or pending calls as new activity', () => {
  const compaction = event('4', {
    type: 'compaction',
    last_event: '3',
    input: [{ type: 'assistant', output: [call('a')] }],
    pending_tool_calls: [call('a')],
  });
  const rows = traceRows([response('1', [call('a')]), compaction, result('5', 'a')]);
  assert.deepEqual(
    rows.map((row) => row.kind),
    ['tool', 'compaction'],
  );
  assert.equal(rows[1].event, compaction);
  assert.match(rows[1].text, /1 retained inputs/);
});

test('compaction activity does not invent trace output or hide pending async tools', () => {
  const events = [response('1', [call('a', {}, true)]), end('2')];
  const compacting = { status: 'compacting', input_cursor: '2' };
  const rows = traceRows(events, [pending('a')], compacting);

  assert.deepEqual(rows.map((row) => row.kind), ['tool', 'turn_end']);
  assert.equal(rows[0].status, 'pending');
});

test('provider tools do not wait for Fleet results or expose opaque payloads in summaries', () => {
  const provider = {
    type: 'provider_tool_call',
    call_id: 'a',
    name: 'web_search',
    content: 'Found references',
    payload: 'opaque-provider-data',
  };
  const rows = traceRows([response('2', [call('a'), provider])], [pending('a')]);
  assert.equal(rows[0].status, 'pending');
  assert.equal(rows[1].status, 'provider');
  assert.equal(rows[1].summary, 'Found references');
  assert.notEqual(rows[0].key, rows[1].key);
  const live = traceRows([], [], preview('1', [{ ...provider, index: 0, content: '' }]))[0];
  assert.equal(live.status, 'running');
  assert.equal(live.summary, '');
  assert.equal(live.key, rows[1].key);
});

test('reasoning retains readable content without rendering opaque data as text', () => {
  const rows = traceRows([
    response('1', [
      {
        type: 'reasoning',
        content: null,
        redacted_content: 'secret-opaque',
        attestation: 'signature',
      },
    ]),
  ]);
  assert.equal(rows[0].summary, 'Reasoning hidden by provider');
  assert.equal(rows[0].text, '');
  assert.equal(rows[0].block.redacted_content, 'secret-opaque');
});

test('reasoning without text yet reads as in progress while it streams', () => {
  const live = traceRows([], [], preview('1', [{ index: 0, type: 'reasoning', text: '' }]))[0];
  assert.equal(live.summary, 'Thinking…');
  assert.equal(live.streaming, true);
});

test('newer response, compaction, and turn end events each suppress obsolete previews', () => {
  const stale = preview('1', [{ index: 0, ...text('Old preview') }]);
  for (const committed of [
    response('2', []),
    end('2'),
    event('2', { type: 'compaction', last_event: '1', input: [] }),
  ]) {
    assert.equal(traceRows([committed], [], stale).length, 1);
  }
});

test('preview blocks are sorted by index without modifying the preview', () => {
  const live = preview('1', [
    { index: 9, ...text('Later') },
    { index: 2, ...text('Earlier') },
  ]);
  const before = structuredClone(live);
  assert.deepEqual(
    traceRows([], [], live).map((row) => row.summary),
    ['Earlier', 'Later'],
  );
  assert.deepEqual(live, before);
});

test('ordering and preview replacement preserve cursors beyond number precision', () => {
  const first = '340282366920938463463374607431768211454';
  const second = '340282366920938463463374607431768211455';
  const rows = traceRows(
    [response(second, [text('Second')]), response(first, [text('First')])],
    [],
    preview(first, [{ index: 0, ...text('Old preview') }]),
  );
  assert.deepEqual(
    rows.map((row) => row.summary),
    ['First', 'Second'],
  );
});

test('unknown events and blocks remain inspectable', () => {
  const unknown = event('1', { type: 'future_event', data: 'value' });
  const rows = traceRows([
    unknown,
    response('2', [{ type: 'future_block', data: 'value' }]),
    response('3', []),
  ]);
  assert.equal(rows[0].kind, 'unknown');
  assert.equal(rows[0].event, unknown);
  assert.equal(rows[1].kind, 'unknown');
  assert.match(rows[1].text, /future_block/);
  assert.equal(rows[2].summary, 'No visible output');
});

test('revised and deleted events update derived rows without stale result status', () => {
  const log = new Conversation();
  const model = response('1', [call('a')]);
  log.eventPage([model, result('2', 'a')], '3');
  log.update({ events: [result('2', 'a', true)] }, '4');
  assert.equal(traceRows(log.orderedEvents())[0].status, 'error');
  log.update({ events: [{ cursor: '2', status: 'deleted' }] }, '5');
  log.eventPage([result('2', 'a')], '3');
  assert.equal(traceRows(log.orderedEvents())[0].status, 'unavailable');
  log.update({ events: [{ cursor: '1', status: 'deleted' }] }, '6');
  assert.deepEqual(traceRows(log.orderedEvents()), []);
});

test('deleting a call preserves its result as an orphan rather than hiding it', () => {
  const rows = traceRows([{ cursor: '1', status: 'deleted' }, result('2', 'a')]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].key, 'tool:a');
  assert.equal(rows[0].status, 'complete');
});

test('projection leaves source events and tool records untouched', () => {
  const events = [result('2', 'a'), response('1', [call('a')])];
  const tools = [pending('a')];
  const before = structuredClone({ events, tools });
  traceRows(events, tools);
  assert.deepEqual({ events, tools }, before);
});

test('argument summaries handle common fields, JSON fragments, and generic objects', () => {
  assert.equal(inputSummary({ command: 'npm test', cwd: '/workspace' }), 'npm test');
  assert.equal(
    inputSummary({ file_path: 'public/app.js', content: 'Long content' }),
    'public/app.js',
  );
  assert.equal(inputSummary('{"path":"public/app.js"}'), 'public/app.js');
  assert.equal(inputSummary('{"path":'), '{"path":');
  assert.equal(inputSummary({ arbitrary: 42 }), 'arbitrary 42');
  assert.equal(
    inputSummary({ role: 'helper', prompt: 'Check it', images: [] }),
    'role helper · prompt Check it · images empty list',
  );
  assert.equal(inputSummary({ path: ['a', 'b'] }), 'a, b');
  assert.equal(inputSummary({ prompt: 'A long task', title: 'Audit' }), 'Audit');
  assert.equal(inputSummary(undefined), '');
  assert.equal(compactText('first\n  second'), 'first second');
  assert.equal(compactText('x'.repeat(500)).length, 240);
});

test('result summaries support text, structured-only, empty, and error output', () => {
  assert.equal(outputSummary({ content: [text('first\nsecond')] }), 'first second');
  assert.equal(outputSummary({ content: [], structured_content: { count: 2 } }), 'count 2');
  assert.equal(outputSummary({ content: [], structured_content: {} }), 'Empty');
  assert.equal(outputSummary({ content: [], structured_content: [] }), 'Empty list');
  assert.equal(outputSummary({ content: [], structured_content: '' }), 'Empty text');
  assert.equal(outputSummary({ content: [] }), 'No output');
  assert.equal(outputSummary({ content: [], is_error: true }), 'Tool returned an error');
});

test('calls show how many agents they created, by call ID, whatever the tool or result', () => {
  const rows = traceRows(
    [response('1', [call('a'), call('b'), call('c')]), result('2', 'b')],
    [pending('a')],
    null,
    new Map([
      ['a', 2],
      ['b', 1],
    ]),
  );
  assert.deepEqual(
    rows.map((row) => [row.key, row.status, row.subagents]),
    [
      ['tool:a', 'pending', 2],
      ['tool:b', 'complete', 1],
      ['tool:c', 'unavailable', 0],
    ],
  );
});

test('a running call outside the loaded history keeps its count, and earlier calls bring theirs', () => {
  const log = new Conversation();
  log.eventPage([end('9')], '20');
  log.toolCallPage([{ ...pending('b'), subagents: 1 }], '20');
  const rows = () =>
    traceRows(log.orderedEvents(), log.tools.values(), null, log.subagents).map((row) => [
      row.key,
      row.status,
      row.subagents,
    ]);
  assert.deepEqual(rows(), [
    ['event:9', undefined, undefined],
    ['tool:b', 'pending', 1],
  ]);

  log.eventPage(
    [
      { ...response('1', [call('old:call/1')]), subagents: { 'old:call/1': 4 } },
      result('2', 'old:call/1'),
    ],
    '21',
    '9',
  );
  assert.deepEqual(rows(), [
    ['tool:old:call/1', 'complete', 4],
    ['event:9', undefined, undefined],
    ['tool:b', 'pending', 1],
  ]);
});

test('tool input and structured output do not invent counts for resumed agents', () => {
  const output = result('3', 'resume');
  output.payload.output.structured_content = { agent: '2' };
  const rows = traceRows(
    [response('1', [call('create'), call('resume', { agent: '2' })]), output],
    [],
    null,
    new Map([['create', 1]]),
  );
  assert.deepEqual(
    rows.map((row) => row.subagents),
    [1, 0],
  );
});

test('a call is named by its tool and arguments, or its tool alone while it runs unloaded', () => {
  const events = [response('1', [{ ...call('a', { title: 'Review auth' }), toolkit: 'agents' }])];
  const tools = [{ ...pending('b', true), toolkit: 'agents', tool: 'delegate' }];
  assert.deepEqual(callName(events, tools, 'a'), { name: 'agents · read', summary: 'Review auth' });
  assert.deepEqual(callName(events, tools, 'b'), { name: 'agents · delegate', summary: '' });
  assert.equal(callName(events, tools, 'c'), null);
});

// The app needs a browser to run, so this reads its source: a call's count comes with the
// conversation, the Subagents page reads its own pages, and the stalled search reads only children
// on stalled branches.
test('opening an agent or Trace reads no subagents beyond one that offers their page', async () => {
  const source = (name) => readFile(new URL(`../public/${name}`, import.meta.url), 'utf8');
  const reads = (text) => text.match(/`\/agents\?parent=[^`]*`/g) || [];
  const [probe, ...others] = reads(await source('app.js'));
  assert.deepEqual(others, []);
  assert.match(probe, /&limit=1`$/);
  assert.deepEqual(reads(await source('stalled.js')), [
    '`/agents?parent=${parent}&stalled=true&limit=100${from}`',
  ]);
});

test('a message from a background task names the call that sent it', () => {
  const input = (cursor, origin) =>
    event(cursor, { type: 'input', message_id: cursor, origin, content: [text('Build failed')] });
  const task = (call_id) => ({ type: 'tool_call', call_id });
  const rows = traceRows(
    [
      response('1', [call('watch', { url: 'https://ci.example.com' }, true)]),
      input('2', task('watch')),
      input('3', task('older')),
      input('4', task('gone')),
      input('5', { type: 'client' }),
      input('6'),
    ],
    [{ ...pending('older', true), tool: 'monitor' }],
  );
  const from = (cursor) => rows.find((row) => row.key === `event:${cursor}`).from;

  assert.deepEqual(from('2'), { id: 'watch', name: 'read', summary: 'https://ci.example.com' });
  assert.deepEqual(from('3'), { id: 'older', name: 'monitor', summary: '' });
  assert.deepEqual(from('4'), { id: 'gone' });
  assert.equal(from('5'), undefined);
  assert.equal(from('6'), undefined);
});
