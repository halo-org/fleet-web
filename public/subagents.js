import { VersionedMap } from './state.js';
import { needsAttention, stallStatus } from './stalled.js';

const states = { working: 'Working', idle: 'Idle', ended: 'Ended' };

/** The states each view of the Subagents page lists, in the order it lists them. */
export const views = { live: ['working', 'idle'], ended: ['ended'] };

/**
 * The Subagents page `hash` addresses: an agent's `id`, and the `call` it is scoped to or null
 * for all of the agent's subagents. Null for any other address.
 */
export function subagentsRoute(hash) {
  const match = /^#agent\/(\d{1,39})\/subagents(?:\?(.*))?$/.exec(hash);
  if (!match) return null;
  return { id: match[1], call: new URLSearchParams(match[2]).get('call') };
}

/** The address of agent `id`'s Subagents page, or of the subagents its call `call` created. */
export function subagentsPath(id, call = null) {
  return `#agent/${id}/subagents${call === null ? '' : `?call=${encodeURIComponent(call)}`}`;
}

/** A subagent's state: working or idle while its creating call runs, then ended for good. */
export function childState(agent) {
  return Object.hasOwn(states, agent.state) ? agent.state : 'idle';
}

/**
 * How Trace and the Subagents page describe a subagent: its dot, its status with the time in
 * its state, and a stall's reason.
 */
export function childStatus(agent, clock) {
  const state = childState(agent);
  const stall = stallStatus(agent, clock);
  const label = stall
    ? stall.status
    : agent.interrupt_pending && state !== 'ended'
      ? 'Interrupting…'
      : states[state];
  return {
    dot: needsAttention(agent) ? 'stalled' : state,
    // The time is how long the agent has been in its state, not since it stalled.
    time: stall ? null : agent.since || null,
    label,
    reason: stall?.reason || '',
  };
}

/**
 * Whether to offer an agent's Subagents page: one was found when it opened, or one of its calls
 * counts one in `counts`. Only a call can create a subagent, and its count updates as it does.
 */
export function hasSubagents(found, counts) {
  return found || counts.values().length > 0;
}

// Decimal strings without leading zeros, compared as numbers without parsing thousands of them.
const compare = (a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);

// A position is `<state>:<order>:<id>`.
function order(agent) {
  const parts = agent.position?.split(':');
  return parts?.length === 3 ? [parts[1], parts[2]] : [String(agent.since || 0), agent.id];
}

/** Newest in its state first, as Fleet lists them with `direction=backward`. */
export function newestFirst(a, b) {
  const [x, y] = [order(a), order(b)];
  return compare(y[0], x[0]) || compare(y[1], x[1]);
}

/**
 * The pages of one agent's subagents loaded so far, by state, or of those one of its calls
 * created, with their summaries. Each view lists a continuous run of Fleet's order: a state's
 * agents from its newest to the oldest page loaded, and the next state only once the one before
 * it is complete. Agents that enter a state are its newest, so they join at once. Summaries from
 * pages and from the subscription are merged by version, so an older page can't undo a newer
 * update. Agents in `deleted` stay out.
 */
export class ChildPages {
  // Per state: `next` is undefined before the first page, a position to continue from, or null
  // once complete. `oldest` is the oldest agent loaded.
  sections = { working: {}, idle: {}, ended: {} };
  agents = new VersionedMap();
  // The lowest revision the pages were read at, from which their subscription starts.
  revision = null;

  constructor(parent, call = null, deleted = new Set()) {
    this.parent = parent;
    this.call = call;
    this.deleted = deleted;
  }

  /** Whether `agent` is one of the subagents these pages list. */
  lists(agent) {
    return (
      agent.parent?.agent === this.parent && (this.call === null || agent.parent.call === this.call)
    );
  }

  /** The subscription to changes to the subagents these pages list. */
  subscription() {
    return `/agents/subscription?parent=${this.parent}${this.scope()}`;
  }

  /** The request for a view's next page, or null when it is complete. */
  next(view) {
    for (const state of views[view]) {
      const { next } = this.sections[state];
      if (next === null) continue;
      const from = next === undefined ? '' : `&from=${encodeURIComponent(next)}`;
      return {
        state,
        path: `/agents?parent=${this.parent}${this.scope()}&state=${state}&direction=backward&limit=100${from}`,
      };
    }
    return null;
  }

  /** Records a page for `state`, read at `revision`. */
  page(state, data, revision) {
    this.merge(data.agents);
    if (this.revision === null || compare(revision, this.revision) < 0) this.revision = revision;
    const section = this.sections[state];
    section.next = data.next ?? null;
    if (data.agents.length) section.oldest = data.agents.at(-1);
  }

  /** Merges a subscription update at `revision`. Returns the subagents it reports deleted. */
  update(data, revision) {
    this.merge(data.agents || []);
    const removed = data.removed || [];
    for (const id of removed) this.agents.set(id, null, revision);
    return removed;
  }

  scope() {
    return this.call === null ? '' : `&call=${encodeURIComponent(this.call)}`;
  }

  merge(agents) {
    for (const agent of agents)
      if (this.lists(agent) && !this.deleted.has(agent.id))
        this.agents.set(agent.id, agent, agent.version);
  }

  /** Keeps only the summaries the views list, as for a page that is left. */
  trim() {
    const listed = new Set([...this.rows('live'), ...this.rows('ended')].map((agent) => agent.id));
    for (const id of [...this.agents.records.keys()])
      if (!listed.has(id)) this.agents.records.delete(id);
  }

  started(view) {
    return this.sections[views[view][0]].next !== undefined;
  }

  /** Whether these pages reach as far into a view as `other` did, as after a reconnect. */
  reaches(other, view) {
    for (const state of views[view]) {
      const mine = this.sections[state];
      const theirs = other.sections[state];
      if (theirs.next === undefined) return true;
      if (theirs.next !== null)
        return (
          mine.next === null ||
          (!!mine.oldest && !!theirs.oldest && newestFirst(mine.oldest, theirs.oldest) >= 0)
        );
      if (mine.next !== null) return false;
    }
    return true;
  }

  /** The view's agents, as last reported. */
  rows(view) {
    const children = this.agents.values().filter((agent) => !this.deleted.has(agent.id));
    const rows = [];
    for (const state of views[view]) {
      const { next, oldest } = this.sections[state];
      if (next === undefined) break;
      rows.push(
        ...children
          .filter(
            (agent) =>
              childState(agent) === state &&
              (next === null || (oldest && newestFirst(agent, oldest) <= 0)),
          )
          .sort(newestFirst),
      );
      if (next !== null) break;
    }
    return rows;
  }
}
