import { prepareWrite, request, write } from './api.js';
import { compare } from './state.js';
import { toolLabel } from './trace.js';

// Fleet sends a reason's kind and names, never text. Unknown kinds get no detail. Errors a
// provider can recover from have a second sentence for a stall with a deadline, which Fleet
// gives no cause for. `until` is the time, or “then” beside a title that names it.
const reasons = {
  role_not_found: [['role'], ({ role }) => `Role “${role}” doesn’t exist.`],
  model_not_found: [
    ['role', 'model'],
    ({ role, model }) => `Role “${role}” uses model “${model}”, which doesn’t exist.`,
  ],
  tool_not_found: [
    ['role', 'tool'],
    ({ role, tool }) => `Role “${role}” uses tool “${tool}”, which doesn’t exist.`,
  ],
  toolkit_not_found: [
    ['role', 'toolkit'],
    ({ role, toolkit }) => `Role “${role}” uses toolkit “${toolkit}”, which doesn’t exist.`,
  ],
  invalid_model_parameters: [
    ['role'],
    ({ role }) => `Role “${role}” can’t apply the agent’s parameters to its model.`,
  ],
  invalid_tool_parameters: [
    ['role'],
    ({ role }) => `Role “${role}” can’t apply the agent’s parameters to its tools.`,
  ],
  invalid_toolkit_parameters: [
    ['role'],
    ({ role }) => `Role “${role}” can’t apply the agent’s parameters to its toolkits.`,
  ],
  invalid_extension_parameters: [
    ['role'],
    ({ role }) => `Role “${role}” can’t apply the agent’s parameters to its extensions.`,
  ],
  model_error: [
    ['model'],
    ({ model }) => `Model “${model}” can’t be used until its connection or settings are fixed.`,
    ({ model }, until) => `Model “${model}” is unavailable until ${until}.`,
  ],
  tool_error: [
    ['tool'],
    ({ tool }) => `Tool “${tool}” can’t be used until its connection or settings are fixed.`,
    ({ tool }, until) => `Tool “${tool}” is unavailable until ${until}.`,
  ],
  toolkit_error: [
    ['toolkit'],
    ({ toolkit }) =>
      `Toolkit “${toolkit}” can’t be used until its connection or settings are fixed.`,
    ({ toolkit }, until) => `Toolkit “${toolkit}” is unavailable until ${until}.`,
  ],
  tools_error: [
    ['role'],
    ({ role }) =>
      `Role “${role}” can’t load its tools and toolkits until a connection or settings are fixed.`,
    ({ role }, until) => `Role “${role}” can’t load its tools and toolkits until ${until}.`,
  ],
  unknown_tool_error: [
    ['alias'],
    ({ alias, toolkit }) =>
      `A call to unknown tool “${toolLabel({ toolkit, tool: alias })}” can’t be answered until its tool provider is fixed.`,
    ({ alias, toolkit }, until) =>
      `A call to unknown tool “${toolLabel({ toolkit, tool: alias })}” can’t be answered until ${until}.`,
  ],
};

/**
 * A short sentence for a stall reason, or '' when this client doesn't know the kind. `until`
 * words it for a stall with a deadline.
 */
export function stallReason(reason, until = '') {
  if (!Object.hasOwn(reasons, reason?.kind)) return '';
  const [fields, sentence, waiting] = reasons[reason.kind];
  if (!fields.every((name) => typeof reason[name] === 'string')) return '';
  return until && waiting ? waiting(reason, until) : sentence(reason);
}

const subagents = (count) => (count === 1 ? '1 subagent' : `${count} subagents`);

/** Whether an agent's activity or summary says it or anything below it is stalled. */
export function isStalled(agent) {
  return !!agent?.stalled || agent?.stalled_descendants > 0;
}

/**
 * When Fleet resumes an agent's own stall by itself, in Unix milliseconds. Null when the stall
 * waits for a person or the agent isn't stalled.
 */
export function stalledUntil(agent) {
  const until = agent?.stalled ? agent.stalled_until : null;
  // A number that no date can hold is no deadline either.
  return typeof until === 'number' && !Number.isNaN(new Date(until).getTime()) ? until : null;
}

/**
 * Whether an agent's stall, or one below it, may wait for a person. Fleet only counts the
 * stalled agents below, so those are taken to need one.
 */
export function needsAttention(agent) {
  return (!!agent?.stalled && stalledUntil(agent) == null) || agent?.stalled_descendants > 0;
}

/**
 * A deadline as a short local time, with its day when that isn't today. `clock` sets `now`,
 * `locale` and `timeZone` in place of the device's.
 */
export function deadlineTime(until, { now = Date.now(), locale, timeZone } = {}) {
  const day = (time) => new Date(time).toLocaleDateString(locale, { timeZone });
  return new Date(until).toLocaleString(locale, {
    ...(day(until) === day(now) ? {} : { month: 'short', day: 'numeric' }),
    hour: 'numeric',
    minute: '2-digit',
    timeZone,
  });
}

/** “Waiting until 14:05” for an agent whose own stall has a deadline, or ''. */
export function waitingStatus(agent, clock) {
  const until = stalledUntil(agent);
  return until == null ? '' : `Waiting until ${deadlineTime(until, clock)}`;
}

/**
 * Root agents to mark in the sidebar: those with a stall that may wait for a person. `held` is
 * the open agent's root, kept while such a notice shows, so a retry that stalls again doesn't
 * blink.
 */
export function stalledRoots(agents, held = null) {
  return new Set(
    agents
      .filter((agent) => !agent.parent && (needsAttention(agent) || agent.id === held))
      .map((agent) => agent.id),
  );
}

/**
 * The conversation's notice for an agent's activity. The agent's own reason leads; otherwise
 * the reason of a stalled descendant, once one has been found. `waiting` says that everything
 * stalled has a deadline, so nothing needs a person.
 */
export function stallNotice(activity, descendant = null, clock) {
  if (!isStalled(activity)) return null;
  const below = activity.stalled_descendants > 0 ? activity.stalled_descendants : 0;
  const stalled = activity.stalled ? activity : descendant;
  const until = stalledUntil(stalled);
  if (until == null) {
    const title = activity.stalled
      ? below
        ? `This agent and ${subagents(below)} can’t continue.`
        : 'This agent can’t continue.'
      : below === 1
        ? 'A subagent can’t continue.'
        : `${subagents(below)} can’t continue.`;
    return { title, reason: stallReason(stalled?.stalled), waiting: false };
  }
  const time = deadlineTime(until, clock);
  const reason = stallReason(stalled.stalled, 'then');
  if (activity.stalled) {
    const title = below
      ? `This agent is waiting until ${time}, and ${subagents(below)} can’t continue.`
      : `This agent is waiting until ${time}.`;
    return { title, reason, waiting: !below };
  }
  if (below === 1) return { title: `A subagent is waiting until ${time}.`, reason, waiting: true };
  // One subagent's deadline doesn't speak for the others.
  return {
    title: `${subagents(below)} can’t continue.`,
    reason: stallReason(stalled.stalled, time) || `One is waiting until ${time}.`,
    waiting: false,
  };
}

/** A subagent link's status in Trace, or null when nothing in its tree is stalled. */
export function stallStatus(agent, clock) {
  const count = agent.stalled_descendants > 0 ? agent.stalled_descendants : 0;
  const waiting = waitingStatus(agent, clock);
  // Stalls below a waiting agent may need a person, which its own deadline doesn't say.
  if (waiting)
    return {
      status: count ? `${waiting} · ${count} stalled below` : waiting,
      reason: stallReason(agent.stalled, 'then'),
    };
  if (agent.stalled) return { status: 'Stalled', reason: stallReason(agent.stalled) };
  if (!count) return null;
  return { status: count === 1 ? 'Subagent stalled' : `${count} subagents stalled`, reason: '' };
}

/**
 * Finds a stalled agent below `id`, nearest first and then by ID. `read(path)` resolves to a page
 * of agents. Fleet scans only the children on stalled branches, so no other agents are read.
 */
export async function findStalled(id, read) {
  const queue = [id];
  const seen = new Set(queue);
  while (queue.length) {
    const agents = await stalledChildren(queue.shift(), read);
    agents.sort((a, b) => compare(a.id, b.id));
    const stalled = agents.find((agent) => agent.stalled);
    if (stalled) return stalled;
    for (const agent of agents) {
      if (agent.stalled_descendants > 0 && !seen.has(agent.id)) {
        seen.add(agent.id);
        queue.push(agent.id);
      }
    }
  }
  return null;
}

/** Every page of an agent's children that are stalled or have stalled agents below them. */
async function stalledChildren(parent, read) {
  const agents = [];
  let next;
  do {
    const from = next ? `&from=${encodeURIComponent(next)}` : '';
    const page = await read(`/agents?parent=${parent}&stalled=true&limit=100${from}`);
    agents.push(...page.agents);
    next = page.next;
  } while (next);
  return agents;
}

/**
 * The stalled agent below agent `id` that its notice names. `read(path, signal)` resolves to the
 * data Fleet returns, and `changed()` is called when a search or read ends.
 *
 * Any change to the agent's activity starts a new search, since a change below can leave its count
 * as it was. Until the search ends, the agent found before keeps its place unless the count fell.
 * A stalled agent's
 * reason or deadline can also change while it stays stalled, which changes nothing above it, so
 * `reread()` reads the agent found again.
 */
export class StalledSearch {
  search = null;
  found = null;
  count = 0;

  constructor(id, read, changed) {
    this.id = id;
    this.read = read;
    this.changed = changed;
  }

  /** The stalled agent below for the agent's `activity` at `revision`, once found. */
  agent(activity, revision) {
    const count = activity.stalled_descendants > 0 ? activity.stalled_descendants : 0;
    // A lower count can be the agent found before recovering, and none below means it has.
    if (count < this.count) this.found = null;
    this.count = count;
    if (activity.stalled || !count) {
      this.search?.controller.abort();
      this.search = null;
      return null;
    }
    if (this.search?.revision !== revision) this.start(revision);
    const found = this.search.found === undefined ? this.found : this.search.found;
    return found?.stalled ? found : null;
  }

  /** A failure or a race with a cleared stall finds nothing, and the notice stays general. */
  start(revision) {
    this.search?.controller.abort();
    const controller = new AbortController();
    const search = { revision, controller, found: undefined };
    this.search = search;
    findStalled(this.id, (path) => this.read(path, controller.signal))
      .then(
        (found) => (search.found = this.found = found),
        () => (search.found = null),
      )
      .finally(() => {
        if (!controller.signal.aborted) this.changed();
      });
  }

  async reread() {
    const search = this.search;
    const found = search?.found;
    if (!found?.stalled) return;
    const { signal } = search.controller;
    try {
      const activity = await this.read(`/agents/${found.id}/activity`, signal);
      if (signal.aborted) return;
      const { stalled, stalled_until, stalled_descendants } = activity;
      search.found = this.found = { ...found, stalled, stalled_until, stalled_descendants };
      this.changed();
    } catch {
      // The notice keeps what it last said.
    }
  }
}

/**
 * Resuming an agent's stalled subtree. An uncertain request keeps its idempotency key until the
 * agent's revision changes: by then it either took effect or a new stall needs a new request.
 *
 * A retry keeps its notice in place until Fleet reports how it went, so a stall that returns
 * reads as one operation. Fleet's 202 carries no revision, so an activity read after it marks
 * the first state that includes the resume; a stall from there on is a new one. A cleared stall
 * means Fleet works on the agent again. Its own stall settles once the conversation moves on,
 * with a new event or newly streamed output, or once no work remains. Fleet reports no progress
 * for agents below, so their stalls settle as soon as Fleet reports them cleared.
 */
export class Resume {
  operation = null;
  revision = null;
  sending = false;
  // The state a retry started from, until its outcome is known.
  retry = null;

  constructor(id) {
    this.id = id;
  }

  /**
   * The notice to show and whether a retry is still settling. `current` has the activity
   * `revision`, its `notice`, the `latest` event cursor, the `preview` and whether the agent has
   * `work` left: an active turn, pending tool calls or unconsumed messages.
   */
  status(current) {
    const retry = this.retry;
    if (!retry) return { notice: current.notice, retrying: false };
    const reported = compare(current.revision, retry.revision) >= (retry.confirmed ? 0 : 1);
    if (this.sending || !reported) return { notice: retry.notice, retrying: true };
    if (!current.notice && retry.own && current.work && !progressed(retry, current))
      return { notice: retry.notice, retrying: true };
    this.retry = null;
    return { notice: current.notice, retrying: false };
  }

  /** Forgets a retry once a reload reads an earlier revision, as when Fleet's store was replaced. */
  reloaded(revision) {
    if (this.retry && !this.sending && compare(revision, this.retry.revision) < 0)
      this.retry = null;
  }

  /**
   * Resumes from `current`, as passed to `status`, with `own` true for the agent's own stall.
   * Resolves to the activity read after Fleet accepted, or null when it couldn't be read.
   */
  async send(current, own) {
    if (this.status(current).retrying || !current.notice) return null;
    const { revision, notice, latest } = current;
    if (!this.operation || this.revision !== revision) {
      this.operation = prepareWrite(`/agents/${this.id}/resumes`, {});
      this.revision = revision;
    }
    const retry = { revision, notice, latest, preview: JSON.stringify(current.preview), own };
    this.retry = retry;
    this.sending = true;
    try {
      await write(this.operation);
      this.operation = null;
      try {
        const read = await request(`/agents/${this.id}/activity`, {
          signal: AbortSignal.timeout(15_000),
        });
        if (!read.revision) return null;
        retry.revision = read.revision;
        retry.confirmed = true;
        return read;
      } catch {
        // Without the read, any later activity is taken as the outcome.
        return null;
      }
    } catch (error) {
      if (error.status && error.status < 500) this.operation = null;
      this.retry = null;
      throw error;
    } finally {
      this.sending = false;
    }
  }
}

function progressed(retry, { latest, preview }) {
  return (
    (latest != null && (retry.latest == null || compare(latest, retry.latest) > 0)) ||
    (preview?.status === 'streaming' && JSON.stringify(preview) !== retry.preview)
  );
}
