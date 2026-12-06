import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

// The browser loads these from the server's vendor paths. These tests render no Markdown.
const vendors = {
  '/vendor/marked.js': 'export class Marked {}; export const marked = {};',
  '/vendor/purify.js': 'export default {};',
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
const { renderEvents } = await import('../public/render.js');

test('the conversation shows nothing for a detached tool call', () => {
  const added = [];
  const container = {
    dataset: {},
    children: [],
    firstElementChild: null,
    replaceChildren() {},
    insertBefore: (element) => added.push(element),
  };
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
  renderEvents(container, [detach], true);
  assert.deepEqual(added, []);
});
