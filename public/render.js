import { enter } from './motion.js';
import { waitingStatus } from './stalled.js';
import { compare } from './state.js';
import { blobUrl } from './uploads.js';
import { Marked, marked } from '/vendor/marked.js';
import DOMPurify from '/vendor/purify.js';

const paths = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  compose: '<path d="M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6"/><path d="m9 15 1-4 8.5-8.5a2.1 2.1 0 0 1 3 3L13 14l-4 1Z"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  chevron: '<path d="m9 5 7 7-7 7"/>',
  'arrow-up': '<path d="M12 19V5m-6 6 6-6 6 6"/>',
  'arrow-down': '<path d="M12 5v14m-6-6 6 6 6-6"/>',
  'arrow-right': '<path d="M5 12h14m-6-6 6 6-6 6"/>',
  conversation:
    '<path d="M20 11.5a8.5 8.5 0 0 1-8.5 8.5H4l-1 1v-9.5A8.5 8.5 0 0 1 20 11.5Z"/><path d="M7 9h9M7 13h6"/>',
  code: '<path d="m7 7-5 5 5 5m10-10 5 5-5 5m-4-13-2 16"/>',
  activity: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
  subagents:
    '<circle cx="6" cy="5" r="2.5"/><circle cx="17.5" cy="11" r="2.5"/><circle cx="17.5" cy="19" r="2.5"/><path d="M6 7.5V17a2 2 0 0 0 2 2h7M6 11h9"/>',
  compass: '<circle cx="12" cy="12" r="9"/><path d="m16 8-3 5-5 3 3-5 5-3Z"/>',
  spark: '<path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5L12 3Z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  edit: '<path d="m14 5 5 5M4 20l5-1L20 8a2 2 0 0 0-5-5L4 14v6Z"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  sidebar: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
  settings:
    '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>',
  'sign-out': '<path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4m5-12 4 4-4 4m4-4H9"/>',
  refresh: '<path d="M19.5 9A8 8 0 0 0 5 7.5M4.5 15A8 8 0 0 0 19 16.5M19.5 4v5h-5M4.5 20v-5h5"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  sunrise: '<path d="M3 17h18M5 21h14M7 17a5 5 0 0 1 10 0M12 2v7m-3-3 3-3 3 3M3 10l2 2m14 0 2-2"/>',
};

export function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export function icon(name) {
  const span = node('span');
  span.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.conversation}</svg>`;
  return span.firstElementChild;
}

/**
 * Moves focus for someone who tapped or clicked, without a focus ring: they can see where they
 * are. The ring returns as soon as they press a key there.
 */
const quietFocus = new WeakMap();

export function focusQuietly(element) {
  if (!element) return;
  quietFocus.get(element)?.abort();
  const done = new AbortController();
  quietFocus.set(element, done);
  element.classList.add('pointer-focused');
  element.focus({ preventScroll: true });
  const clear = () => {
    element.classList.remove('pointer-focused');
    done.abort();
  };
  element.addEventListener('keydown', clear, { signal: done.signal });
  element.addEventListener('blur', clear, { signal: done.signal });
}

export function populateIcons() {
  for (const element of document.querySelectorAll('[data-icon]'))
    element.replaceChildren(icon(element.dataset.icon));
}

const escapeHtml = (text) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
// An autolink is a URL or an email address in angle brackets. Anything else in them is a tag.
const autolink =
  /^<(?:[a-zA-Z][a-zA-Z0-9+.-]{1,31}:\/\/[^\s<>]*|mailto:[^\s<>]+|[\w.!#$%&'*+/=?^`{|}~-]+@[\w-]+(?:\.[\w-]+)+)>/;
const tagLike = /^<\/?[A-Za-z][\w:.-]*(?:[ \t][^<>\n]*)?\/?>/;
const tagLine = /^ {0,3}(<\/?[A-Za-z][\w:.-]*(?:[ \t][^<>\n]*)?\/?>)[ \t]*(?:\n|$)/;
// Where a line holding only a tag starts inside a paragraph, so the paragraph ends before it.
const tagLineAfter = /\n {0,3}<\/?[A-Za-z][\w:.-]*(?:[ \t][^<>\n]*)?\/?>[ \t]*(?:\n|$)/;

/**
 * Markdown for text a model is given, such as a system prompt, shown as an author wrote it.
 * Prompts mark their parts with tags of their own, such as <instructions>, so tags stay text,
 * a tag on a line of its own stands apart from the paragraphs around it, Markdown between tags
 * still reads as Markdown, and a checkbox or an image keeps its marks. Lines wrapped by hand
 * join into their paragraph. Headings rank below the heading of the section they are shown in.
 */
const literalMarked = new Marked({
  extensions: [
    {
      name: 'tagLine',
      level: 'block',
      start(src) {
        const match = tagLineAfter.exec(src);
        return match ? match.index + 1 : undefined;
      },
      tokenizer(src) {
        const match = tagLine.exec(src);
        if (match && !autolink.test(match[1]))
          return { type: 'tagLine', raw: match[0], text: match[1] };
      },
      renderer: (token) => `<p class="prompt-tag">${escapeHtml(token.text)}</p>\n`,
    },
  ],
  tokenizer: {
    html: () => undefined,
    tag(src) {
      if (autolink.test(src)) return false;
      const match = tagLike.exec(src);
      return match && { type: 'text', raw: match[0], text: escapeHtml(match[0]), escaped: true };
    },
  },
  renderer: {
    checkbox: ({ checked }) => (checked ? '[x] ' : '[ ] '),
    image: ({ href, text }) => escapeHtml(`![${text}](${href})`),
  },
  walkTokens(token) {
    if (token.type === 'heading') token.depth = Math.min(token.depth + 2, 6);
  },
});

/** Text as sanitized Markdown. With `literal`, tags are shown as text, as in a prompt. */
export function markdown(text, { literal = false } = {}) {
  const element = node('div', 'markdown');
  const html = literal
    ? literalMarked.parse(text, { breaks: false, async: false })
    : marked.parse(text, { breaks: false, async: false });
  element.innerHTML = DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['img', 'input', 'form', 'button', 'video', 'audio', 'style'],
    FORBID_ATTR: ['style', 'id', 'name'],
  });
  for (const link of element.querySelectorAll('a')) {
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
  }
  for (const pre of element.querySelectorAll('pre')) {
    const block = node('div', 'code-block');
    pre.replaceWith(block);
    block.append(pre, copyButton(pre.textContent, 'Copy code', 'code-copy'));
  }
  return element;
}

export function copyButton(text, label, className = '') {
  const button = node('button', `icon-button ${className}`);
  button.type = 'button';
  button.title = label;
  button.setAttribute('aria-label', label);
  button.append(icon('copy'));
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(typeof text === 'function' ? text() : text);
      button.replaceChildren(icon('check'));
      button.setAttribute('aria-label', 'Copied');
      setTimeout(() => {
        button.replaceChildren(icon('copy'));
        button.setAttribute('aria-label', label);
      }, 1500);
    } catch {
      button.title = 'Copy unavailable. Select the text to copy it.';
    }
  });
  return button;
}

let confirmations = 0;

/**
 * A modal confirmation of a destructive action, opened with Cancel focused. Small screens show it
 * as a sheet. It can't be dismissed while the action is pending.
 */
export function renderConfirmation(container, { title, description, label, busy, onConfirm }) {
  const id = `confirm-${++confirmations}`;
  const dialog = node('dialog', 'confirm-dialog');
  dialog.setAttribute('aria-labelledby', `${id}-title`);
  dialog.setAttribute('aria-describedby', `${id}-description`);
  const form = node('form', 'dialog-content');
  const heading = node('div', 'dialog-heading');
  const name = node('h2', '', title);
  name.id = `${id}-title`;
  heading.append(name);
  const text = node('p', '', description);
  text.id = `${id}-description`;
  const error = node('p', 'error-text');
  error.setAttribute('role', 'alert');
  const buttons = node('div', 'title-actions');
  const cancel = node('button', 'text-button', 'Cancel');
  cancel.type = 'button';
  cancel.onclick = () => dialog.close();
  const confirm = node('button', 'primary-button');
  confirm.type = 'submit';
  buttons.append(cancel, confirm);
  form.append(heading, text, error, buttons);
  let pending = false;
  form.onsubmit = (event) => {
    event.preventDefault();
    if (!pending) onConfirm();
  };
  dialog.oncancel = (event) => {
    if (pending) event.preventDefault();
  };
  dialog.append(form);
  container.append(dialog);

  const update = ({ label, busy = false, message = '' }) => {
    pending = busy;
    cancel.disabled = confirm.disabled = busy;
    confirm.textContent = label;
    error.textContent = message;
    error.hidden = !message;
    form.setAttribute('aria-busy', String(busy));
    if (!busy && dialog.open && !dialog.contains(document.activeElement)) cancel.focus();
  };
  const describe = (description) => {
    if (text.textContent !== description) text.textContent = description;
  };
  update({ label, busy });
  dialog.showModal();
  cancel.focus();
  return { dialog, update, describe };
}

export function contentText(content = []) {
  return content
    .map((block) => (block.type === 'text' ? block.text : `[${block.type}]`))
    .join('\n\n');
}

export function contentImages(content = []) {
  return content
    .filter((block) => block.type === 'image')
    .flatMap((block) => {
      let url;
      try {
        url = blobUrl(block.blob_id);
      } catch {
        return [];
      }
      const link = node('a', 'message-image');
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      const image = node('img');
      image.src = url;
      image.alt = 'Attached image';
      image.loading = 'lazy';
      image.onerror = () => link.replaceChildren(node('span', '', 'Image unavailable'));
      link.append(image);
      return [link];
    });
}

function userMessage(text, content = []) {
  const element = node('article', 'message user');
  element.setAttribute('aria-label', 'Your message');
  element.append(node('div', 'message-body', text), ...contentImages(content));
  return element;
}

function assistantMessage(output, streaming = false) {
  const element = node('article', 'message assistant');
  element.setAttribute('aria-label', streaming ? 'Agent response in progress' : 'Agent response');
  let hasContent = false;
  for (const block of output) {
    if (block.type === 'text' && block.text) {
      element.append(markdown(block.text));
      hasContent = true;
    }
  }
  if (!hasContent) return null;
  if (!streaming) {
    element.copyText = output
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('\n\n');
    if (element.copyText) {
      const actions = node('div', 'message-actions');
      actions.append(copyButton(() => element.copyText, 'Copy response'));
      element.append(actions);
    }
  }
  return element;
}

const hasText = (output) => output.some((block) => block.type === 'text' && block.text?.trim());

function isImage(block) {
  try {
    return block.type === 'image' && !!blobUrl(block.blob_id);
  } catch {
    return false;
  }
}

/** Whether chat shows `event` as an agent message, which a completed turn may fold. */
function isUpdate(event) {
  const payload = event.payload;
  if (payload.type === 'model_response') return hasText(payload.output);
  return payload.type === 'tool_result' && payload.output.content.some(isImage);
}

const isText = (block) => block.type === 'text';

/**
 * A final response split before its reply: the last run of text in its output. What the model
 * wrote before that, between tools it ran itself, comes first as a part of its own. Null when
 * nothing shown comes before the reply.
 */
function splitReply(event) {
  const output = event.payload.output;
  let start = output.findLastIndex((block) => isText(block) && block.text?.trim());
  while (start > 0 && isText(output[start - 1])) start--;
  const earlier = output.slice(0, start);
  if (!hasText(earlier)) return null;
  const shown = earlier.filter((block) => isText(block) && block.text).length;
  return [
    { ...event, part: 'earlier', payload: { ...event.payload, output: earlier } },
    { ...event, after: shown, payload: { ...event.payload, output: output.slice(start) } },
  ];
}

function turnItems(turn) {
  const end = turn.at(-1);
  const final = turn.findLastIndex((event) => event.payload.type === 'model_response');
  if (end?.payload.reason !== 'completed' || final < 0 || !isUpdate(turn[final])) return turn;
  const [earlier, reply] = splitReply(turn[final]) ?? [null, turn[final]];
  const items = [];
  let run = [];
  const close = (key) => {
    if (run.some(isUpdate)) items.push({ fold: key, events: run });
    else items.push(...run);
    run = [];
  };
  turn.forEach((event, index) => {
    if (index > final) items.push(event);
    else if (index < final && !['input', 'compaction'].includes(event.payload.type))
      run.push(event);
    else if (index < final) {
      close(event.cursor);
      items.push(event);
    } else {
      if (earlier) run.push(earlier);
      close(event.cursor);
      items.push(reply);
    }
  });
  return items;
}

/**
 * What chat shows for `events`, in order: events, and folds of the agent's messages before
 * the final reply of a completed turn, including the text of the final response before its
 * reply. Messages from the user and compaction markers stay out of folds. A fold is keyed by
 * the cursor of the event after it. Events before `from`, the start of the history loaded in
 * pages, arrived alone and belong to no known turn.
 */
export function chatItems(events, from = '0') {
  const items = [];
  let turn = [];
  for (const event of events) {
    if (compare(event.cursor, from) < 0) {
      items.push(event);
      continue;
    }
    turn.push(event);
    if (event.payload.type !== 'turn_end') continue;
    items.push(...turnItems(turn));
    turn = [];
  }
  return [...items, ...turn];
}

function renderEvent(event) {
  const payload = event.payload;
  switch (payload.type) {
    case 'input':
      return userMessage(
        contentText(payload.content.filter((block) => block.type !== 'image')),
        payload.content,
      );
    case 'model_response':
      return assistantMessage(payload.output);
    case 'tool_result': {
      const images = contentImages(payload.output.content);
      if (!images.length) return null;
      const element = node('article', 'message assistant');
      element.append(node('div', 'message-label', 'Tool images'), ...images);
      return element;
    }
    case 'tool_call_detached':
      // The interim output is for the model. Trace shows it with its call.
      return null;
    case 'compaction':
      return node('div', 'turn-marker', 'Context compacted');
    case 'turn_end':
      return payload.reason === 'interrupted' ? node('div', 'turn-marker', 'Interrupted') : null;
    default:
      return null;
  }
}

function createFold(expanded) {
  const element = node('details', 'turn-fold');
  const summary = node('summary', 'turn-fold-summary');
  const chevron = node('span', 'turn-fold-chevron');
  chevron.append(icon('chevron'));
  element.label = node('span');
  summary.append(chevron, element.label);
  element.body = node('div', 'turn-fold-body');
  element.append(summary, element.body);
  element.addEventListener('toggle', () => {
    if (!element.isConnected || element.classList.contains('collapsing')) return;
    if (element.open) expanded.add(element.dataset.fold);
    else expanded.delete(element.dataset.fold);
  });
  return element;
}

/** Puts `elements` in `parent` in order and removes its other children. */
function arrange(parent, elements) {
  let position = parent.firstElementChild;
  for (const element of elements) {
    if (element !== position) parent.insertBefore(element, position);
    position = element.nextElementSibling;
  }
  for (const element of [...parent.children].slice(elements.length)) element.remove();
}

const keyOf = (event) => (event.part ? `${event.cursor}:${event.part}` : event.cursor);

/**
 * Where the text before a reply showed while the whole response did, in `element`: its top, and
 * where the reply began. Null when it does not show.
 */
function earlierBounds(element, earlier) {
  const box = element?.getBoundingClientRect();
  const shown = earlier.payload.output.filter((block) => isText(block) && block.text).length;
  const reply = element?.querySelectorAll(':scope > .markdown')[shown];
  return box?.height && reply ? { top: box.top, bottom: reply.getBoundingClientRect().top } : null;
}

/**
 * Takes the text before the reply out of `element`, which showed the whole response, so that
 * selections and focus in the reply stay. False when it does not show that response.
 */
function keepReply(element, reply) {
  const blocks = [...element.querySelectorAll(':scope > .markdown')];
  const texts = reply.payload.output.filter((block) => isText(block) && block.text);
  if (element.dataset.part || blocks.length !== reply.after + texts.length) return false;
  return () => {
    for (const block of blocks.slice(0, reply.after)) block.remove();
    element.copyText = reply.payload.output
      .filter(isText)
      .map((block) => block.text)
      .join('\n\n');
  };
}

/**
 * Draws chat's messages, folding those before a completed turn's final reply. `expanded` holds
 * the keys of open folds, and `from` is where the history loaded in pages starts. With `live`,
 * messages added at the end of a conversation already on screen rise into place. History,
 * earlier pages and messages that replace what was shown appear at once. A fold waits while
 * `reading` says the reader is on one of its messages, given their bounds in the viewport, and
 * its final response stays whole. `preview` holds the response in progress, which the newest
 * final response replaces.
 *
 * Returns the folds that formed around messages on screen, with the `top` they had in the
 * viewport and the `bottom` the fold keeps, so that what follows stays where it was.
 */
export function renderEvents(
  container,
  events,
  expanded,
  { from, live = false, reading, preview } = {},
) {
  if (container.dataset.view !== 'chat') {
    container.replaceChildren();
    container.dataset.view = 'chat';
  }
  const old = new Map();
  const oldFolds = new Map();
  for (const element of container.children) {
    if (!element.dataset.fold) old.set(element.dataset.key, element);
    else {
      oldFolds.set(element.dataset.fold, element);
      for (const message of element.body.children) old.set(message.dataset.key, message);
    }
  }
  const newest = events.findLast((event) => event.payload.type === 'model_response')?.cursor;
  // Changes to elements already on screen wait until everything has been measured.
  const changes = [];
  const shown = (event) => {
    const key = keyOf(event);
    const signature = JSON.stringify(event);
    const element = old.get(key);
    if (element?.signature === signature) return element;
    const change = event.after && element && keepReply(element, event);
    if (change) {
      changes.push(change);
      element.signature = signature;
      return element;
    }
    const created = renderEvent(event);
    if (!created || (event.part && !created.textContent.trim())) return null;
    created.signature = signature;
    created.dataset.key = key;
    created.dataset.cursor = event.cursor;
    if (event.part) created.dataset.part = event.part;
    created.known = !!element;
    return created;
  };
  const elements = [];
  const folds = [];
  const formed = [];
  const split = [];
  // Final responses that stay whole while the reader is on their messages.
  const whole = new Set();
  for (const item of chatItems(events, from)) {
    if (!item.fold) {
      const event = whole.has(item.cursor)
        ? events.find(({ cursor }) => cursor === item.cursor)
        : item;
      const element = shown(event);
      if (element) elements.push(element);
      continue;
    }
    const messages = item.events.map(shown).filter(Boolean);
    if (!messages.length) continue;
    let fold = oldFolds.get(item.fold);
    if (!fold) {
      const onScreen = messages.filter((message) => message.parentElement === container);
      // The final response's earlier text first showed with its reply, in progress or whole.
      const earlier = item.events.find((event) => event.part && !old.has(keyOf(event)));
      const shownWhole =
        earlier &&
        (old.get(earlier.cursor) ??
          (earlier.cursor === newest ? preview?.firstElementChild : undefined));
      const bounds = shownWhole && earlierBounds(shownWhole, earlier);
      const read = onScreen.map((message) => message.getBoundingClientRect());
      if ([...read, ...(bounds ? [bounds] : [])].some((box) => reading?.(box))) {
        const parts = item.events.filter((event) => event.part);
        for (const part of parts) whole.add(part.cursor);
        elements.push(...messages.filter((message) => !message.dataset.part));
        continue;
      }
      fold = createFold(expanded);
      fold.dataset.fold = item.fold;
      fold.open = expanded.has(item.fold);
      if (onScreen.length || bounds) {
        const entry = {
          element: fold,
          top: read[0]?.top ?? bounds.top,
          bottom: bounds?.bottom ?? read.at(-1).bottom,
        };
        formed.push(entry);
        if (bounds) split.push(entry);
      }
    }
    folds.push([fold, messages]);
    elements.push(fold);
  }
  for (const [fold, messages] of folds) {
    fold.dataset.cursor = messages[0].dataset.cursor;
    fold.dataset.last = messages.at(-1).dataset.cursor;
    const count = messages.length;
    fold.label.textContent = `${count} earlier ${count === 1 ? 'message' : 'messages'}`;
    arrange(fold.body, messages);
  }
  for (const change of changes) change();
  const known = (element) => old.has(element.dataset.key ?? element.dataset.cursor);
  const added = live && old.size ? elements.slice(elements.findLastIndex(known) + 1) : [];
  arrange(container, elements);
  for (const element of added) if (!element.known) enter(element);
  // A reply that showed after the earlier text keeps its place below the fold.
  for (const entry of split)
    entry.bottom -= parseFloat(getComputedStyle(entry.element).marginBottom) || 0;
  return formed;
}

export function renderPreview(container, preview) {
  const signature = JSON.stringify(preview);
  if (container.signature === signature) return;
  container.signature = signature;
  const output =
    preview?.status === 'streaming' && [...preview.output].sort((a, b) => a.index - b.index);
  const message = output && assistantMessage(output, true);
  container.replaceChildren(...(message ? [message] : []));
}

function tracePending(label, text) {
  const element = node('div', 'trace-line trace-pending');
  element.setAttribute('aria-label', `${label}: ${text}`);
  const symbol = node('span', 'trace-symbol');
  symbol.append(icon('clock'));
  symbol.title = label;
  element.append(
    symbol,
    node('span', 'trace-summary', text.replaceAll(/\s+/g, ' ').slice(0, 400)),
    node('span', 'trace-outcome', label),
  );
  return element;
}

/**
 * Steering messages read as sent; they join the turn at its next step. Keyed by ID so existing
 * messages, their images and any selection stay put as others come and go.
 */
export function renderPending(container, messages, trace, live = false) {
  // Remove consumed messages first, so the ones that remain are not moved.
  const ids = new Set(messages.map((message) => message.id));
  for (const element of [...container.children]) if (!ids.has(element.dataset.id)) element.remove();
  const old = new Map([...container.children].map((element) => [element.dataset.id, element]));
  const keep = new Set();
  const added = [];
  let position = container.firstElementChild;
  for (const message of messages) {
    const signature = `${trace}:${JSON.stringify(message.content)}`;
    let element = old.get(message.id);
    if (element?.signature !== signature) {
      if (live && !element) added.push(message.id);
      element = trace
        ? tracePending('Pending', contentText(message.content))
        : userMessage(
            contentText(message.content.filter((block) => block.type !== 'image')),
            message.content,
          );
      element.signature = signature;
      element.dataset.id = message.id;
    }
    keep.add(element);
    if (element !== position) container.insertBefore(element, position);
    position = element.nextElementSibling;
  }
  for (const element of [...container.children]) {
    if (!keep.has(element)) element.remove();
    else if (added.includes(element.dataset.id)) enter(element);
  }
}

function queuedSummary(content) {
  const text = content
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join(' ')
    .replaceAll(/\s+/g, ' ')
    .trim();
  const images = content.filter((block) => block.type === 'image').length;
  const other = content.filter((block) => !['text', 'image'].includes(block.type)).length;
  const extras = [
    images && (images === 1 ? '1 image' : `${images} images`),
    other && (other === 1 ? '1 attachment' : `${other} attachments`),
  ].filter(Boolean);
  return { text: text.slice(0, 400), extras: extras.join(', ') };
}

/** One line per queued message, keyed by ID so existing rows stay put. */
export function renderQueue(container, messages) {
  const old = new Map([...container.children].map((element) => [element.dataset.id, element]));
  const keep = new Set();
  let position = container.firstElementChild;
  for (const message of messages) {
    const signature = JSON.stringify(message.content);
    let row = old.get(message.id);
    if (row?.signature !== signature) {
      const { text, extras } = queuedSummary(message.content);
      row = node('li', 'queued-message');
      row.dataset.id = message.id;
      row.signature = signature;
      row.title = text || extras;
      row.append(icon('clock'), node('span', 'queued-text', text || extras));
      if (text && extras) row.append(node('span', 'queued-extras', extras));
    }
    keep.add(row);
    if (row !== position) container.insertBefore(row, position);
    position = row.nextElementSibling;
  }
  for (const element of [...container.children]) if (!keep.has(element)) element.remove();
  container.hidden = !keep.size;
}

export function relativeTime(time) {
  const minutes = Math.round((Date.now() - time) / 60_000);
  if (Math.abs(minutes) < 1) return 'now';
  if (minutes < 0) {
    const hours = Math.ceil(-minutes / 60);
    return -minutes < 60
      ? `in ${-minutes}m`
      : hours < 24
        ? `in ${hours}h`
        : `in ${Math.ceil(hours / 24)}d`;
  }
  return minutes < 60
    ? `${minutes}m`
    : minutes < 1440
      ? `${Math.floor(minutes / 60)}h`
      : `${Math.floor(minutes / 1440)}d`;
}

/**
 * Two lines per agent: its title and when it entered its state, then its state and role, or
 * what needs noticing. An agent in `stalled` reads as stalled; a stall that ends by itself only
 * takes the role's place. Rows are keyed by ID so focus and hover survive updates.
 */
export function renderAgentList(container, agents, activeId, title, roleTitle, stalled, emptyText) {
  const old = new Map(
    [...container.querySelectorAll('.agent-row')].map((element) => [element.dataset.id, element]),
  );
  container.querySelector('.list-empty')?.remove();
  const keep = new Set();
  let position = container.firstElementChild;
  // A stall's deadline gains or loses its day at midnight.
  const today = new Date().toDateString();
  for (const agent of agents) {
    let element = old.get(agent.id);
    const time = agent.inbox === 'snoozed' ? agent.until : agent.since;
    const name = title(agent);
    const role = roleTitle(agent.role);
    const stall = stalled.has(agent.id);
    const signature = `${JSON.stringify(agent)}:${name}:${role}:${relativeTime(time)}:${agent.id === activeId}:${stall}:${today}`;
    if (!element) {
      element = node('a', 'agent-row');
      element.dataset.id = agent.id;
      element.href = `#agent/${agent.id}`;
    }
    if (element.signature !== signature) {
      element.signature = signature;
      element.setAttribute('aria-current', String(agent.id === activeId));
      element.title = name;
      const meta = node('span', 'agent-meta');
      meta.append(
        node('span', `state-dot ${stall ? 'stalled' : agent.inbox}`),
        stall
          ? 'Stalled'
          : waitingStatus(agent) || (agent.interrupt_pending ? 'Interrupting…' : role),
      );
      const timestamp = node('time', 'agent-time', relativeTime(time));
      timestamp.dateTime = new Date(time).toISOString();
      timestamp.title = new Date(time).toLocaleString();
      element.replaceChildren(node('span', 'agent-title', name), timestamp, meta);
    }
    keep.add(element);
    if (element !== position) container.insertBefore(element, position);
    position = element.nextElementSibling;
  }
  for (const element of [...container.children]) if (!keep.has(element)) element.remove();
  if (!agents.length && emptyText) container.append(node('p', 'list-empty', emptyText));
}
