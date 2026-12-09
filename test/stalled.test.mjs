import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  Resume,
  StalledSearch,
  deadlineTime,
  findStalled,
  needsAttention,
  stallNotice,
  stallReason,
  stallStatus,
  stalledRoots,
  waitingStatus,
} from '../public/stalled.js';
import { AgentList } from '../public/state.js';

const toolNotFound = {
  kind: 'tool_not_found',
  role: 'broken',
  alias: 'missing',
  tool: 'tools:missing',
};

test('formats known stall reasons from their kind and names', () => {
  assert.equal(
    stallReason(toolNotFound),
    'Role “broken” uses tool “tools:missing”, which doesn’t exist.',
  );
  assert.equal(
    stallReason({ kind: 'model_error', model: 'openai:gpt' }),
    'Model “openai:gpt” can’t be used until its connection or settings are fixed.',
  );
  assert.equal(
    stallReason({ kind: 'invalid_tool_parameters', role: 'writer' }),
    'Role “writer” can’t apply the agent’s parameters to its tools.',
  );
  assert.equal(
    stallReason({ kind: 'tools_error', role: 'triage' }),
    'Role “triage” can’t load its tools and toolkits until a connection or settings are fixed.',
  );
});

test('toolkit stalls name the toolkit', () => {
  assert.equal(
    stallReason({
      kind: 'toolkit_not_found',
      role: 'broken',
      alias: 'linear',
      toolkit: 'linear:default',
    }),
    'Role “broken” uses toolkit “linear:default”, which doesn’t exist.',
  );
  assert.equal(
    stallReason({ kind: 'invalid_toolkit_parameters', role: 'writer' }),
    'Role “writer” can’t apply the agent’s parameters to its toolkits.',
  );
  assert.equal(
    stallReason({ kind: 'toolkit_error', toolkit: 'linear:default' }),
    'Toolkit “linear:default” can’t be used until its connection or settings are fixed.',
  );
  const unknown = { kind: 'unknown_tool_error', alias: 'create_issue' };
  assert.equal(
    stallReason(unknown),
    'A call to unknown tool “create_issue” can’t be answered until its tool provider is fixed.',
  );
  assert.equal(
    stallReason({ ...unknown, toolkit: 'linear' }),
    'A call to unknown tool “linear · create_issue” can’t be answered until its tool provider is fixed.',
  );
});

test('unknown kinds and malformed reasons have no detail', () => {
  assert.equal(stallReason({ kind: 'quota_exhausted', provider: 'x' }), '');
  assert.equal(stallReason({ kind: 'toString' }), '');
  assert.equal(stallReason({ kind: 'model_not_found', role: 'broken' }), '');
  assert.equal(stallReason(null), '');
  assert.deepEqual(stallNotice({ stalled: { kind: 'quota_exhausted' }, stalled_descendants: 0 }), {
    title: 'This agent can’t continue.',
    reason: '',
    waiting: false,
  });
});

test('the agent’s own stall leads, and stalls below start general', () => {
  const activity = (stalled, stalled_descendants) => ({
    turn: 'active',
    stalled,
    stalled_descendants,
  });
  assert.equal(stallNotice(activity(null, 0)), null);
  assert.equal(stallNotice({ turn: 'active' }), null); // Backends without the fields.
  assert.deepEqual(stallNotice(activity(null, 1)), {
    title: 'A subagent can’t continue.',
    reason: '',
    waiting: false,
  });
  const descendant = { id: '3', stalled: { kind: 'role_not_found', role: 'gone' } };
  assert.deepEqual(stallNotice(activity(null, 2), descendant), {
    title: '2 subagents can’t continue.',
    reason: 'Role “gone” doesn’t exist.',
    waiting: false,
  });
  assert.deepEqual(stallNotice(activity(toolNotFound, 1), descendant), {
    title: 'This agent and 1 subagent can’t continue.',
    reason: 'Role “broken” uses tool “tools:missing”, which doesn’t exist.',
    waiting: false,
  });
});

// Noon on 3 December 2026 in Los Angeles, eight hours behind UTC.
const clock = {
  now: Date.UTC(2026, 11, 3, 20),
  locale: 'en-GB',
  timeZone: 'America/Los_Angeles',
};
const today = Date.UTC(2026, 11, 3, 22, 5);
const later = Date.UTC(2026, 11, 6, 1, 30);
const modelError = { kind: 'model_error', model: 'openai:gpt' };

test('a deadline shows as a local time, with its day when that isn’t today', () => {
  assert.equal(deadlineTime(today, clock), '14:05');
  assert.equal(deadlineTime(later, clock), '5 Dec, 17:30');
  // Tonight in Los Angeles is already tomorrow in UTC.
  const tonight = Date.UTC(2026, 11, 4, 4, 10);
  assert.equal(deadlineTime(tonight, clock), '20:10');
  assert.equal(deadlineTime(tonight, { ...clock, timeZone: 'UTC' }), '4 Dec, 4:10');
});

test('a stall with a deadline waits instead of needing someone', () => {
  const activity = (changes) => ({ turn: 'active', stalled: modelError, ...changes });
  assert.deepEqual(stallNotice(activity({ stalled_until: today }), null, clock), {
    title: 'This agent is waiting until 14:05.',
    reason: 'Model “openai:gpt” is unavailable until then.',
    waiting: true,
  });
  assert.deepEqual(stallNotice(activity({ stalled_until: later }), null, clock), {
    title: 'This agent is waiting until 5 Dec, 17:30.',
    reason: 'Model “openai:gpt” is unavailable until then.',
    waiting: true,
  });
  // Reasons that no deadline fixes keep their sentence, and unknown kinds have none.
  assert.equal(
    stallNotice(activity({ stalled: toolNotFound, stalled_until: today }), null, clock).reason,
    'Role “broken” uses tool “tools:missing”, which doesn’t exist.',
  );
  assert.deepEqual(
    stallNotice(activity({ stalled: { kind: 'quota' }, stalled_until: today }), null, clock),
    { title: 'This agent is waiting until 14:05.', reason: '', waiting: true },
  );
});

test('reasons that can pass are worded for the wait', () => {
  assert.equal(
    stallReason({ kind: 'tool_error', tool: 'web:search' }, 'then'),
    'Tool “web:search” is unavailable until then.',
  );
  assert.equal(
    stallReason({ kind: 'toolkit_error', toolkit: 'linear:default' }, 'then'),
    'Toolkit “linear:default” is unavailable until then.',
  );
  assert.equal(
    stallReason({ kind: 'tools_error', role: 'triage' }, 'then'),
    'Role “triage” can’t load its tools and toolkits until then.',
  );
  assert.equal(
    stallReason({ kind: 'unknown_tool_error', alias: 'create_issue', toolkit: 'linear' }, '14:05'),
    'A call to unknown tool “linear · create_issue” can’t be answered until 14:05.',
  );
});

test('a missing or malformed deadline is a stall that needs someone', () => {
  const attention = {
    title: 'This agent can’t continue.',
    reason: 'Model “openai:gpt” can’t be used until its connection or settings are fixed.',
    waiting: false,
  };
  for (const stalled_until of [undefined, null, '1796274300000', NaN, 1e20, {}, true]) {
    const agent = { stalled: modelError, stalled_until, stalled_descendants: 0 };
    assert.deepEqual(stallNotice(agent, null, clock), attention);
    assert.equal(stallStatus(agent, clock).status, 'Stalled');
    assert.equal(stalledRoots([{ id: '1', ...agent }]).size, 1);
  }
  // A deadline without a stall means nothing.
  assert.equal(stallNotice({ stalled: null, stalled_until: today }, null, clock), null);
  assert.equal(stallStatus({ stalled: null, stalled_until: today }, clock), null);
});

test('a stalled subagent’s deadline shows when it is the only one stalled', () => {
  const descendant = { id: '3', stalled: modelError, stalled_until: today };
  const below = (stalled_descendants, changes) => ({
    stalled: null,
    stalled_descendants,
    ...changes,
  });
  assert.deepEqual(stallNotice(below(1), descendant, clock), {
    title: 'A subagent is waiting until 14:05.',
    reason: 'Model “openai:gpt” is unavailable until then.',
    waiting: true,
  });
  // Fleet only counts the others, so they may still need someone.
  assert.deepEqual(stallNotice(below(2), descendant, clock), {
    title: '2 subagents can’t continue.',
    reason: 'Model “openai:gpt” is unavailable until 14:05.',
    waiting: false,
  });
  assert.equal(
    stallNotice(below(2), { ...descendant, stalled: { kind: 'quota' } }, clock).reason,
    'One is waiting until 14:05.',
  );
  assert.deepEqual(
    stallNotice(below(1, { stalled: modelError, stalled_until: later }), descendant, clock),
    {
      title: 'This agent is waiting until 5 Dec, 17:30, and 1 subagent can’t continue.',
      reason: 'Model “openai:gpt” is unavailable until then.',
      waiting: false,
    },
  );
  // The agent's own stall without a deadline leads as before.
  assert.equal(
    stallNotice(below(1, { stalled: toolNotFound }), descendant, clock).title,
    'This agent and 1 subagent can’t continue.',
  );
});

test('Trace tells an agent’s own stall from one below it', () => {
  assert.equal(stallStatus({ stalled: null, stalled_descendants: 0 }), null);
  assert.equal(stallStatus({}), null);
  assert.deepEqual(stallStatus({ stalled: toolNotFound, stalled_descendants: 2 }), {
    status: 'Stalled',
    reason: 'Role “broken” uses tool “tools:missing”, which doesn’t exist.',
  });
  assert.deepEqual(stallStatus({ stalled: null, stalled_descendants: 1 }), {
    status: 'Subagent stalled',
    reason: '',
  });
  assert.equal(
    stallStatus({ stalled: null, stalled_descendants: 3 }).status,
    '3 subagents stalled',
  );
});

test('Trace shows a waiting subagent’s deadline in place of Stalled', () => {
  const agent = { stalled: modelError, stalled_until: today, stalled_descendants: 0 };
  assert.deepEqual(stallStatus(agent, clock), {
    status: 'Waiting until 14:05',
    reason: 'Model “openai:gpt” is unavailable until then.',
  });
  assert.equal(
    stallStatus({ ...agent, stalled_until: later }, clock).status,
    'Waiting until 5 Dec, 17:30',
  );
  // Stalls below a waiting agent may need someone, so it says so and its dot stays red.
  assert.equal(
    stallStatus({ ...agent, stalled_descendants: 2 }, clock).status,
    'Waiting until 14:05 · 2 stalled below',
  );
  assert.equal(needsAttention(agent), false);
  assert.equal(needsAttention({ ...agent, stalled_descendants: 1 }), true);
  assert.equal(needsAttention({ ...agent, stalled_until: null }), true);
  assert.equal(needsAttention({ stalled: null, stalled_descendants: 0 }), false);
});

// Fleet's scan of an agent's children on stalled branches, a page at a time.
function stalledScan(tree, paths = []) {
  return async (path) => {
    paths.push(path);
    const { searchParams } = new URL(path, 'http://fleet');
    assert.equal(searchParams.get('stalled'), 'true');
    const agents = tree[searchParams.get('parent')] || [];
    const from = Number(searchParams.get('from') || 0);
    const next = from + 1 < agents.length ? String(from + 1) : null;
    return { agents: agents.slice(from, from + 1), next };
  };
}

test('descends only into branches that report stalled agents, with the stalled scan', async () => {
  const tree = {
    1: [{ id: '3', stalled: null, stalled_descendants: 1 }],
    3: [{ id: '4', stalled: null, stalled_descendants: 1 }],
    4: [
      { id: '7', stalled: null, stalled_descendants: 2 },
      { id: '10', stalled: toolNotFound, stalled_descendants: 0 },
      { id: '9', stalled: toolNotFound, stalled_descendants: 0 },
    ],
  };
  const paths = [];
  // Of the nearest, the one with the lowest ID is named, whatever order Fleet scans them in.
  assert.equal((await findStalled('1', stalledScan(tree, paths))).id, '9');
  assert.deepEqual(paths, [
    '/agents?parent=1&stalled=true&limit=100',
    '/agents?parent=3&stalled=true&limit=100',
    '/agents?parent=4&stalled=true&limit=100',
    '/agents?parent=4&stalled=true&limit=100&from=1',
    '/agents?parent=4&stalled=true&limit=100&from=2',
  ]);
});

test('a descent that races with a cleared stall finds nothing', async () => {
  const tree = { 1: [{ id: '2', stalled: null, stalled_descendants: 0 }] };
  assert.equal(await findStalled('1', stalledScan(tree)), null);
});

test('the notice’s subagent is searched for again whenever the activity changes', async () => {
  const tree = { 1: [{ id: '2', stalled: toolNotFound, stalled_descendants: 0 }] };
  const paths = [];
  const scan = stalledScan(tree, paths);
  let changes = 0;
  const search = new StalledSearch('1', scan, () => (changes += 1));
  const below = (count) => ({ stalled: null, stalled_until: null, stalled_descendants: count });

  // Nothing is read until something below is stalled.
  assert.equal(search.agent(below(0), '5'), null);
  assert.deepEqual(paths, []);
  assert.equal(search.agent(below(1), '6'), null);
  await new Promise(setImmediate);
  assert.equal(changes, 1);
  assert.equal(search.agent(below(1), '6').id, '2');
  assert.equal(paths.length, 1);

  // Another subagent stalls in its place. The count is the same, but the activity changed.
  const gone = { kind: 'role_not_found', role: 'gone' };
  tree[1] = [{ id: '3', stalled: gone, stalled_descendants: 0 }];
  assert.equal(search.agent(below(1), '8').id, '2');
  await new Promise(setImmediate);
  assert.equal(search.agent(below(1), '8').id, '3');

  // A lower count can be that subagent recovering, so the notice is general until the search ends.
  tree[1].push({ id: '4', stalled: toolNotFound, stalled_descendants: 0 });
  search.agent(below(2), '9');
  await new Promise(setImmediate);
  tree[1].shift();
  assert.equal(search.agent(below(1), '10'), null);
  await new Promise(setImmediate);
  assert.equal(search.agent(below(1), '10').id, '4');

  // Once nothing below is stalled the notice names none, and it searches again when one stalls.
  assert.equal(search.agent(below(0), '11'), null);
  assert.equal(paths.length, 5);
  assert.equal(search.agent(below(1), '12'), null);
  await new Promise(setImmediate);
  assert.equal(paths.length, 6);
  assert.equal(search.agent(below(1), '12').id, '4');
});

test('the subagent a notice names is read again, as its stall can change alone', async () => {
  const waiting = { kind: 'model_error', model: 'm' };
  const tree = { 1: [{ id: '2', stalled: waiting, stalled_until: 1000, stalled_descendants: 0 }] };
  const scan = stalledScan(tree);
  const reads = [];
  const read = async (path) => {
    if (!path.endsWith('/activity')) return scan(path);
    reads.push(path);
    return { turn: 'active', stalled: waiting, stalled_until: 2000, stalled_descendants: 0 };
  };
  const search = new StalledSearch('1', read, () => {});
  const activity = { stalled: null, stalled_until: null, stalled_descendants: 1 };
  search.agent(activity, '6');
  await new Promise(setImmediate);
  assert.equal(search.agent(activity, '6').stalled_until, 1000);
  await search.reread();
  assert.deepEqual(reads, ['/agents/2/activity']);
  assert.equal(search.agent(activity, '6').stalled_until, 2000);
});

const agent = (id, version, changes = {}) => ({
  id,
  version,
  inbox: 'busy',
  role: 'test',
  since: Number(id),
  position: `busy:${id}:${id}`,
  stalled: null,
  stalled_descendants: 0,
  ...changes,
});

test('the sidebar marks roots that are stalled or have stalled agents below them', () => {
  const list = new AgentList();
  list.page({
    agents: [
      agent('1', '10'),
      agent('2', '10', { stalled: toolNotFound }),
      agent('3', '10', { inbox: 'settled', stalled_descendants: 2 }),
      agent('4', '10', { stalled: toolNotFound, parent: { agent: '3', call: 'delegate' } }),
      agent('5', '10', { inbox: 'snoozed', pinned: 1, stalled_descendants: 1 }),
    ],
  });
  const marked = stalledRoots(list.agents.values());
  assert.deepEqual([...marked].sort(), ['2', '3', '5']);
  // The global count is of conversations, not of the stalled agents in them.
  assert.equal(marked.size, 3);
});

test('the sidebar leaves a root alone when only its own stall waits for a deadline', () => {
  const waiting = { stalled: modelError, stalled_until: today };
  const list = new AgentList();
  list.page({
    agents: [
      agent('1', '10', waiting),
      agent('2', '10', { ...waiting, stalled_descendants: 1 }),
      // Fleet doesn't say whether stalled agents below have deadlines.
      agent('3', '10', { stalled_descendants: 1 }),
      agent('4', '10', { ...waiting, parent: { agent: '3', call: 'delegate' } }),
      agent('5', '10', { stalled: modelError }),
    ],
  });
  const marked = stalledRoots(list.agents.values());
  assert.deepEqual([...marked].sort(), ['2', '3', '5']);
  // The waiting root keeps its place and says when it goes on.
  assert.deepEqual(list.section('busy', marked).map((agent) => agent.id), ['1']);
  assert.equal(waitingStatus(list.agents.get('1'), clock), 'Waiting until 14:05');
  assert.equal(waitingStatus(list.agents.get('5'), clock), '');
  // Its deadline passes and Fleet clears the stall.
  list.update({ agents: [agent('1', '11', { stalled_until: null })] }, '11');
  assert.equal(waitingStatus(list.agents.get('1'), clock), '');
});

test('a cleared stall unmarks its root until it stalls again', () => {
  const list = new AgentList();
  list.page({ agents: [agent('2', '10', { stalled: toolNotFound })] });
  list.update({ agents: [agent('2', '11')] }, '11');
  assert.equal(stalledRoots(list.agents.values()).size, 0);
  // A page read before the stall cleared doesn't bring it back.
  list.page({ agents: [agent('2', '10', { stalled: toolNotFound })] });
  assert.equal(stalledRoots(list.agents.values()).size, 0);
  list.update({ agents: [agent('2', '12', { stalled_descendants: 1 })] }, '12');
  assert.deepEqual([...stalledRoots(list.agents.values())], ['2']);
});

test('the open agent stays marked while its notice holds through a retry', () => {
  const list = new AgentList();
  list.page({ agents: [agent('1', '10'), agent('2', '10', { stalled: toolNotFound })] });
  // Fleet clears the stall to retry; the notice is still in place.
  list.update({ agents: [agent('2', '11')] }, '11');
  assert.deepEqual([...stalledRoots(list.agents.values(), '2')], ['2']);
  // It stalls again without ever leaving, and the count never dropped.
  list.update({ agents: [agent('2', '12', { stalled: toolNotFound })] }, '12');
  assert.deepEqual([...stalledRoots(list.agents.values(), '2')], ['2']);
  // A retry that worked lets the notice go, and the mark with it.
  list.update({ agents: [agent('2', '13')] }, '13');
  assert.equal(stalledRoots(list.agents.values(), null).size, 0);
  // A deleted agent isn't held.
  list.update({ removed: ['2'] }, '14');
  assert.equal(stalledRoots(list.agents.values(), '2').size, 0);
});

const stalled = { title: 'This agent can’t continue.', reason: '' };
const at = (revision, changes = {}) => ({
  revision,
  notice: stalled,
  latest: '9',
  preview: null,
  work: true,
  ...changes,
});
const accepted =
  (activityRevision = '43') =>
  async (url, options) =>
    options.method === 'POST'
      ? new Response(null, { status: 202 })
      : new Response(JSON.stringify({ turn: 'active', stalled: null, stalled_descendants: 0 }), {
          headers: { 'read-revision': activityRevision },
        });

test('resumes with an empty body, then reads activity to order the outcome', async (context) => {
  const calls = [];
  const respond = accepted();
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, ...options });
    return respond(url, options);
  });
  const resume = new Resume('7');
  const request = resume.send(at('40'), true);
  assert.deepEqual(resume.status(at('40')), { notice: stalled, retrying: true });
  const read = await request;
  assert.equal(calls[0].url, '/api/agents/7/resumes');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].body, '{}');
  assert.equal(calls[0].headers['content-type'], 'application/json');
  assert.ok(calls[0].headers['idempotency-key']);
  assert.equal(calls[1].url, '/api/agents/7/activity');
  assert.equal(read.revision, '43');
  assert.equal(resume.operation, null);
});

test('the notice stays in place until Fleet reports how the retry went', async (context) => {
  context.mock.method(globalThis, 'fetch', accepted('43'));
  const resume = new Resume('7');
  await resume.send(at('40'), true);
  // Updates from before the resume took effect don't decide anything, even a stall below.
  const below = { title: 'This agent and 1 subagent can’t continue.', reason: '' };
  assert.deepEqual(resume.status(at('41', { notice: below })), { notice: stalled, retrying: true });
  // Cleared, with nothing new in the conversation: Fleet is working on the retry.
  assert.deepEqual(resume.status(at('43', { notice: null })), { notice: stalled, retrying: true });
  // The same error stalls it again. The notice never left.
  assert.deepEqual(resume.status(at('44')), { notice: stalled, retrying: false });
  assert.equal(resume.retry, null);
});

test('a retry settles once the conversation moves on or no work remains', () => {
  const started = { revision: '40', notice: stalled, latest: '9', own: true, confirmed: true };
  for (const outcome of [
    { latest: '10' },
    { preview: { status: 'streaming', output: [] } },
    { work: false },
  ]) {
    const resume = new Resume('7');
    resume.retry = { ...started, preview: JSON.stringify(null) };
    assert.equal(resume.status(at('41', { notice: null })).retrying, true);
    assert.deepEqual(resume.status(at('41', { notice: null, ...outcome })), {
      notice: null,
      retrying: false,
    });
  }
});

test('output that was already streaming is not progress', () => {
  const preview = { status: 'streaming', input_cursor: '9', output: [] };
  const resume = new Resume('7');
  resume.retry = {
    revision: '40',
    notice: stalled,
    latest: '9',
    preview: JSON.stringify(preview),
    own: true,
    confirmed: true,
  };
  assert.equal(resume.status(at('41', { notice: null, preview })).retrying, true);
});

test('a subagent’s retry settles when Fleet reports its stall cleared', () => {
  const resume = new Resume('7');
  resume.retry = { revision: '40', notice: stalled, latest: '9', own: false, confirmed: true };
  assert.equal(resume.status(at('39')).retrying, true);
  assert.deepEqual(resume.status(at('40', { notice: null })), { notice: null, retrying: false });
});

test('a reload from before the retry forgets it', () => {
  const resume = new Resume('7');
  resume.retry = { revision: '40', notice: stalled, latest: '9', own: true, confirmed: true };
  resume.reloaded('45');
  assert.ok(resume.retry);
  resume.reloaded('2');
  assert.equal(resume.retry, null);
});

test('a second press while retrying sends nothing', async (context) => {
  const posts = [];
  const respond = accepted();
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    if (options.method === 'POST') posts.push(options);
    return respond(url, options);
  });
  const resume = new Resume('7');
  await Promise.all([resume.send(at('40'), true), resume.send(at('40'), true)]);
  await resume.send(at('43', { notice: null }), true);
  assert.equal(posts.length, 1);
});

const lostConnection = async (context, resume, revision) => {
  const failed = assert.rejects(resume.send(at(revision), true), /Connection lost/);
  await new Promise(setImmediate);
  context.mock.timers.tick(400);
  await new Promise(setImmediate);
  context.mock.timers.tick(800);
  await failed;
};

test('an uncertain resume keeps its idempotency key; a rejected one does not', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const attempts = [];
  const respond = accepted();
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    if (options.method !== 'POST') return respond(url, options);
    attempts.push(options);
    if (attempts.length <= 3) throw new TypeError('Connection lost');
    if (attempts.length === 4)
      return new Response(JSON.stringify({ error: { message: 'Agent not found' } }), {
        status: 404,
      });
    return respond(url, options);
  });
  const resume = new Resume('7');
  await lostConnection(context, resume, '40');
  assert.ok(resume.operation);
  // A failed request offers Retry again.
  assert.deepEqual(resume.status(at('40')), { notice: stalled, retrying: false });
  await assert.rejects(resume.send(at('40'), true), { status: 404 });
  assert.equal(resume.operation, null);
  await resume.send(at('40'), true);
  const keys = attempts.map((attempt) => attempt.headers['idempotency-key']);
  assert.equal(new Set(keys.slice(0, 4)).size, 1);
  assert.notEqual(keys[4], keys[0]);
});

test('once activity changes, an uncertain resume’s key is not reused', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const attempts = [];
  const respond = accepted('50');
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    if (options.method !== 'POST') return respond(url, options);
    attempts.push(options);
    if (attempts.length <= 3) throw new TypeError('Connection lost');
    return respond(url, options);
  });
  const resume = new Resume('7');
  await lostConnection(context, resume, '40');
  // The stall cleared and the agent stalled again. A replayed key would not resume the new stall.
  await resume.send(at('42'), true);
  assert.notEqual(attempts[3].headers['idempotency-key'], attempts[0].headers['idempotency-key']);
});
