export const compare = (a, b) => (BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0);
export const minimum = (values) => values.reduce((a, b) => (compare(a, b) <= 0 ? a : b));

export class VersionedMap {
  records = new Map();
  floor = null;

  set(id, value, revision) {
    const prior = this.records.get(id);
    if (
      (this.floor !== null && compare(revision, this.floor) <= 0) ||
      (prior && compare(revision, prior.revision) < 0)
    )
      return false;
    this.records.set(id, { value, revision });
    return true;
  }

  snapshot(values, revision, key = 'id') {
    if (this.floor !== null && compare(revision, this.floor) <= 0) return;
    // A full read replaces everything up to its revision, even IDs it no longer lists.
    for (const [id, record] of this.records)
      if (compare(record.revision, revision) <= 0) this.records.delete(id);
    for (const value of values) this.set(value[key], value, revision);
    this.floor = revision;
  }

  values() {
    return [...this.records.values()].map((row) => row.value).filter(Boolean);
  }
  get(id) {
    return this.records.get(id)?.value;
  }
}

const isPinned = (agent) => agent.pinned != null && ['pending', 'busy'].includes(agent.inbox);

/**
 * The root agents, which Fleet's collection subscription reports. Subagents are listed by the
 * Subagents page that shows them.
 */
export class AgentList {
  agents = new VersionedMap();

  /**
   * Fleet never reuses a deleted agent's ID, so no later read can bring it back. `parents` holds
   * the parent of each subagent this browser keeps something of, since Fleet reports a tree's
   * deletion by its root.
   */
  constructor(deleted = new Set(), parents = new Map()) {
    this.deleted = deleted;
    this.parents = parents;
  }

  page(page) {
    for (const agent of page.agents)
      if (!this.deleted.has(agent.id)) this.agents.set(agent.id, agent, agent.version);
  }

  /** Merges a collection update. Returns the agents it newly reports deleted, with those below. */
  update(data) {
    this.page({ agents: data.agents || [] });
    return (data.removed || []).flatMap((id) => this.delete(id));
  }

  /** Removes a deleted agent and the subagents known below it. Returns the newly removed ones. */
  delete(id) {
    if (this.deleted.has(id)) return [];
    const below = new Map();
    for (const [child, parent] of this.parents) {
      if (!below.has(parent)) below.set(parent, []);
      below.get(parent).push(child);
    }
    const removed = [];
    const queue = [id];
    while (queue.length) {
      const next = queue.shift();
      if (this.deleted.has(next)) continue;
      this.deleted.add(next);
      this.agents.records.delete(next);
      this.parents.delete(next);
      removed.push(next);
      queue.push(...(below.get(next) || []));
    }
    return removed;
  }

  /**
   * Records the parent of a subagent this browser keeps something of, or null for a root. Returns
   * the agents removed because the parent's tree was already deleted.
   */
  link(id, parent) {
    if (this.deleted.has(parent)) return this.delete(id);
    if (!this.deleted.has(id)) this.parents.set(id, parent ?? null);
    return [];
  }

  /** An agent's parent, null for a root, or undefined when it isn't known here. */
  parent(id) {
    const summary = this.agents.get(id);
    return summary ? (summary.parent?.agent ?? null) : this.parents.get(id);
  }

  /** An agent's root, or null until its chain of parents is known. */
  root(id) {
    const seen = new Set();
    for (let parent = this.parent(id); parent !== null; parent = this.parent(id)) {
      if (parent === undefined || seen.has(id)) return null;
      seen.add(id);
      id = parent;
    }
    return id;
  }

  /** The agent ID to focus after an inbox change, given the prior summary. Undefined for home. */
  focusAfterInboxChange(summary, state) {
    if (summary.inbox !== 'pending' || !['settled', 'snoozed'].includes(state)) return summary.id;
    return this.section('pending').find((agent) => agent.id !== summary.id)?.id;
  }

  pinned() {
    return this.agents
      .values()
      .filter((agent) => !agent.parent && isPinned(agent))
      .sort((a, b) => a.pinned - b.pinned || compare(a.id, b.id));
  }

  /**
   * Root agents in an inbox section, apart from pins. Agents in `stalled` lead the chats instead,
   * newest first, so they are found whatever their inbox.
   */
  section(inbox, stalled = new Set()) {
    const roots = this.agents.values().filter((agent) => !agent.parent && !isPinned(agent));
    const listed = roots
      .filter((agent) => agent.inbox === inbox && !stalled.has(agent.id))
      .sort((a, b) => {
        const orderA = a.position.split(':')[1];
        const orderB = b.position.split(':')[1];
        const direction = inbox === 'snoozed' ? 1 : -1;
        return direction * (compare(orderA, orderB) || compare(a.id, b.id));
      });
    if (inbox !== 'pending') return listed;
    const lifted = roots
      .filter((agent) => stalled.has(agent.id))
      .sort((a, b) => b.since - a.since || compare(b.id, a.id));
    return [...lifted, ...listed];
  }
}

export class Conversation {
  events = new VersionedMap();
  messages = new VersionedMap();
  stash = new VersionedMap();
  tools = new VersionedMap();
  // How many agents each call has created, read at the highest revision. Unlike `tools`, it
  // keeps resolved calls, whose counts are final.
  subagents = new VersionedMap();
  metadata = null;
  activity = { turn: 'idle', interrupt_pending: false, interrupt_includes_async_tool_calls: false };
  metadataRevision = '0';
  activityRevision = '0';
  ranges = [];
  preview = null;
  previewBlock = null;

  eventPage(events, revision, until = null) {
    for (const event of events) {
      this.events.set(event.cursor, event.status === 'deleted' ? null : event, revision);
      if (event.status === 'deleted' || event.payload.type !== 'model_response') continue;
      const counts = event.subagents ?? {};
      for (const block of event.payload.output ?? []) {
        if (block.type !== 'tool_call') continue;
        const count = Object.hasOwn(counts, block.id) ? counts[block.id] : 0;
        this.subagents.set(block.id, count, revision);
      }
    }
    const oldest = events.length
      ? events.reduce((a, b) => (compare(a.cursor, b.cursor) <= 0 ? a : b)).cursor
      : '0';
    this.ranges.push({ from: oldest, until, revision });
    this.discardCommittedPreview();
  }

  /** A read of the pending messages, which leaves out those no longer pending. */
  messagePage(messages, revision) {
    this.messages.snapshot(messages, revision);
  }

  stashedMessages() {
    return this.stash.values().sort((a, b) => compare(b.position, a.position));
  }

  /** A read of the pending tool calls. */
  toolCallPage(tools, revision) {
    this.tools.snapshot(tools, revision);
    for (const tool of tools) this.subagents.set(tool.id, tool.subagents || 0, revision);
  }

  update(data, revision) {
    if (data.agent && compare(revision, this.metadataRevision) >= 0) {
      this.metadata = data.agent;
      this.metadataRevision = revision;
    }
    if (data.activity && compare(revision, this.activityRevision) >= 0) {
      this.activity = data.activity;
      this.activityRevision = revision;
    }
    for (const message of data.messages || []) {
      this.messages.set(message.id, message.status === 'pending' ? message : null, revision);
    }
    for (const message of data.stash || []) {
      this.stash.set(message.id, message.status === 'stashed' ? message : null, revision);
    }
    for (const tool of data.tool_calls || []) {
      this.tools.set(tool.id, tool.status === 'pending' ? tool : null, revision);
      this.subagents.set(tool.id, tool.subagents || 0, revision);
    }
    for (const event of data.events || []) {
      if (
        this.ranges.some(
          (range) =>
            compare(event.cursor, range.from) >= 0 &&
            (range.until === null || compare(event.cursor, range.until) < 0) &&
            compare(revision, range.revision) < 0,
        )
      )
        continue;
      this.events.set(event.cursor, event.status === 'deleted' ? null : event, revision);
    }
    this.discardCommittedPreview();
  }

  previewEvent(event) {
    if (event.type === 'preview') {
      const data = JSON.parse(event.data);
      this.preview = ['streaming', 'compacting'].includes(data.status) ? data : null;
      this.previewBlock = null;
    } else if (event.type === 'preview_block' && this.preview?.status === 'streaming') {
      const data = JSON.parse(event.data);
      this.previewBlock = data.index;
      if (data.type) {
        const block = { ...data, text: '', input: '', content: '' };
        this.preview.output = this.preview.output.filter((item) => item.index !== data.index);
        this.preview.output.push(block);
      }
    } else if (event.type === 'preview_text' && this.preview?.status === 'streaming') {
      const block = this.preview.output.find((block) => block.index === this.previewBlock);
      if (block) {
        const field =
          block.type === 'tool_call'
            ? 'input'
            : block.type === 'provider_tool_call'
              ? 'content'
              : 'text';
        block[field] += event.data;
      }
    }
    this.discardCommittedPreview();
  }

  discardCommittedPreview() {
    if (
      this.preview &&
      this.events
        .values()
        .some(
          (event) =>
            compare(event.cursor, this.preview.input_cursor) > 0 &&
            (this.preview.status === 'compacting' ||
              ['model_response', 'compaction', 'turn_end'].includes(event.payload.type)),
        )
    ) {
      this.preview = null;
      this.previewBlock = null;
    }
  }

  /** The newest loaded event's cursor, or null. */
  latestCursor() {
    let latest = null;
    for (const [cursor, record] of this.events.records)
      if (record.value && (latest === null || compare(cursor, latest) > 0)) latest = cursor;
    return latest;
  }

  orderedEvents() {
    return this.events.values().sort((a, b) => compare(a.cursor, b.cursor));
  }
  hasToolCall(id) {
    return this.events
      .values()
      .some(
        (event) =>
          event.payload.type === 'model_response' &&
          event.payload.output.some((block) => block.type === 'tool_call' && block.id === id),
      );
  }
  pendingMessages() {
    const consumed = new Set(
      this.events
        .values()
        .filter((event) => event.payload.type === 'input')
        .map((event) => event.payload.message_id),
    );
    return this.messages
      .values()
      .filter((message) => !consumed.has(message.id))
      .sort((a, b) => compare(a.position || '0', b.position || '0'));
  }
}
