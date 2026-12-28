import { attachmentKind } from './uploads.js';
import { editedContent, fromTask, messageText, moveBefore, visibleMessages } from './queue.js';
import { focusQuietly, icon, node } from './render.js';

const coarse = matchMedia('(pointer: coarse)');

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

/** Whether focus is the queue's to move: in it, or nowhere. */
const focusHere = (list) =>
  list.contains(document.activeElement) || document.activeElement === document.body;

/**
 * The queued messages above the composer, one line each, in the order they will be sent. A line
 * opens to its whole text, with Edit, Remove, Move up and Move down where the messages can be
 * changed. Its handle drags it to another place, and Alt with an arrow key moves it from the
 * keyboard. Messages from background tasks are marked with a dot in place of the clock.
 * `actions` makes the changes. An edit's promise says whether Fleet made it, or false when the
 * message is no longer pending.
 */
export class QueueView {
  queued = [];
  messages = [];
  editable = false;
  // The message whose line is open, and the message being edited with its field and state.
  open = null;
  editing = null;
  drag = null;
  // A message moved from the keyboard, which stays in view.
  moved = null;

  constructor(list, actions) {
    this.list = list;
    this.actions = actions;
  }

  /** Closes what was open, for another conversation. */
  reset() {
    this.cancelDrag();
    this.open = null;
    this.editing = null;
    this.list.replaceChildren();
    this.render([], false);
  }

  /** Keep the full queue for moves and edits, even while chat hides some of it. */
  render(queued, editable, trace) {
    this.queued = queued;
    this.messages = visibleMessages(queued, trace);
    this.editable = editable;
    this.draw();
  }

  /** Draws the visible messages, keyed by ID so rows, focus and an edit in progress stay put. */
  draw() {
    const { messages } = this;
    // A drag in progress keeps its rows. They take the latest messages when it ends.
    if (this.drag) return;
    const ids = new Set(this.queued.map((message) => message.id));
    if (!ids.has(this.open)) this.open = null;
    // A message that started its turn or was withdrawn takes its edit with it.
    if (!ids.has(this.editing?.id) || !this.editable) this.editing = null;
    const active = this.list.contains(document.activeElement) ? document.activeElement : null;
    const ring = active?.matches(':focus-visible');
    const rows = [...this.list.children];
    const old = new Map(rows.map((row) => [row.dataset.id, row]));
    let position = this.list.firstElementChild;
    for (const message of messages) {
      let row = old.get(message.id);
      if (!row) row = this.editing?.id === message.id ? this.editing.row : this.createRow(message.id);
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
    row.handle = node('span', 'queued-handle');
    row.handle.setAttribute('aria-hidden', 'true');
    row.handle.append(icon('grip'));
    row.line.append(row.summary, row.handle);
    row.append(row.line);
    row.summary.onclick = () => {
      if (this.message(id)?.removing) return;
      this.open = this.open === id ? null : id;
      this.draw();
    };
    row.summary.addEventListener('keydown', (event) => {
      const step = { ArrowUp: -1, ArrowDown: 1 }[event.key];
      if (!step || !event.altKey || !this.editable) return;
      event.preventDefault();
      this.step(id, step);
    });
    row.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || this.open !== id || this.editing?.id === id) return;
      event.preventDefault();
      this.open = null;
      this.draw();
      row.summary.focus({ preventScroll: true });
    });
    row.handle.addEventListener('pointerdown', (event) => this.startDrag(event, row));
    return row;
  }

  updateRow(row, message) {
    const { text, extras } = summary(message.content);
    const task = fromTask(message.origin);
    const open = this.open === message.id;
    const editing = this.editing?.id === message.id;
    row.classList.toggle('from-task', task);
    row.classList.toggle('open', open && !editing);
    row.classList.toggle('editing', editing);
    row.classList.toggle('removing', !!message.removing);
    row.summary.setAttribute('aria-expanded', String(open && !editing));
    row.summary.hidden = editing;
    row.handle.hidden = !this.editable || editing || !!message.removing;
    if (row.mark.dataset.icon !== (task ? 'dot' : 'clock')) {
      row.mark.dataset.icon = task ? 'dot' : 'clock';
      row.mark.replaceChildren(icon(row.mark.dataset.icon));
    }
    row.origin.hidden = !task;
    // Open, the line shows the whole text, as it will be sent.
    const shown = (open ? messageText(message.content).trim() : text) || extras;
    if (row.text.textContent !== shown) row.text.textContent = shown;
    row.extras.textContent = text && extras ? extras : '';
    row.extras.hidden = !(text && extras);
    row.summary.title = open ? '' : text || extras;
    if (this.editable) row.summary.setAttribute('aria-keyshortcuts', 'Alt+ArrowUp Alt+ArrowDown');
    else row.summary.removeAttribute('aria-keyshortcuts');
    this.updateDetails(row, message, open && this.editable && !editing, editing);
  }

  updateDetails(row, message, open, editing) {
    const kind = editing ? 'edit' : open ? 'actions' : null;
    if (row.details?.kind !== kind) {
      row.details?.remove();
      row.details = kind && (editing ? this.editor(row) : this.actionsFor(row));
      if (row.details) {
        row.details.kind = kind;
        row.append(row.details);
      }
    }
    if (editing) {
      const edit = this.editing;
      const empty = !editedContent(message.content, edit.input.value).length;
      edit.save.disabled = edit.saving || empty;
      edit.save.textContent = edit.saving ? 'Saving…' : edit.uncertain ? 'Retry' : 'Save';
      edit.cancel.disabled = edit.saving;
      edit.input.readOnly = edit.saving;
      edit.error.textContent = edit.message || '';
      edit.error.hidden = !edit.message;
    } else if (open) {
      const index = this.messages.indexOf(message);
      const [up, down] = row.details.moves;
      up.disabled = index === 0;
      down.disabled = index === this.messages.length - 1;
    }
  }

  actionsFor(row) {
    const id = row.dataset.id;
    const details = node('div', 'queued-actions');
    const edit = button('text-button', 'Edit');
    const remove = button('text-button', 'Remove');
    const up = button('icon-button', 'Move up', 'arrow-up');
    const down = button('icon-button', 'Move down', 'arrow-down');
    edit.onclick = (event) => this.startEdit(id, event.detail > 0);
    remove.onclick = () => {
      if (this.message(id)?.removing) return;
      this.open = null;
      this.actions.remove(id);
    };
    up.onclick = () => this.step(id, -1);
    down.onclick = () => this.step(id, 1);
    const moves = node('span', 'queued-moves');
    moves.append(up, down);
    details.append(edit, remove, moves);
    details.moves = [up, down];
    return details;
  }

  editor(row) {
    const id = row.dataset.id;
    const edit = this.editing;
    edit.row = row;
    const form = node('form', 'queued-edit');
    form.append(edit.input);
    edit.error = node('p', 'queued-error');
    edit.error.setAttribute('role', 'alert');
    const buttons = node('div', 'queued-edit-actions');
    edit.cancel = button('text-button', 'Cancel');
    edit.save = node('button', 'primary-button');
    edit.save.type = 'submit';
    buttons.append(edit.cancel, edit.save);
    form.append(edit.error, buttons);
    edit.cancel.onclick = () => this.endEdit(id, true);
    form.onsubmit = (event) => {
      event.preventDefault();
      void this.save(id);
    };
    edit.input.addEventListener('input', () => {
      edit.uncertain = false;
      edit.message = '';
      this.draw();
    });
    edit.input.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        this.endEdit(id, true);
      } else if (
        event.key === 'Enter' &&
        !event.isComposing &&
        !event.shiftKey &&
        !event.altKey &&
        (event.metaKey || event.ctrlKey || !coarse.matches)
      ) {
        event.preventDefault();
        form.requestSubmit();
      }
    });
    return form;
  }

  message(id) {
    return this.messages.find((message) => message.id === id);
  }

  startEdit(id, pointer) {
    const message = this.message(id);
    const edit = this.editing;
    if (edit && (!edit.input.isConnected || edit.uncertain)) {
      this.actions.showEdit('Finish editing the other queued message first.');
      return;
    }
    if (!message || edit?.saving) return;
    const input = node('textarea', 'queued-input');
    input.value = messageText(message.content);
    input.rows = 1;
    input.maxLength = 200_000;
    input.setAttribute('aria-label', 'Queued message');
    this.editing = { id, input, initial: input.value, pointer };
    this.draw();
    input.focus({ preventScroll: true });
    input.setSelectionRange(input.value.length, input.value.length);
  }

  /**
   * Leaves an edit, back to the message's open line. An edit being saved stays until Fleet
   * answers. Cancelling gives up an edit whose result was uncertain.
   */
  endEdit(id, cancel = false) {
    const edit = this.editing;
    if (edit?.id !== id || (cancel && edit.saving)) return;
    if (cancel) this.actions.cancel(id);
    const focus = focusHere(this.list);
    this.editing = null;
    this.open = id;
    this.draw();
    const summary = [...this.list.children].find((row) => row.dataset.id === id)?.summary;
    if (!summary || !focus) return;
    if (edit.pointer) focusQuietly(summary);
    else summary.focus({ preventScroll: true });
  }

  /**
   * Saves the field. A field left as it opened changes nothing, and one left as it was when its
   * result was uncertain sends the same request again.
   */
  async save(id) {
    const edit = this.editing;
    const message = this.message(id);
    if (edit?.id !== id || edit.saving || !message) return;
    const retry = edit.uncertain;
    if (!retry && edit.input.value === edit.initial) return this.endEdit(id);
    const content = editedContent(message.content, edit.input.value);
    if (!content.length) return;
    edit.saving = true;
    edit.message = '';
    this.draw();
    try {
      await (retry ? this.actions.retry(id) : this.actions.edit(id, content));
      // Whether it was saved or its turn has started, the conversation shows the message.
      edit.saving = false;
      this.endEdit(id);
    } catch (error) {
      edit.uncertain = !!error.uncertain;
      edit.message = this.actions.describe(error, 'edit');
    } finally {
      edit.saving = false;
      if (this.editing === edit) this.draw();
    }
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
