import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { Conversation } from '../public/state.js';

// Test the Markdown renderer's output before the browser sanitizes it.
const vendors = {
  '/vendor/marked.js': `export { Marked } from '${import.meta.resolve('marked')}';`,
  '/vendor/purify.js': 'export default { sanitize: html => html };',
};
register(
  `data:text/javascript,${encodeURIComponent(`
    const vendors = ${JSON.stringify(vendors)};
    export const resolve = (specifier, context, next) =>
      vendors[specifier]
        ? { url: 'data:text/javascript,' + encodeURIComponent(vendors[specifier]), shortCircuit: true }
        : next(specifier, context);
  `)}`,
);
globalThis.matchMedia = () => ({ matches: false });
const { chatItems, contentAttachments, markdown, renderEvents, renderPending } =
  await import('../public/render.js');

function mockDocument(context) {
  globalThis.document = {
    createElement: () => ({
      dataset: {},
      textContent: '',
      querySelectorAll: () => [],
      querySelector() {},
      append() {},
      setAttribute() {},
      addEventListener() {},
    }),
  };
  context.after(() => delete globalThis.document);
}

test('blocked Markdown images keep only their escaped alt text', (context) => {
  mockDocument(context);
  for (const uri of [
    'https://example.com/a',
    'data:image/png;base64,AA',
    'fleet://blob/12?x',
    'fleet://blob/01',
  ]) {
    const { innerHTML } = markdown(`![<img src=x> & chart](${uri})`);
    assert.equal(innerHTML.trim(), '<p>&lt;img src=x&gt; &amp; chart</p>');
  }
});

test('only explicit Fleet Markdown produces image placeholders and blob links', (context) => {
  mockDocument(context);
  const { innerHTML } = markdown(
    '![chart](fleet://blob/12) [report](fleet://blob/34) fleet://blob/56\n\n' +
      'safe<br>formatting <span data-blob="99">fake</span>',
  );
  assert.match(innerHTML, /<span data-blob-[\d-]+="12">chart<\/span>/);
  assert.match(innerHTML, /<a href="\/api\/blobs\/34">report<\/a> fleet:\/\/blob\/56/);
  assert.match(innerHTML, /safe<br>formatting/);
  assert.doesNotMatch(innerHTML, /<img|<span data-blob-[\d-]+="99"/);
  const attachment = { type: 'image', blob_id: '12' };
  assert.equal(contentAttachments([attachment, attachment]).length, 1);
});

test('mixed drafts survive reload and removing one file keeps the others', async (context) => {
  const { Attachments } = await import('../public/attachments.js');
  const image = { type: 'image', blob_id: '12' };
  const clip = { type: 'attachment', blob_id: '13', media_type: 'video/mp4', name: 'clip.mp4' };
  const saved = new Map();
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    value: { getItem: (key) => saved.get(key), setItem: (key, value) => saved.set(key, value) },
    configurable: true,
  });
  context.after(() => {
    if (before) Object.defineProperty(globalThis, 'localStorage', before);
    else delete globalThis.localStorage;
  });
  const drafts = () => {
    const items = new Attachments(null, () => 'new', () => {});
    items.render = () => {};
    return items;
  };
  drafts().restore('new', [image, clip]);
  const restored = drafts();
  assert.deepEqual(restored.content(), [image, clip]);
  restored.remove('new', restored.entries()[0]);
  assert.deepEqual(drafts().content(), [clip]);
});

test('removing a draft keeps the upload needed to retry an uncertain send', async () => {
  const { Attachments } = await import('../public/attachments.js');
  const images = new Attachments(null, null, null, null, (id) => id === '1');
  const cancelled = [];
  images.drafts.set('new', ['1', '2'].map((id) => ({
    blob_id: id,
    upload: { cancel: async () => cancelled.push(id) },
  })));
  images.release('new');
  assert.deepEqual(cancelled, ['2']);
});

function conversation() {
  return {
    dataset: {},
    children: [],
    firstElementChild: null,
    replaceChildren() {},
    insertBefore(element) { this.children.push(element); },
  };
}

test('the conversation shows nothing for a detached tool call', () => {
  const container = conversation();
  const detach = {
    cursor: '2',
    status: 'settled',
    payload: {
      type: 'tool_call_detached',
      call_id: 'a',
      output: {
        is_error: false,
        content: [
          { type: 'text', text: 'Running in the background.' },
          { type: 'image', blob_id: '1' },
        ],
      },
    },
  };
  renderEvents(container, [detach], new Set(), { live: true });
  assert.deepEqual(container.children, []);
});

const input = (cursor) => ({ cursor, payload: { type: 'input', content: [] } });
const reply = (cursor, text, tool = false) => ({
  cursor,
  payload: {
    type: 'model_response',
    output: [
      { type: 'text', text },
      ...(tool ? [{ type: 'tool_call', id: cursor, name: 'read', arguments: '{}' }] : []),
    ],
  },
});
const result = (cursor, call_id = 'a', content = []) => ({
  cursor,
  payload: { type: 'tool_result', call_id, output: { is_error: false, content } },
});
const media = (cursor, call) => result(cursor, call, [{ type: 'image', blob_id: cursor }]);
const turnEnd = (cursor, reason = 'completed') => ({
  cursor,
  payload: { type: 'turn_end', reason },
});
const cursors = (items) =>
  items.map((item) => (item.fold ? item.events.map((event) => event.cursor) : item.cursor));

test('a completed turn folds the messages before its final reply', () => {
  const events = [
    input('1'),
    reply('2', 'Reading the file.', true),
    result('3'),
    input('4'),
    reply('5', 'Checking the tests.', true),
    result('6'),
    reply('7', 'Done.'),
    turnEnd('8'),
  ];
  const items = chatItems(events);
  assert.deepEqual(cursors(items), ['1', ['2', '3'], '4', ['5', '6'], '7', '8']);
  assert.deepEqual(items.filter((item) => item.fold).map((item) => item.fold), ['4', '7']);
});

test('each run of text in a response is a message, and the last of a turn stays', () => {
  const search = { type: 'provider_tool_call', call_id: 's', name: 'web_search' };
  const text = (text) => ({ type: 'text', text });
  const output = [search, text('Search 1.'), search, text('Search 2.'), search, text('Found it.')];
  const response = { cursor: '2', payload: { type: 'model_response', output } };
  const [, fold, reply] = chatItems([input('1'), response, turnEnd('3')]);
  const texts = (event) => event.payload.output.map((block) => block.text);
  assert.equal(fold.fold, '2');
  assert.deepEqual(fold.events.map((event) => [event.part, texts(event)]), [
    [undefined, ['Search 1.']],
    [1, ['Search 2.']],
  ]);
  assert.deepEqual([reply.part, texts(reply)], [2, ['Found it.']]);

  // A run with nothing to show is not the reply.
  const empty = { ...response, payload: { ...response.payload, output: [...output, search, text('')] } };
  assert.deepEqual(chatItems([input('1'), empty, turnEnd('3')]).at(-2), reply);
});

const task = (cursor) => ({
  cursor,
  payload: { type: 'input', content: [], origin: { type: 'tool_call', call_id: 'a' } },
});

test('tool inputs neither split a fold nor hide replies', () => {
  const events = [task('1'), reply('2', 'Looking.', true), task('3'), reply('4', 'Fixed.')];
  const items = chatItems([...events, turnEnd('5'), task('6')], '2');
  assert.deepEqual(cursors(items), [['2'], '4', '5']);
});

test('updates stay through yields and streaming then fold together before the final reply', () => {
  const log = new Conversation();
  const chat = () => cursors(chatItems(log.orderedEvents()));
  log.eventPage([reply('1', 'Watching.', true), media('2', '1')], '1');
  assert.deepEqual(chat(), ['1', '2']);
  log.update({ events: [turnEnd('3', 'tool_requested')] }, '2');
  assert.deepEqual(chat(), ['1', '2']);

  const events = [
    task('4'),
    reply('5', 'Checking.', true),
    result('6', '5'),
    turnEnd('7', 'tool_requested'),
    task('8'),
  ];
  log.update({ events }, '3');
  const preview = { status: 'streaming', input_cursor: '8', output: [{ type: 'text', text: 'All' }] };
  log.previewEvent({ type: 'preview', data: JSON.stringify(preview) });
  assert.deepEqual(log.preview, preview);
  assert.deepEqual(chat(), ['1', '2', '5', '6']);
  log.update({ events: [reply('9', 'All clear.')] }, '4');
  assert.equal(log.preview, null);
  assert.deepEqual(chat(), ['1', '2', '5', '6', '9']);
  log.update({ events: [turnEnd('10')] }, '5');
  assert.deepEqual(chat(), [['1', '2', '5', '6'], '9', '10']);
});

test('user messages and compactions split folds across yields', () => {
  const events = [
    reply('1', 'Watching.', true),
    media('2', '1'),
    turnEnd('3', 'tool_requested'),
    input('4'),
    reply('5', 'Checking.'),
    { cursor: '6', payload: { type: 'compaction' } },
    reply('7', 'Done.'),
    turnEnd('8'),
  ];
  assert.deepEqual(cursors(chatItems(events)), [['1', '2'], '4', ['5'], '6', '7', '8']);
});

test('a textless completion cannot use a yielded response as its final reply', () => {
  const events = [
    reply('1', 'Starting.'),
    reply('2', 'Waiting.', true),
    turnEnd('3', 'tool_requested'),
  ];
  for (const next of [task('4'), reply('4', '')])
    assert.deepEqual(cursors(chatItems([...events, next, turnEnd('5')])), ['1', '2', '5']);
});

test('a Markdown link definition alone cannot fold yielded updates', (context) => {
  mockDocument(context);
  const container = conversation();
  renderEvents(container, [
    reply('1', 'Watching.', true),
    turnEnd('2', 'tool_requested'),
    task('3'),
    reply('4', '[ref]: https://example.org'),
    turnEnd('5'),
  ], new Set());
  assert.deepEqual(container.children.map((item) => item.dataset.key), ['1']);
});

test('paging back extends a fold across a yield without losing earlier tool media', () => {
  const page = [media('5', 'export'), media('6', '3'), turnEnd('7', 'tool_requested')];
  assert.deepEqual(cursors(chatItems(page, '5')), ['5', '6']);
  const older = [reply('1', 'Earlier.'), turnEnd('2'), reply('3', 'Checking.', true)];
  const events = [...older, ...page, reply('8', 'Done.'), turnEnd('9')];
  const partial = chatItems(events.slice(2), '5');
  assert.deepEqual(cursors(partial), ['3', ['5', '6'], '8', '9']);
  const full = chatItems(events);
  assert.deepEqual(cursors(full), ['1', '2', ['3', '5', '6'], '8', '9']);
  assert.equal(full[2].fold, partial[1].fold);
});

test('tool steering messages leave no pending bubble in chat', () => {
  const container = conversation();
  const task = {
    id: '1',
    origin: { type: 'tool_call', call_id: 'a' },
    content: [{ type: 'image', blob_id: '42' }],
  };
  renderPending(container, [task], false);
  assert.deepEqual(container.children, []);
});

test('events before the loaded history belong to no turn', () => {
  const events = [reply('2', 'Earlier.'), reply('201', 'Reading.', true), reply('202', 'Done.')];
  const items = chatItems([...events, turnEnd('203')], '201');
  assert.deepEqual(cursors(items), ['2', ['201'], '202', '203']);
});

test('turns that did not complete with a shown reply keep their messages', () => {
  const working = [input('1'), reply('2', 'Reading the file.', true), result('3')];
  const interrupted = [...working, turnEnd('4', 'interrupted')];
  const blank = [...working, reply('4', ' \n '), turnEnd('5')];
  const image = { ...result('2'), payload: { type: 'tool_result', output: { content: [] } } };
  image.payload.output.content.push({ type: 'image', blob_id: 'not-a-blob' });
  const unshown = [input('1'), image, reply('3', 'Done.'), turnEnd('4')];
  for (const events of [working, interrupted, blank, unshown])
    assert.ok(chatItems(events).every((item) => !item.fold));
});

test('chat shows the refusal message as plain text, not a reply', (context) => {
  globalThis.document = {
    createElement: () => ({ dataset: {}, children: [], append(child) { this.children.push(child); } }),
  };
  context.after(() => delete globalThis.document);
  const container = conversation();
  const refusal = turnEnd('2', 'refused');
  refusal.payload.message = '<em>Request declined.</em>';
  renderEvents(container, [refusal], new Set());
  const [note] = container.children;
  assert.equal(note.className, 'message refusal');
  assert.deepEqual(note.children.map((child) => child.textContent), ['Request refused', refusal.payload.message]);
});

test('a refusal stays visible when earlier messages fold on the next turn', () => {
  const events = [input('1'), reply('2', 'Checking.', true), turnEnd('3', 'refused')];
  assert.deepEqual(cursors(chatItems(events)), ['1', '2', '3']);
  assert.deepEqual(cursors(chatItems([...events, input('4')])), ['1', ['2'], '3', '4']);
});

test('an interrupted turn folds up to its marker once another turn begins', () => {
  const interrupted = [
    input('1'),
    reply('2', 'Reading the file.', true),
    result('3'),
    reply('4', 'Checking the tests.', true),
    turnEnd('5', 'interrupted'),
  ];
  // A call that outlived the turn does not begin another.
  assert.ok(chatItems([...interrupted, result('6')]).every((item) => !item.fold));

  const items = chatItems([...interrupted, result('6'), input('7')]);
  assert.deepEqual(cursors(items), ['1', ['2', '3', '4'], '5', '6', '7']);
  assert.equal(items[1].fold, '5');

  // A response or compaction begins one too, whether or not it shows anything.
  const silent = { cursor: '7', payload: { type: 'model_response', output: [] } };
  const compaction = { cursor: '7', payload: { type: 'compaction' } };
  for (const next of [silent, compaction]) assert.equal(chatItems([...interrupted, next])[1].fold, '5');
});
