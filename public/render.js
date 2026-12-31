import { enter, toggleOpen } from './motion.js';
import { waitingStatus } from './stalled.js';
import { fromTask, visibleMessages } from './queue.js';
import { compare } from './state.js';
import { attachmentKind, blobReference, blobUrl, isAttachment } from './uploads.js';
import { Marked } from '/vendor/marked.js';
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
  audio: '<path d="M2 10v4m5-8v12m5-15v18m5-15v12m5-8v4"/>',
  video: '<rect x="2" y="5" width="20" height="14" rx="3"/><path d="m10 9 5 3-5 3z"/>',
  bookmark: '<path d="M6 4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17l-6-4-6 4z"/>',
  dot: '<circle cx="12" cy="12" r="5" fill="currentColor" stroke="none"/>',
  grip: '<g fill="currentColor" stroke="none"><circle cx="9" cy="6" r="1.5"/><circle cx="15" cy="6" r="1.5"/><circle cx="9" cy="12" r="1.5"/><circle cx="15" cy="12" r="1.5"/><circle cx="9" cy="18" r="1.5"/><circle cx="15" cy="18" r="1.5"/></g>',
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

// Distinguish Markdown images from raw HTML, even after sanitizing the two together.
const imageAttribute = `data-blob-${crypto.getRandomValues(new Uint32Array(4)).join('-')}`;
const chatMarked = new Marked({
  renderer: {
    image({ href, text }) {
      const id = blobReference(href);
      const alt = escapeHtml(text);
      return id ? `<span ${imageAttribute}="${id}">${alt}</span>` : alt;
    },
    link({ href, tokens, raw }) {
      const id = blobReference(href);
      if (!id) return false;
      const label = this.parser.parseInline(tokens);
      return raw.startsWith('[') ? `<a href="${blobUrl(id)}">${label}</a>` : label;
    },
  },
});

/** Text as sanitized Markdown. With `literal`, tags are shown as text, as in a prompt. */
export function markdown(text, { literal = false } = {}) {
  const element = node('div', 'markdown');
  const html = literal
    ? literalMarked.parse(text, { breaks: false, async: false })
    : chatMarked.parse(text, { breaks: false, async: false });
  element.innerHTML = DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['img', 'input', 'form', 'button', 'video', 'audio', 'style'],
    FORBID_ATTR: ['style', 'id', 'name', 'src', 'srcset', 'poster', 'background'],
  });
  for (const span of element.querySelectorAll(`span[${imageAttribute}]`)) {
    if (span.closest('a')) continue;
    span.replaceWith(messageImage(blobUrl(span.getAttribute(imageAttribute)), span.textContent));
  }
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

function messageImage(url, alt) {
  const button = node('button', 'message-image');
  button.type = 'button';
  const image = node('img');
  image.alt = alt.trim() || 'Attached image';
  image.loading = 'lazy';
  image.decoding = 'async';
  image.onerror = () => {
    const label = alt.trim() ? `${alt} (image unavailable)` : 'Image unavailable';
    button.replaceWith(node('span', 'missing-image', label));
  };
  image.src = url;
  button.append(image);
  button.onclick = () => showImage(image);
  return button;
}

export function showImage(image) {
  const dialog = node('dialog', 'image-viewer');
  dialog.setAttribute('aria-label', image.alt);
  const close = node('button', 'icon-button');
  close.setAttribute('aria-label', 'Close image');
  close.append(icon('close'));
  close.onclick = () => dialog.close();
  const viewport = node('div');
  const zoom = node('button');
  zoom.setAttribute('aria-label', 'Zoom image');
  zoom.setAttribute('aria-pressed', 'false');
  zoom.onclick = () => zoom.setAttribute('aria-pressed', String(zoom.classList.toggle('zoomed')));
  zoom.append(image.cloneNode());
  viewport.append(zoom);
  dialog.append(close, viewport);
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}

export function pauseMedia(container, except) {
  for (const player of container.querySelectorAll('audio, video')) {
    if (player !== except && !player.paused) player.pause();
  }
}

/** A local selection may supply a first frame. Server media only loads on play. */
export function mediaPlayer(kind, url, label) {
  const player = node(kind, 'media-player');
  player.controls = true;
  player.playsInline = true;
  player.preload = url.startsWith('blob:') ? 'metadata' : 'none';
  player.setAttribute('aria-label', label);
  player.onplay = () => pauseMedia(document, player);
  player.onerror = () => {
    const retry = node('button', 'media-retry', 'Playback unavailable · Retry');
    retry.type = 'button';
    retry.onclick = () => {
      retry.replaceWith(player);
      player.load();
      void player.play().catch(() => {});
    };
    player.replaceWith(retry);
  };
  player.src = url;
  return player;
}

export { isAttachment };

export function contentAttachments(content = []) {
  const files = new Map();
  for (const block of content) {
    if (!isAttachment(block) || files.has(block.blob_id)) continue;
    const kind = attachmentKind(block);
    const url = blobUrl(block.blob_id);
    const name = typeof block.name === 'string' ? block.name.trim() : '';
    if (kind === 'image') {
      files.set(block.blob_id, messageImage(url, name || 'Attached image'));
      continue;
    }
    const label = name || (kind === 'audio' ? 'Audio' : 'Video');
    const figure = node('figure', 'message-media');
    const link = node('a', 'media-download', label);
    link.href = url;
    link.download = name;
    link.setAttribute('aria-label', `Download ${label}`);
    link.append(icon('arrow-down'));
    figure.append(mediaPlayer(kind, url, label), link);
    files.set(block.blob_id, figure);
  }
  return [...files.values()];
}

function inputMessage(content = []) {
  const text = contentText(content.filter((block) => !isAttachment(block)));
  const element = node('article', 'message user');
  element.setAttribute('aria-label', 'Your message');
  if (text) element.append(node('div', 'message-body', text));
  element.append(...contentAttachments(content));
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
  // A response in progress keeps room for the actions it will have, so nothing moves.
  if (streaming) element.append(node('div', 'message-actions'));
  else {
    const text = output
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('\n\n');
    if (text) {
      const actions = node('div', 'message-actions');
      actions.append(copyButton(text, 'Copy response'));
      element.append(actions);
    }
  }
  return element;
}

const hasText = (output) => output.some((block) => block.type === 'text' && block.text?.trim());

/** Whether chat shows `event` as an agent message, which a turn may fold. */
function isUpdate(event) {
  const payload = event.payload;
  if (payload.type === 'model_response') return hasText(payload.output);
  return payload.type === 'tool_result' && payload.output.content.some(isAttachment);
}

/** The runs of text in `output`: text blocks that follow one another, apart from other blocks. */
export function textRuns(output) {
  const runs = [];
  let run = null;
  for (const block of output) {
    if (block.type !== 'text') run = null;
    else if (run) run.push(block);
    else runs.push((run = [block]));
  }
  return runs;
}

const runText = (run) => run.map((block) => block.text).join('\n\n');

/** Whether a run of text has any text, which tests use in place of rendering it. */
const hasRunText = (run) => !!runText(run).trim();

/**
 * The messages of `event`. A response shows each run of text between tools the model ran itself,
 * for which `shows` is true, as a message of its own. A run after the first is a `part` of the
 * response, keyed by its index.
 */
function messages(event, shows) {
  if (event.payload.type === 'input' && fromTask(event.payload.origin)) return [];
  if (event.payload.type !== 'model_response') return [event];
  const runs = textRuns(event.payload.output);
  const shown = runs.flatMap((run, index) => (shows(run) ? [index] : []));
  if (runs.length === 1 && shown.length === 1) return [event];
  return shown.map((index) => ({
    ...event,
    ...(index && { part: index }),
    payload: { ...event.payload, output: runs[index] },
  }));
}

/** Events that begin a turn, unlike the result of a call that outlived the turn before. */
const begins = (event) => ['input', 'model_response', 'compaction'].includes(event.payload.type);

function turnItems(items, response, superseded) {
  const end = items.at(-1);
  let final = items.findLastIndex((item) => item.cursor === response);
  // A turn that ended early has no final reply. Once another turn begins, fold up to its marker.
  if (superseded && ['interrupted', 'refused'].includes(end?.payload.reason)) final = items.length - 1;
  else if (end?.payload.reason !== 'completed' || final < 0 || !isUpdate(items[final])) return items;
  const folded = [];
  let run = [];
  const close = (key) => {
    if (run.some(isUpdate)) folded.push({ fold: key, events: run });
    else folded.push(...run);
    run = [];
  };
  items.forEach((item, index) => {
    if (index > final) folded.push(item);
    else if (index < final && !['input', 'compaction'].includes(item.payload.type)) run.push(item);
    else {
      close(item.cursor);
      folded.push(item);
    }
  });
  return folded;
}

/**
 * What chat shows for `events`, in order: messages, and folds of the agent's messages before
 * the final reply of a completed turn, its last run of text, or before the marker of an
 * interrupted or refused turn once another turn begins. A tool-requested end carries messages
 * forward but not a candidate final reply. User messages and compaction markers stay out of folds.
 * A fold is keyed by the cursor of the event after it. Events before `from`, the start of the
 * history loaded in pages, arrived alone and belong to no known turn. `shows` says whether a
 * run of text shows anything.
 */
export function chatItems(events, from = '0', shows = hasRunText) {
  const items = [];
  let turn = [];
  let response = null;
  const last = events.findLastIndex(begins);
  events.forEach((event, index) => {
    const { type, reason } = event.payload;
    if (type === 'turn_end' && reason === 'tool_requested') {
      response = null;
      return;
    }
    if (compare(event.cursor, from) < 0) {
      items.push(...messages(event, shows));
      return;
    }
    turn.push(...messages(event, shows));
    if (type === 'model_response') response = event.cursor;
    if (type !== 'turn_end') return;
    items.push(...turnItems(turn, response, last > index));
    response = null;
    turn = [];
  });
  return [...items, ...turn];
}

function renderEvent(event) {
  const payload = event.payload;
  switch (payload.type) {
    case 'input':
      return inputMessage(payload.content);
    case 'model_response':
      return assistantMessage(payload.output);
    case 'tool_result': {
      const images = contentAttachments(payload.output.content);
      if (!images.length) return null;
      const element = node('article', 'message assistant');
      const label = payload.output.content.some((block) => block.type === 'attachment')
        ? 'Tool attachments' : 'Tool images';
      element.append(node('div', 'message-label', label), ...images);
      return element;
    }
    case 'tool_call_detached':
      // The interim output is for the model. Trace shows it with its call.
      return null;
    case 'compaction':
      return node('div', 'turn-marker', 'Context compacted');
    case 'turn_end': {
      if (payload.reason === 'interrupted') return node('div', 'turn-marker', 'Interrupted');
      if (payload.reason !== 'refused') return null;
      const element = node('div', 'message refusal');
      element.append(node('div', 'message-label', 'Request refused'));
      if (payload.message) element.append(node('div', 'message-body', payload.message));
      return element;
    }
    default:
      return null;
  }
}

/** Whether a fold is open, or opening, rather than closed or closing. */
export const isOpen = (fold) => fold.open && !fold.classList.contains('closing');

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
    if (!element.open) pauseMedia(element);
    if (element.open) expanded.add(element.dataset.fold);
    else expanded.delete(element.dataset.fold);
  });
  // A fold opens and closes with motion, and keeps the reader's choice from the start.
  summary.addEventListener('click', (event) => {
    event.preventDefault();
    if (element.classList.contains('collapsing')) return;
    const open = !isOpen(element);
    if (open) expanded.add(element.dataset.fold);
    else expanded.delete(element.dataset.fold);
    toggleOpen(element, open);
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

// Whether runs of text show anything once rendered and sanitized, by their text.
const showing = new Map();

function shows(run) {
  const text = runText(run);
  if (!text.trim()) return false;
  // Images, HTML and link definitions can leave no visible content.
  if (!/[!<]|\]:/.test(text)) return true;
  if (!showing.has(text)) {
    if (showing.size >= 500) showing.delete(showing.keys().next().value);
    const rendered = markdown(text);
    showing.set(text, !!(rendered.textContent.trim() || rendered.querySelector('.message-image')));
  }
  return showing.get(text);
}

/**
 * Draws chat's messages, folding those before a completed turn's final reply. `expanded` holds
 * the keys of open folds, and `from` is where the history loaded in pages starts. With `live`,
 * messages added at the end of a conversation already on screen rise into place. History,
 * earlier pages and messages that replace what was shown appear at once. A fold waits while
 * `reading` says the reader is on one of its messages, given their bounds in the viewport.
 * `preview` holds the messages of the response in progress, which the newest response replaces.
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
  // The response that answers the one in progress showed its messages in progress, run by run.
  const streamed = new Map();
  const newest = events.findLast((event) => event.payload.type === 'model_response');
  if (newest && preview?.dataset.after && compare(newest.cursor, preview.dataset.after) > 0) {
    const keys = new Set(messages(newest, shows).map(keyOf));
    for (const message of preview.children) {
      const run = Number(message.dataset.run);
      const key = run ? `${newest.cursor}:${run}` : newest.cursor;
      if (keys.has(key)) streamed.set(key, message);
    }
  }
  // Focus in a message in progress moves to the same control in the message that answers it.
  const [focusKey, focusMessage] =
    [...streamed].find(([, message]) => message.contains(document.activeElement)) ?? [];
  const focusIndex =
    focusMessage && [...focusMessage.querySelectorAll('a, button')].indexOf(document.activeElement);
  const shown = (event) => {
    const key = keyOf(event);
    const signature = JSON.stringify(event);
    const element = old.get(key);
    if (element?.signature === signature) return element;
    const created = renderEvent(event);
    if (!created) return null;
    created.signature = signature;
    created.dataset.key = key;
    created.dataset.cursor = event.cursor;
    created.known = !!element;
    return created;
  };
  // Everything is measured before anything moves.
  const elements = [];
  const folds = [];
  const formed = [];
  let focusSummary;
  for (const item of chatItems(events, from, shows)) {
    if (!item.fold) {
      const element = shown(item);
      if (element) elements.push(element);
      continue;
    }
    const messages = item.events.map(shown).filter(Boolean);
    if (!messages.length) continue;
    let fold = oldFolds.get(item.fold);
    if (!fold) {
      const onScreen = messages
        .map((message) =>
          message.parentElement === container ? message : streamed.get(message.dataset.key),
        )
        .filter(Boolean);
      const bounds = onScreen.map((message) => message.getBoundingClientRect());
      if (bounds.some((box) => reading?.(box))) {
        elements.push(...messages);
        continue;
      }
      fold = createFold(expanded);
      fold.dataset.fold = item.fold;
      fold.open = expanded.has(item.fold);
      if (onScreen.length) {
        if (!fold.open && onScreen.some((message) => message.contains(document.activeElement)))
          focusSummary = fold.firstElementChild;
        // What showed after the last message in progress keeps its place below the fold.
        const next = !onScreen.at(-1).dataset.key && onScreen.at(-1).nextElementSibling;
        formed.push({
          element: fold,
          top: bounds[0].top,
          bottom: next ? next.getBoundingClientRect().top : bounds.at(-1).bottom,
          margin: !!next,
        });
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
  const known = (element) =>
    element.dataset.fold
      ? oldFolds.has(element.dataset.fold) ||
        [...element.body.children].some((message) => old.has(message.dataset.key))
      : old.has(element.dataset.key);
  const added = live && old.size ? elements.slice(elements.findLastIndex(known) + 1) : [];
  arrange(container, elements);
  for (const element of added) if (!element.known) enter(element);
  if (focusSummary) focusSummary.focus({ preventScroll: true });
  else if (focusKey) {
    const message = container.querySelector(`[data-key="${CSS.escape(focusKey)}"]`);
    const fold = message?.closest('.turn-fold:not([open])');
    const control = fold
      ? fold.firstElementChild
      : message?.querySelectorAll('a, button')[Math.max(focusIndex, 0)];
    control?.focus({ preventScroll: true });
  }
  for (const entry of formed) {
    if (entry.margin) entry.bottom -= parseFloat(getComputedStyle(entry.element).marginBottom) || 0;
    delete entry.margin;
  }
  return formed;
}

/** Gives a message in progress the actions of a finished one, once its `run` has ended. */
function finish(message, run) {
  message.setAttribute('aria-label', 'Agent response');
  const text = run.map((block) => block.text).join('\n\n');
  const actions = message.querySelector(':scope > .message-actions');
  if (text) actions.append(copyButton(text, 'Copy response'));
  message.done = true;
}

/**
 * Draws the response in progress, a message for each run of its text that shows something. A run
 * that another block follows has ended, and can be copied while the rest streams. Runs that did
 * not change keep their elements, and with them focus and selection.
 */
export function renderPreview(container, preview) {
  const signature = JSON.stringify(preview);
  if (container.signature === signature) return;
  container.signature = signature;
  container.dataset.after = preview?.input_cursor ?? '';
  const output =
    preview?.status === 'streaming' && [...preview.output].sort((a, b) => a.index - b.index);
  const runs = output ? textRuns(output) : [];
  const ended = output && output.at(-1)?.type !== 'text';
  const old = new Map([...container.children].map((message) => [message.dataset.run, message]));
  arrange(
    container,
    runs.flatMap((run, index) => {
      if (!shows(run)) return [];
      const done = index < runs.length - 1 || ended;
      const signature = JSON.stringify(run);
      const message = old.get(String(index));
      if (message?.signature === signature) {
        if (done && !message.done) finish(message, run);
        return [message];
      }
      const created = assistantMessage(run, !done);
      created.signature = signature;
      created.dataset.run = index;
      created.done = done;
      return [created];
    }),
  );
}

function tracePending(text, task) {
  const label = task ? 'Pending from a background task' : 'Pending';
  const element = node('div', 'trace-line trace-pending');
  element.setAttribute('aria-label', `${label}: ${text}`);
  const symbol = node('span', 'trace-symbol');
  symbol.append(icon(task ? 'dot' : 'clock'));
  symbol.title = label;
  element.append(
    symbol,
    node('span', 'trace-summary', text.replaceAll(/\s+/g, ' ').slice(0, 400)),
    node('span', 'trace-outcome', 'Pending'),
  );
  return element;
}

/**
 * Steering messages read as sent; they join the turn at its next step. Keyed by ID so existing
 * messages, their images and any selection stay put as others come and go.
 */
export function renderPending(container, pending, trace, live = false) {
  const messages = visibleMessages(pending, trace);
  // Remove consumed messages first, so the ones that remain are not moved.
  const ids = new Set(messages.map((message) => message.id));
  for (const element of [...container.children]) if (!ids.has(element.dataset.id)) element.remove();
  const old = new Map([...container.children].map((element) => [element.dataset.id, element]));
  const keep = new Set();
  const added = [];
  let position = container.firstElementChild;
  for (const message of messages) {
    const task = fromTask(message.origin);
    const signature = `${trace}:${task}:${JSON.stringify(message.content)}`;
    let element = old.get(message.id);
    if (element?.signature !== signature) {
      if (live && !element) added.push(message.id);
      element = trace
        ? tracePending(contentText(message.content), task)
        : inputMessage(message.content);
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
