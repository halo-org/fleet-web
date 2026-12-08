import { needsAttention, stallStatus } from './stalled.js';

const states = { working: 'Working', idle: 'Idle', ended: 'Ended' };

/** The states each view of the Subagents page lists, in the order it lists them. */
export const views = { live: ['working', 'idle'], ended: ['ended'] };

/** The agent whose Subagents page `hash` addresses, or null. */
export function subagentsRoute(hash) {
  return /^#agent\/(\d{1,39})\/subagents$/.exec(hash)?.[1] ?? null;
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

/** Whether to offer an agent's Subagents page: one was found when it opened, or arrived since. */
export function hasSubagents(id, found, agents) {
  return found || agents.some((agent) => agent.parent?.agent === id);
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
 * The pages of one agent's subagents loaded so far, by state. Each view lists a continuous run
 * of Fleet's order: a state's agents from its newest to the oldest page loaded, and the next
 * state only once the one before it is complete. Agents that enter a state are its newest, so
 * they join at once. Summaries come from the agent list, merged by version, so an older page
 * can't undo a newer update.
 */
export class ChildPages {
  // Per state: `next` is undefined before the first page, a position to continue from, or null
  // once complete. `oldest` is the oldest agent loaded.
  sections = { working: {}, idle: {}, ended: {} };

  constructor(parent) {
    this.parent = parent;
  }

  /** The request for a view's next page, or null when it is complete. */
  next(view) {
    for (const state of views[view]) {
      const { next } = this.sections[state];
      if (next === null) continue;
      const from = next === undefined ? '' : `&from=${encodeURIComponent(next)}`;
      return {
        state,
        path: `/agents?parent=${this.parent}&state=${state}&direction=backward&limit=100${from}`,
      };
    }
    return null;
  }

  /** Records a page for `state`, after merging its summaries into the list. */
  page(state, data) {
    const section = this.sections[state];
    section.next = data.next ?? null;
    if (data.agents.length) section.oldest = data.agents.at(-1);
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

  /** The view's agents among the current summaries in `agents`. */
  rows(view, agents) {
    const children = agents.filter((agent) => agent.parent?.agent === this.parent);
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
