import { prepareWrite, request, write } from './api.js';

/** Whether one of the agent's own tool calls sent the message. Older Fleets omit the origin. */
export const fromTask = (origin) => origin?.type === 'tool_call';

/** Only Trace shows messages from the agent's own tool calls. */
export function visibleMessages(messages, trace) {
  return trace ? messages : messages.filter((message) => !fromTask(message.origin));
}

/** The call that sent a message, or null for a message from a client or from an older Fleet. */
export function messageCall(origin) {
  return fromTask(origin) ? origin.call_id : null;
}

/** A queued message's text, as it is edited. */
export function messageText(content) {
  return content
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('\n\n');
}

/** `content` with its text replaced by `text`. Images and other blocks stay, after the text. */
export function editedContent(content, text) {
  return [
    ...(text.trim() ? [{ type: 'text', text }] : []),
    ...content.filter((block) => block.type !== 'text'),
  ];
}

/**
 * Resolve the last visible row crossed against the current queue. Moving down stops before
 * any hidden messages that follow it. Return null for the end, or undefined if either row
 * disappeared during a drag.
 */
export function moveBefore(messages, id, to, visible = messages) {
  const crossed = visible[to].id;
  const target = messages.findIndex((message) => message.id === crossed);
  if (target < 0 || !messages.some((message) => message.id === id)) return undefined;
  const down = visible.findIndex((message) => message.id === id) <= to;
  return messages[down ? target + 1 : target]?.id ?? null;
}

/** Whether Fleet lacks the requests that change pending messages. */
export const unsupported = (error) =>
  error.status === 405 || (error.status === 404 && error.code === 'not_found');

/**
 * The reader's changes to an agent's queued messages: edits, removals and moves, in the order
 * they were made. A change shows from the moment it is made. Changes are sent one at a time, so
 * they reach Fleet in that order. Once none is left to send, one read of the pending messages
 * shows what they did, and `onRead` merges it with the conversation, so a change never shows
 * after Fleet's own state has taken its place. A change whose result is uncertain keeps its
 * request, and `send` sends it again with the same idempotency key.
 */
export class QueueChanges {
  changes = [];
  last = Promise.resolve();
  sending = 0;

  constructor(agent, onRead) {
    this.agent = agent;
    this.onRead = onRead;
  }

  edit(id, content) {
    return this.send(this.change('edit', id, '/content', { content }, 'PUT'));
  }

  remove(id) {
    return this.send(this.change('remove', id, '', undefined, 'DELETE'));
  }

  /** Moves message `id` before message `before`, or to the end with null. */
  move(id, before) {
    return this.send(this.change('move', id, '/moves', { before }, 'POST'));
  }

  /** A new change, which replaces an uncertain one of its kind to the same message. */
  change(kind, id, suffix, body, method) {
    this.forget(this.failed(kind, id));
    const path = `/agents/${this.agent}/messages/${id}${suffix}`;
    return { kind, id, body, operation: prepareWrite(path, body, { method }) };
  }

  /**
   * Sends `change`, or sends again one whose result was uncertain. Resolves true once Fleet has
   * made it, and false when the message is no longer pending, or a move's place is gone, which
   * the conversation then shows.
   */
  send(change) {
    this.forget(change);
    this.changes.push(change);
    change.state = 'sending';
    this.sending++;
    const sent = this.last.then(() => write(change.operation));
    this.last = sent.catch(() => {});
    return sent.then(
      () => {
        change.state = 'sent';
        return true;
      },
      (error) => {
        error.uncertain = !error.status || error.status >= 500;
        if (error.uncertain) change.state = 'failed';
        else this.forget(change);
        if (error.status === 409 && ['message_not_pending', 'conflict'].includes(error.code))
          return false;
        throw error;
      },
    ).finally(() => {
      if (--this.sending === 0) void this.read();
    });
  }

  /**
   * Reads what the changes Fleet has made did, for `onRead`, and stops showing them. If the read
   * fails, the subscription shows what Fleet reports.
   */
  async read() {
    const sent = this.changes.filter((change) => change.state === 'sent');
    if (!sent.length) return;
    const read = await readPending(`/agents/${this.agent}/messages`).catch(() => null);
    for (const change of sent) this.forget(change);
    this.onRead(read);
  }

  /** The latest change of `kind` to message `id` whose result was uncertain, to send again. */
  failed(kind, id) {
    return (
      this.changes.findLast(
        (change) => change.state === 'failed' && change.kind === kind && change.id === id,
      ) || null
    );
  }

  forget(change) {
    const index = this.changes.indexOf(change);
    if (index >= 0) this.changes.splice(index, 1);
  }

  /**
   * The queued `messages` in Fleet's order, as the changes make them. A message being removed is
   * marked `removing`.
   */
  apply(messages) {
    const shown = [...messages];
    for (const change of this.changes) {
      const index = shown.findIndex((message) => message.id === change.id);
      if (change.state === 'failed' || index < 0) continue;
      const message = shown[index];
      if (change.kind === 'edit') shown[index] = { ...message, content: change.body.content };
      else if (change.kind === 'remove') {
        if (change.state === 'sent') shown.splice(index, 1);
        else shown[index] = { ...message, removing: true };
      } else {
        const { before } = change.body;
        const place = shown.findIndex((other) => other.id === before);
        if (before !== null && place < 0) continue;
        shown.splice(index, 1);
        shown.splice(before === null ? shown.length : place - (place > index), 0, message);
      }
    }
    return shown;
  }
}

/** A read with the retries of a write. */
async function readPending(path) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await request(path, { signal: AbortSignal.timeout(20_000) });
    } catch (error) {
      if (attempt === 2 || (error.status && error.status < 500)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 400 * 2 ** attempt));
    }
  }
}
