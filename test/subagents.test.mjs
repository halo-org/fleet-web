import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AgentList, Conversation } from '../public/state.js';
import {
  ChildPages,
  childStatus,
  hasSubagents,
  subagentsPath,
  subagentsRoute,
} from '../public/subagents.js';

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
const ids = (agents) => agents.map((agent) => agent.id);
const page = (agents, next = null) => ({ agents, next });

test('the Subagents page has an address of its own below its agent', () => {
  assert.deepEqual(subagentsRoute('#agent/42/subagents'), { id: '42', call: null });
  assert.deepEqual(subagentsRoute('#agent/340282366920938463463374607431768211455/subagents'), {
    id: '340282366920938463463374607431768211455',
    call: null,
  });
  for (const hash of ['#agent/42', '#agent/42/subagents/', '#agent/x/subagents', '#subagents'])
    assert.equal(subagentsRoute(hash), null);
});

test('a page of one call’s subagents adds the call to the address', () => {
  const call = 'old:call/1 & more';
  assert.equal(subagentsPath('42'), '#agent/42/subagents');
  assert.equal(subagentsPath('42', call), '#agent/42/subagents?call=old%3Acall%2F1%20%26%20more');
  assert.deepEqual(subagentsRoute(subagentsPath('42', call)), { id: '42', call });
  // Fleet reads an empty call as one that created no agents, not as no call at all.
  assert.deepEqual(subagentsRoute('#agent/42/subagents?call='), { id: '42', call: '' });
  assert.equal(new ChildPages('42', '').next('live').path.includes('&call=&'), true);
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

test('the way to subagents shows once one is found, counted or arrives', () => {
  const agents = [
    child('2', 'idle', 1),
    { ...child('3', 'idle', 1), parent: { agent: '2', call: 'b' } },
  ];
  const none = new Conversation().subagents;
  assert.equal(hasSubagents('1', false, agents, none), true);
  assert.equal(hasSubagents('2', false, agents, none), true);
  assert.equal(hasSubagents('3', false, agents, none), false);
  assert.equal(hasSubagents('3', true, [], none), true);

  // An earlier page of history can be the first to count one.
  const log = new Conversation();
  const call = { type: 'tool_call', id: 'a', tool: 'delegate', is_async: false, input: {} };
  const response = { status: 'settled', cursor: '1', payload: { type: 'model_response', output: [call] } };
  log.eventPage([response], '5');
  assert.equal(hasSubagents('3', false, [], log.subagents), false);
  log.eventPage([{ ...response, subagents: { a: 1 } }], '6', '2');
  assert.equal(hasSubagents('3', false, [], log.subagents), true);
});

test('Live lists working subagents and then idle ones, newest first, and Ended the rest', () => {
  const agents = [
    child('2', 'idle', 10),
    child('3', 'working', 20),
    child('4', 'ended', 30),
    child('5', 'working', 40),
    child('6', 'idle', 50),
    child('7', 'ended', 60),
    { ...child('8', 'working', 70), parent: { agent: '9', call: 'b' } },
  ];
  const pages = new ChildPages('1');
  assert.deepEqual(
    pages.next('live').path,
    '/agents?parent=1&state=working&direction=backward&limit=100',
  );
  assert.deepEqual(pages.rows('live', agents), []);
  pages.page('working', page([agents[3], agents[1]]));
  assert.equal(pages.next('live').path, '/agents?parent=1&state=idle&direction=backward&limit=100');
  pages.page('idle', page([agents[4], agents[0]]));
  assert.equal(pages.next('live'), null);
  assert.deepEqual(ids(pages.rows('live', agents)), ['5', '3', '6', '2']);

  // Ended loads only when it is shown.
  assert.deepEqual(pages.rows('ended', agents), []);
  pages.page('ended', page([agents[5], agents[2]]));
  assert.deepEqual(ids(pages.rows('ended', agents)), ['7', '4']);
});

test('pages list a continuous run, and idle agents wait until working ones are complete', () => {
  const agents = [
    child('2', 'working', 40),
    child('3', 'working', 30),
    child('4', 'working', 20),
    child('5', 'idle', 10),
  ];
  const pages = new ChildPages('1');
  // The list already knows the older agents, from Trace or the collection.
  pages.page('working', page([agents[0], agents[1]], 'working:30:3'));
  assert.deepEqual(ids(pages.rows('live', agents)), ['2', '3']);
  assert.equal(
    pages.next('live').path,
    '/agents?parent=1&state=working&direction=backward&limit=100&from=working%3A30%3A3',
  );
  pages.page('working', page([agents[2]]));
  assert.deepEqual(ids(pages.rows('live', agents)), ['2', '3', '4']);
  pages.page('idle', page([agents[3]]));
  assert.deepEqual(ids(pages.rows('live', agents)), ['2', '3', '4', '5']);
});

test('an older page cannot undo a newer update', () => {
  const list = new AgentList();
  const pages = new ChildPages('1');
  const working = { ...child('2', 'working', 10), version: '3' };
  const ended = { ...child('2', 'ended', 50), version: '4' };
  list.update({ agents: [ended] }, '20');
  // A page read before the agent ended arrives after the update.
  list.page(page([working]));
  pages.page('working', page([working]));
  pages.page('idle', page([]));
  pages.page('ended', page([]));
  assert.deepEqual(pages.rows('live', list.agents.values()), []);
  assert.deepEqual(pages.rows('ended', list.agents.values()), [ended]);
});

test('agents move between views as their state changes', () => {
  const list = new AgentList();
  const pages = new ChildPages('1');
  const agents = [
    child('2', 'working', 10),
    child('3', 'idle', 20),
    child('4', 'ended', 5, { version: '1' }),
  ];
  list.page(page(agents));
  pages.page('working', page([agents[0]]));
  pages.page('idle', page([agents[1]]));
  pages.page('ended', page([agents[2]], 'ended:5:4'));
  const rows = (view) => ids(pages.rows(view, list.agents.values()));

  // Agents that enter a state are its newest, so they join at once.
  list.update({ agents: [{ ...child('2', 'idle', 30), version: '2' }] }, '2');
  assert.deepEqual(rows('live'), ['2', '3']);
  list.update({ agents: [{ ...child('3', 'ended', 40), version: '2' }] }, '3');
  assert.deepEqual(rows('live'), ['2']);
  assert.deepEqual(rows('ended'), ['3', '4']);
  list.update({ agents: [child('5', 'working', 50)] }, '4');
  assert.deepEqual(rows('live'), ['5', '2']);

  // An agent older than the pages loaded shows once its page is.
  list.update({ agents: [child('6', 'ended', 1)] }, '5');
  assert.deepEqual(rows('ended'), ['3', '4']);
});

test('after a reconnect, pages are read again as far as they went', () => {
  const agents = [
    child('2', 'working', 40),
    child('3', 'working', 30),
    child('4', 'working', 20),
    child('5', 'idle', 10),
  ];
  const before = new ChildPages('1');
  before.page('working', page([agents[0], agents[1]], 'working:30:3'));
  const after = new ChildPages('1');
  assert.equal(after.reaches(before, 'live'), false);
  after.page('working', page([agents[0]], 'working:40:2'));
  assert.equal(after.reaches(before, 'live'), false);
  after.page('working', page([agents[1]], 'working:30:3'));
  assert.equal(after.reaches(before, 'live'), true);
  // A view that was never shown has nothing to reach.
  assert.equal(after.reaches(before, 'ended'), true);

  // Complete states must be complete again.
  before.page('working', page([agents[2]]));
  before.page('idle', page([agents[3]]));
  assert.equal(after.reaches(before, 'live'), false);
  after.page('working', page([agents[2]]));
  assert.equal(after.reaches(before, 'live'), false);
  after.page('idle', page([agents[3]]));
  assert.equal(after.reaches(before, 'live'), true);
});

test('a page of one call’s subagents reads and lists only those the call created', () => {
  const list = new AgentList();
  const scoped = (id, state, since, version = '1') =>
    child(id, state, since, { version, parent: { agent: '1', call: 'old:call/1' } });
  const pages = new ChildPages('1', 'old:call/1');
  assert.equal(
    pages.next('live').path,
    '/agents?parent=1&call=old%3Acall%2F1&state=working&direction=backward&limit=100',
  );
  const first = page([scoped('2', 'working', 30)], 'working:30:2');
  list.page(first);
  pages.page('working', first);
  assert.equal(
    pages.next('live').path,
    '/agents?parent=1&call=old%3Acall%2F1&state=working&direction=backward&limit=100&from=working%3A30%3A2',
  );
  const rows = (view) => ids(pages.rows(view, list.agents.values()));
  assert.deepEqual(rows('live'), ['2']);

  // The agent's other subagents share the collection and stay off the page.
  list.update({ agents: [child('3', 'working', 40), scoped('4', 'working', 50)] }, '2');
  assert.deepEqual(rows('live'), ['4', '2']);
  pages.page('working', page([]));
  pages.page('idle', page([]));
  pages.page('ended', page([]));
  list.update({ agents: [scoped('2', 'ended', 60, '2'), child('5', 'ended', 70)] }, '3');
  assert.deepEqual(rows('live'), ['4']);
  assert.deepEqual(rows('ended'), ['2']);
});
