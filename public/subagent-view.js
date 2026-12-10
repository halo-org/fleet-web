import { subscribe } from './api.js';
import { node } from './render.js';
import { compare } from './state.js';
import { ChildPages, childState, subagentsPath } from './subagents.js';
import { renderAgentLinks } from './trace-render.js';

// Each page as it was left, so Back returns to the same rows and place. An agent's page and
// the pages scoped to its calls are kept apart.
const screens = new Map();
let screen = null;
let elements = null;
let frame = null;

/**
 * Opens the Subagents page of agent `id` in `container`, or with a `scope`, the page of the
 * subagents its call `scope.call` created, which names the call by its `name` and `summary` when
 * they are known. `app` gives the `deleted` agents, `read(path, signal)`, `removed()` for when
 * Fleet reports subagents listed here deleted, `status(status)` for the page's subscription, the
 * `scrollArea` and the `title` and `roleTitle` of agents and roles. True when focus returned to
 * the row of the subagent last opened from here.
 */
export function openSubagents(container, id, scope, app) {
  elements ??= build(container);
  elements.app = app;
  const call = scope?.call ?? null;
  const key = subagentsPath(id, call);
  screen = screens.get(key) || { key, id, call, goal: null, place: null };
  screens.set(key, screen);
  describe(scope);
  screen.controller = new AbortController();
  // Subagents changed unseen while the page was away.
  reload(screen);
  render();
  return restore(screen.place);
}

/** Leaves the page, keeping its place and the rows it listed for a return. */
export function closeSubagents() {
  if (!screen) return;
  screen.place = place();
  screen.opened = null;
  screen.controller.abort();
  screen.pages.trim();
  screen.goal?.trim();
  cancelAnimationFrame(frame);
  frame = null;
  screen = null;
}

/** Forgets a deleted agent's pages. */
export function forgetSubagents(id) {
  for (const [key, saved] of screens) if (saved.id === id) screens.delete(key);
}

/** A subagent's summary as a Subagents page last listed it. */
export function subagentSummary(id) {
  for (const saved of screens.values()) {
    for (const pages of [saved.pages, saved.goal]) {
      const agent = pages?.agents.get(id);
      if (agent) return agent;
    }
  }
  return undefined;
}

/** Draws the open page again on the next frame, as summaries arrive. */
export function refreshSubagents() {
  if (screen && !frame)
    frame = requestAnimationFrame(() => {
      frame = null;
      render();
    });
}

function build(container) {
  const scope = node('p', 'subagents-scope');
  scope.lead = node('span', 'subagents-scope-lead');
  scope.name = node('span', 'trace-name');
  scope.summary = node('span', 'trace-summary');
  scope.append(scope.lead, ' ', scope.name, ' ', scope.summary);
  const all = node('a', 'text-button subagents-all', 'All subagents');
  const bar = node('div', 'subagents-bar');
  bar.append(scope, all);
  const live = node('ul', 'trace-agent-list subagents-list');
  live.setAttribute('aria-label', 'Live subagents');
  const heading = node('h2', 'subagents-heading', 'Ended');
  heading.id = 'subagents-ended';
  const ended = node('ul', 'trace-agent-list subagents-list');
  ended.setAttribute('aria-labelledby', heading.id);
  container.addEventListener('click', (event) => {
    const agent = event.target.closest('a[data-agent]')?.dataset.agent;
    if (agent && screen) screen.opened = agent;
  });
  const empty = node('p', 'subagents-empty');
  const failure = node('div', 'view-notice subagents-failure');
  failure.setAttribute('role', 'alert');
  const retry = node('button', '', 'Retry');
  retry.type = 'button';
  retry.onclick = () => retryLoad();
  failure.append(node('span', '', 'Could not load subagents.'), retry);
  // Disabled only for assistive technology, so a key that pressed it keeps its focus.
  const more = node('button', 'load-more', 'Load more');
  more.type = 'button';
  more.onclick = () => void load();
  // Focus has somewhere to go when every row leaves.
  container.tabIndex = -1;
  container.append(bar, live, heading, ended, empty, failure, more);
  return { container, bar, scope, all, live, heading, ended, empty, failure, more };
}

/**
 * Says which call a scoped page lists the subagents of, as its row in Trace does. A call that
 * isn't known here is named by its ID.
 */
function describe(scope) {
  const line = elements.scope;
  elements.bar.hidden = !scope;
  if (!scope) return;
  elements.all.href = subagentsPath(screen.id);
  line.lead.textContent = scope.name ? 'Created by' : 'Created by call';
  line.name.textContent = scope.name || scope.call;
  line.summary.textContent = scope.name ? scope.summary : '';
  line.summary.hidden = !line.summary.textContent;
  line.title = line.textContent.replaceAll(/\s+/g, ' ').trim();
}

/** The rows listed, live ones first. */
function listed() {
  return [...elements.live.children, ...elements.ended.children];
}

function link(id) {
  return elements.container.querySelector(`a[data-agent="${id}"]`);
}

/** Where the reader is: a row on screen, or the one last opened, and its offset. */
function place() {
  const { scrollArea } = elements.app;
  const row =
    (screen.opened && link(screen.opened)?.parentElement) ||
    visibleRows(listed(), scrollArea).find(
      ({ top }) => top >= scrollArea.getBoundingClientRect().top,
    )?.element;
  return {
    top: scrollArea.scrollTop,
    row: row?.dataset.id,
    offset: row && row.getBoundingClientRect().top - scrollArea.getBoundingClientRect().top,
    focus: screen.opened,
  };
}

/** Returns to a place, by its row where it is still listed. True when focus went back to it. */
function restore(saved) {
  const { scrollArea } = elements.app;
  scrollArea.scrollTop = saved?.top || 0;
  const row = saved?.row && elements.container.querySelector(`li[data-id="${saved.row}"]`);
  if (row)
    scrollArea.scrollTop +=
      row.getBoundingClientRect().top - scrollArea.getBoundingClientRect().top - saved.offset;
  const focus = saved?.focus && link(saved.focus);
  if (saved) saved.focus = null;
  focus?.focus({ preventScroll: true });
  return !!focus;
}

/**
 * Loads the next page, and the first of the next state when that one completes. After a reload it
 * reads on until it reaches as far as the page had.
 */
async function load() {
  const current = screen;
  if (!current || current.loading) return;
  const { app } = elements;
  const { pages, reads } = current;
  current.loading = true;
  current.failed = false;
  const slow = setTimeout(() => {
    current.slow = true;
    if (screen === current) render();
  }, 1000);
  if (screen === current) render();
  const signal = AbortSignal.any([current.controller.signal, reads.signal]);
  try {
    let request;
    while ((request = pages.next())) {
      const page = await app.read(request.path, signal);
      if (signal.aborted) return;
      pages.page(request.state, page.data, page.revision);
      follow(current);
      // The next state is read on, but the rows read so far show meanwhile.
      if (screen === current) refreshSubagents();
      if (page.data.next && (!current.goal || pages.reaches(current.goal))) break;
    }
  } catch {
    if (!signal.aborted) current.failed = true;
  } finally {
    clearTimeout(slow);
    // A reload has its own reads.
    if (pages === current.pages) current.loading = current.slow = false;
    if (screen === current) render();
  }
}

/** A failed read is tried again, and a refused subscription starts the pages again. */
function retryLoad() {
  if (!screen) return;
  if (!screen.stream?.refused) return void load();
  reload(screen);
  render();
}

/**
 * Follows changes to the open page's subagents from the lowest revision its pages were read at,
 * and from an earlier one when a page was read before it.
 */
function follow(current) {
  const { app } = elements;
  const { pages, stream } = current;
  if (stream?.pages === pages && (stream.refused || compare(stream.from, pages.revision) <= 0))
    return;
  stream?.controller.abort();
  const controller = new AbortController();
  const next = { pages, from: pages.revision, controller, live: false };
  current.stream = next;
  void subscribe(pages.subscription(), {
    after: pages.revision,
    signal: AbortSignal.any([current.controller.signal, controller.signal]),
    onStatus: (status) => {
      if (controller.signal.aborted) return;
      next.live ||= status === 'live';
      app.status(status);
    },
    onEvent: (event) => {
      if (event.type !== 'update') return;
      const data = JSON.parse(event.data);
      // An update without changes only moves past changes to other agents.
      if (!data.agents?.length && !data.removed?.length) return;
      if (pages.update(data, event.id).length) app.removed();
      if (screen === current) refreshSubagents();
    },
    // Fleet can't resume from there, as when its store was replaced, so the pages are read again.
    // One refused before it started would be refused again, so it waits for Retry.
    onReset: () => {
      if (controller.signal.aborted) return;
      app.status(null);
      if (next.live) reload(current);
      else current.failed = next.refused = true;
      if (screen === current) render();
    },
  });
}

/**
 * Starts the page's pages again. They are read as far as they went, while the rows they listed
 * stay on screen, and pages that haven't got that far again stay the goal.
 */
function reload(current) {
  const { pages, goal } = current;
  if (pages?.started() && (!goal || pages.reaches(goal))) current.goal = pages;
  current.reads?.abort();
  current.reads = new AbortController();
  current.stream?.controller.abort();
  current.stream = null;
  current.pages = new ChildPages(current.id, current.call, elements.app.deleted);
  current.loading = current.failed = current.slow = false;
}

function render() {
  const { live, heading, ended, empty, failure, more } = elements;
  const pages = screen.pages;
  // The page is shared, so another page's rows go first.
  if (elements.screen !== screen.key) {
    elements.screen = screen.key;
    live.replaceChildren();
    ended.replaceChildren();
  }
  const next = pages.next();
  const { loading, failed } = screen;
  if (screen.goal && pages.reaches(screen.goal)) screen.goal = null;
  const goal = screen.goal;
  // While the pages are read again, the rows they listed stay as they were.
  const rows = (goal || pages).rows();
  // Nothing to show yet, or every row loaded has moved on: read further.
  if (!loading && !failed && next && (goal || !rows.length)) return void load();
  const kept = keep();
  const hasEnded = (agent) => childState(agent) === 'ended';
  const { app } = elements;
  renderAgentLinks(live, rows.filter((agent) => !hasEnded(agent)), app.title, app.roleTitle);
  renderAgentLinks(ended, rows.filter(hasEnded), app.title, app.roleTitle);
  live.hidden = !live.childElementCount;
  heading.hidden = ended.hidden = !ended.childElementCount;
  const shown = !live.hidden || !ended.hidden;
  for (const list of [live, ended]) list.setAttribute('aria-busy', String(loading));
  const text = shown || failed ? '' : next ? (screen.slow ? 'Loading…' : '') : 'No subagents';
  if (empty.textContent !== text) empty.textContent = text;
  empty.hidden = !text;
  failure.hidden = !failed;
  more.hidden = failed || !shown || !next;
  more.setAttribute('aria-disabled', String(loading));
  holdPlace(kept.anchors, app.scrollArea);
  keepFocus(kept);
}

/**
 * What a redraw keeps: the rows on screen and where they were, and where focus was. A row that
 * ends moves to the other list as a new element, so rows are known by their agent.
 */
function keep() {
  const { app, container } = elements;
  const rows = listed();
  // At the top, new agents come into view rather than push the list down.
  const anchors =
    app.scrollArea.scrollTop > 0
      ? visibleRows(rows, app.scrollArea).map(({ element, top }) => ({
          id: element.dataset.id,
          top,
        }))
      : [];
  const active = container.contains(document.activeElement) ? document.activeElement : null;
  const row = active?.closest('li');
  return { anchors, active, agent: row?.dataset.id, index: rows.indexOf(row), count: rows.length };
}

/**
 * Gives focus back where a redraw took it. A row keeps it wherever it moved. One that left passes
 * it to the row now in its place, and Load more or Retry once it hides to the first row it loaded.
 */
function keepFocus({ active, agent, index, count }) {
  if (!active) return;
  if (active.isConnected && active.getClientRects().length) {
    if (document.activeElement !== active) active.focus({ preventScroll: true });
    return;
  }
  const { container, failure, more } = elements;
  const links = listed().map((row) => row.firstElementChild);
  const next =
    (agent && link(agent)) ||
    (index >= 0
      ? links[Math.min(index, links.length - 1)]
      : !failure.hidden
        ? failure.querySelector('button')
        : !more.hidden
          ? more
          : links[Math.min(count, links.length - 1)]);
  (next || container).focus({ preventScroll: true });
}

/** The rows on screen and where they are, found by halving since rows stack in order. */
function visibleRows(rows, scrollArea) {
  if (!rows.length) return [];
  const { top, bottom } = scrollArea.getBoundingClientRect();
  let low = 0;
  let high = rows.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (rows[middle].getBoundingClientRect().bottom <= top) low = middle + 1;
    else high = middle;
  }
  const anchors = [];
  for (let i = low; i < rows.length; i++) {
    const rect = rows[i].getBoundingClientRect();
    if (rect.top >= bottom) break;
    anchors.push({ element: rows[i], top: rect.top });
  }
  return anchors;
}

/**
 * Keeps the rows on screen where they were. A row that changes state moves, so the view follows
 * the shift that most of the rows on screen share.
 */
function holdPlace(anchors, scrollArea) {
  const shifts = new Map();
  for (const { id, top } of anchors) {
    const element = elements.container.querySelector(`li[data-id="${id}"]`);
    if (!element) continue;
    const shift = Math.round(element.getBoundingClientRect().top - top);
    shifts.set(shift, (shifts.get(shift) || 0) + 1);
  }
  let shift = 0;
  let count = 0;
  for (const [value, times] of shifts) if (times > count) [shift, count] = [value, times];
  if (shift) scrollArea.scrollTop += shift;
}
