import { attachmentKind, blobUrl } from './uploads.js';
import { canStashMessage, fromTask, messageText, moveBefore, visibleMessages } from './queue.js';
import { contentAttachments, focusQuietly, icon, isAttachment, node } from './render.js';

function summary(content) {
  const text = content
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join(' ')
    .replaceAll(/\s+/g, ' ')
    .trim();
  const images = content.filter((block) => attachmentKind(block) === 'image').length;
  const other = content.filter((block) => block.type !== 'text' && attachmentKind(block) !== 'image').length;
  const extras = [
    images && (images === 1 ? '1 image' : `${images} images`),
    other && (other === 1 ? '1 attachment' : `${other} attachments`),
  ].filter(Boolean);
  return { text: text.slice(0, 400), extras: extras.join(', ') };
}

function button(className, label, iconName) {
  const element = node('button', className);
  element.type = 'button';
  if (iconName) {
    element.append(icon(iconName));
    element.setAttribute('aria-label', label);
    element.title = label;
  } else element.textContent = label;
  return element;
}

function thumbnails(content) {
  const files = content.filter(isAttachment);
  const previews = files.slice(0, 3).map((file) => {
    const kind = attachmentKind(file);
    if (kind !== 'image') return icon(kind);
    const image = node('img');
    image.alt = '';
    image.loading = 'lazy';
    image.src = blobUrl(file.blob_id);
    return image;
  });
  if (files.length > previews.length) previews.push(`+${files.length - previews.length}`);
  return previews;
}

/** The queue above the composer and the stash sheet share rows. Only the queue has moves. */
export class QueueView {
  queued = [];
  messages = [];
  editable = false;
  open = null;
  drag = null;
  // A message moved from the keyboard, which stays in view.
  moved = null;

  constructor(list, actions) {
    this.list = list;
    this.actions = actions;
    this.stash = !actions.move;
  }

  /** Closes what was open, for another conversation. */
  reset() {
    this.cancelDrag();
    this.open = null;
    this.list.replaceChildren();
    this.render([], false);
  }

  /** Keep the full queue for moves and edits, even while chat hides some of it. */
  render(queued, editable, { trace, working, canStash, editing } = {}) {
    this.working = working;
    this.canStash = canStash;
    this.editing = editing;
    this.queued = queued;
    this.messages = visibleMessages(queued, trace);
    this.editable = editable;
    this.draw();
  }

  /** Draws the visible messages, keyed by ID so rows, focus and players stay put. */
  draw() {
    const { messages } = this;
    // A drag in progress keeps its rows. They take the latest messages when it ends.
    if (this.drag) return;
    const ids = new Set(this.queued.map((message) => message.id));
    if (!ids.has(this.open)) this.open = null;
    const active = this.list.contains(document.activeElement) ? document.activeElement : null;
    const ring = active?.matches(':focus-visible');
    const rows = [...this.list.children];
    const old = new Map(rows.map((row) => [row.dataset.id, row]));
    let position = this.list.firstElementChild;
    for (const message of messages) {
      const row = old.get(message.id) || this.createRow(message.id);
      this.updateRow(row, message);
      old.delete(message.id);
      if (row !== position) this.list.insertBefore(row, position);
      position = row.nextElementSibling;
    }
    for (const row of old.values()) row.remove();
    this.list.hidden = !messages.length;
    if (active && document.activeElement !== active) this.refocus(active, rows, ring);
    const moved = [...this.list.children].find((row) => row.dataset.id === this.moved);
    if (moved) this.reveal(moved);
    this.moved = null;
  }

  /**
   * Gives focus back after drawing took it from `active`: to the same control in a row that
   * moved, to the other move button when one was disabled, to the line of a control that
   * closed, or to a neighbouring line when the message left.
   */
  refocus(active, rows, ring) {
    const row = rows.find((item) => item.contains(active));
    const other = row?.details?.moves?.find((move) => move !== active && !move.disabled);
    const index = rows.indexOf(row);
    const next =
      active.isConnected && !active.disabled && active.checkVisibility()
        ? active
        : other?.isConnected
          ? other
          : row?.isConnected
            ? row.summary
            : (
                rows.slice(index + 1).find((item) => item.isConnected) ||
                rows.slice(0, index).findLast((item) => item.isConnected)
              )?.summary;
    if (!next) {
      if (ring) this.actions.leave();
      return;
    }
    if (ring) next.focus({ preventScroll: true });
    else focusQuietly(next);
    this.reveal(next.closest('.queued-message'));
  }

  /** Scrolls the queue just enough to show `row`, or its start when it is taller. */
  reveal(row) {
    const { list } = this;
    const top = row.offsetTop;
    const bottom = top + row.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight)
      list.scrollTop = Math.min(top, bottom - list.clientHeight);
  }

  createRow(id) {
    const row = node('li', 'queued-message');
    row.dataset.id = id;
    row.line = node('div', 'queued-line');
    row.summary = node('button', 'queued-summary');
    row.summary.type = 'button';
    row.mark = node('span', 'queued-mark');
    row.origin = node('span', 'sr-only', 'From a background task: ');
    row.text = node('span', 'queued-text');
    row.extras = node('span', 'queued-extras');
    row.summary.append(row.mark, row.origin, row.text, row.extras);
    row.media = node('div', 'queued-media');
    row.handle = node('span', 'queued-handle');
    row.handle.setAttribute('aria-hidden', 'true');
    row.handle.append(icon('grip'));
    row.line.append(row.summary, row.handle);
    row.append(row.line, row.media);
    row.summary.onclick = () => {
      if (this.message(id)?.removing) return;
      this.open = this.open === id ? null : id;
      this.draw();
    };
    row.summary.addEventListener('keydown', (event) => {
      const step = { ArrowUp: -1, ArrowDown: 1 }[event.key];
      if (!step || !event.altKey || !this.editable || this.stash) return;
      event.preventDefault();
      this.step(id, step);
    });
    row.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || this.open !== id) return;
      event.preventDefault();
      this.open = null;
      this.draw();
      row.summary.focus({ preventScroll: true });
    });
    row.handle.addEventListener('pointerdown', (event) => this.startDrag(event, row));
    return row;
  }

  updateRow(row, message) {
    const task = fromTask(message.origin);
    const open = this.open === message.id;
    row.classList.toggle('from-task', task);
    row.classList.toggle('open', open);
    row.classList.toggle('removing', !!message.removing);
    row.summary.setAttribute('aria-expanded', String(open));
    row.handle.hidden = this.stash || !this.editable || !!message.removing;
    const mark = this.stash ? 'bookmark' : task ? 'dot' : 'clock';
    if (row.mark.dataset.icon !== mark) {
      row.mark.dataset.icon = mark;
      row.mark.replaceChildren(icon(row.mark.dataset.icon));
    }
    row.origin.hidden = !task;
    if (
      row.expanded !== open ||
      (row.content !== message.content && JSON.stringify(row.content) !== JSON.stringify(message.content))
    ) {
      const { text, extras } = summary(message.content);
      row.text.textContent = (open ? messageText(message.content).trim() : text) || extras;
      row.summary.title = open ? '' : text || extras;
      row.extras.replaceChildren(...(open ? [] : thumbnails(message.content)));
      if (text && extras) row.extras.append(node('span', 'sr-only', extras));
      row.extras.hidden = !extras;
      row.media.replaceChildren(...(open ? contentAttachments(message.content) : []));
      row.media.hidden = !row.media.childElementCount;
      row.expanded = open;
    }
    row.content = message.content;
    if (this.editable && !this.stash)
      row.summary.setAttribute('aria-keyshortcuts', 'Alt+ArrowUp Alt+ArrowDown');
    else row.summary.removeAttribute('aria-keyshortcuts');
    if (!open || !this.editable) {
      row.details?.remove();
      row.details = null;
      return;
    }
    const details = (row.details ??= this.actionsFor(row));
    const resource = this.stash ? 'stash' : 'messages';
    const editing = this.editing?.resource === resource && this.editing.id === message.id;
    const busy = !!message.removing || editing;
    const retry = message.retryTransfer;
    details.edit.disabled = busy || !!this.editing || !!retry;
    details.withdraw.disabled = busy || !!retry;
    details.transfer.disabled = busy;
    const action = this.stash ? (this.working ? 'Steer' : 'Send now') : 'Stash';
    const label = retry ? `Retry ${retry}` : action;
    if (details.transfer.textContent !== label) details.transfer.textContent = label;
    if (this.stash) {
      details.queue.hidden = !this.working || !!retry;
      details.queue.disabled = busy;
    } else {
      details.transfer.hidden = !this.canStash || !canStashMessage(message);
      const index = this.messages.indexOf(message);
      const [up, down] = details.moves;
      up.disabled = !!message.removing || index === 0;
      down.disabled = !!message.removing || index === this.messages.length - 1;
    }
  }

  actionsFor(row) {
    const id = row.dataset.id;
    const details = node('div', 'queued-actions');
    details.edit = button('text-button', 'Edit');
    details.withdraw = button('text-button', 'Remove');
    details.edit.onclick = () => this.actions.edit(this.message(id));
    details.withdraw.onclick = () => this.actions.remove(id);
    details.transfer = button('text-button', 'Stash');
    details.transfer.onclick = () => this.actions.transfer(id, this.stash ? 'steer' : undefined);
    if (this.stash) {
      details.queue = button('text-button', 'Queue');
      details.queue.onclick = () => this.actions.transfer(id, 'queue');
      details.append(details.queue, details.transfer, details.edit, details.withdraw);
    } else {
      const up = button('icon-button', 'Move up', 'arrow-up');
      const down = button('icon-button', 'Move down', 'arrow-down');
      up.onclick = () => this.step(id, -1);
      down.onclick = () => this.step(id, 1);
      const moves = node('span', 'queued-moves');
      moves.append(up, down);
      details.append(details.transfer, details.edit, details.withdraw, moves);
      details.moves = [up, down];
    }
    row.media.before(details);
    return details;
  }

  message(id) {
    return this.messages.find((message) => message.id === id);
  }

  /** Moves message `id` one place up or down. */
  step(id, by) {
    const index = this.messages.findIndex((message) => message.id === id);
    const to = index + by;
    if (index < 0 || to < 0 || to >= this.messages.length) return;
    this.moved = id;
    this.actions.move(id, moveBefore(this.queued, id, to, this.messages));
  }

  startDrag(event, row) {
    if (!event.isPrimary || event.button !== 0 || this.drag || !this.editable) return;
    event.preventDefault();
    const rows = [...this.list.children];
    const handle = row.handle;
    handle.setPointerCapture(event.pointerId);
    const done = new AbortController();
    this.drag = {
      messages: this.messages,
      row,
      rows,
      index: rows.indexOf(row),
      target: rows.indexOf(row),
      y: event.clientY,
      pointer: event.clientY,
      scroll: this.list.scrollTop,
      done,
    };
    this.list.classList.add('reordering');
    row.classList.add('dragging');
    if (event.pointerType === 'touch') navigator.vibrate?.(10);
    const options = { signal: done.signal };
    handle.addEventListener('pointermove', (move) => this.dragTo(move.clientY), options);
    handle.addEventListener('pointerup', () => this.endDrag(true), options);
    handle.addEventListener('pointercancel', () => this.endDrag(false), options);
    handle.addEventListener('lostpointercapture', () => this.endDrag(false), options);
    // The list scrolls while the row is held near its top or bottom edge.
    const scroll = () => {
      const drag = this.drag;
      if (drag?.done !== done) return;
      const bounds = this.list.getBoundingClientRect();
      const edge = Math.min(32, bounds.height / 4);
      const speed =
        drag.pointer < bounds.top + edge ? -1 : drag.pointer > bounds.bottom - edge ? 1 : 0;
      if (speed) {
        this.list.scrollTop += speed * 6;
        this.dragTo(drag.pointer);
      }
      requestAnimationFrame(scroll);
    };
    requestAnimationFrame(scroll);
  }

  /** Follows the pointer at `y`, making room for the row where it would go. */
  dragTo(y) {
    const drag = this.drag;
    if (!drag) return;
    drag.pointer = y;
    const { row, rows, index } = drag;
    const offset = y - drag.y + this.list.scrollTop - drag.scroll;
    // The row stays within the list, wherever the pointer goes.
    const first = rows[0].offsetTop - row.offsetTop;
    const last = rows.at(-1).offsetTop + rows.at(-1).offsetHeight - row.offsetHeight;
    row.style.transform = `translateY(${Math.min(Math.max(offset, first), last - row.offsetTop)}px)`;
    // A row is passed once the leading edge of the dragged row reaches its middle, whatever
    // their heights.
    const edge = row.offsetTop + offset + (offset > 0 ? row.offsetHeight : 0);
    const others = rows.filter((other) => other !== row);
    drag.target = others.filter(
      (other) => other.offsetTop + other.offsetHeight / 2 < edge,
    ).length;
    others.forEach((other, position) => {
      const shift =
        position >= drag.target && position < index
          ? row.offsetHeight
          : position < drag.target && position >= index
            ? -row.offsetHeight
            : 0;
      other.style.transform = shift ? `translateY(${shift}px)` : '';
    });
  }

  endDrag(drop) {
    const drag = this.drag;
    if (!drag) return;
    this.cancelDrag();
    const { row, rows, index, target } = drag;
    if (!drop || target === index || !row.isConnected) {
      this.draw();
      return;
    }
    // The row stays where it was dropped while Fleet moves it.
    const id = row.dataset.id;
    const before = moveBefore(this.queued, id, target, drag.messages);
    if (before === undefined || before === id) return this.draw();
    const next = rows.filter((other) => other !== row)[target];
    this.list.insertBefore(row, next ?? null);
    this.actions.move(id, before);
  }

  cancelDrag() {
    const drag = this.drag;
    if (!drag) return;
    this.drag = null;
    drag.done.abort();
    this.list.classList.remove('reordering');
    drag.row.classList.remove('dragging');
    for (const row of drag.rows) row.style.transform = '';
  }
}
