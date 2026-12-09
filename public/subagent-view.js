import { subscribe } from './api.js';
import { node } from './render.js';
import { compare } from './state.js';
import { ChildPages, subagentsPath, views } from './subagents.js';
import { renderAgentLinks } from './trace-render.js';

const labels = { live: 'Live', ended: 'Ended' };
const empty = { live: 'No live subagents', ended: 'No ended subagents' };
// Each page as it was left, so Back returns to the same view, rows and place. An agent's page and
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
  screen = screens.get(key) || {
    key,
    id,
    call,
    view: 'live',
    goals: {},
    places: {},
  };
  screens.set(key, screen);
  describe(scope);
  screen.controller = new AbortController();
  // Subagents changed unseen while the page was away.
  reload(screen);
  // Reloading the page keeps its view. The view chosen last on this agent's page wins otherwise.
  screen.view = history.state?.subagentsView || screen.view;
  keepView();
  render();
  return restore(screen.places[screen.view]);
}

/** Leaves the page, keeping its place and the rows it listed for a return. */
export function closeSubagents() {
  if (!screen) return;
  screen.places[screen.view] = place();
  screen.opened = null;
  screen.controller.abort();
  screen.pages.trim();
  for (const goal of Object.values(screen.goals)) goal.trim();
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
    for (const pages of [saved.pages, ...Object.values(saved.goals)]) {
      const agent = pages.agents.get(id);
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
  const tabs = node('div', 'subagents-tabs');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', 'Subagents');
  const panels = {};
  for (const view of Object.keys(views)) {
    const tab = node('button', 'subagents-tab', labels[view]);
    tab.type = 'button';
    tab.id = `subagents-${view}`;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', `subagents-${view}-panel`);
    tab.onclick = () => choose(view);
    tabs.append(tab);
    const panel = node('div', 'subagents-panel');
    panel.id = `subagents-${view}-panel`;
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', tab.id);
    panel.tab = tab;
    panel.list = node('ul', 'trace-agent-list subagents-list');
    panel.list.setAttribute('aria-label', `${labels[view]} subagents`);
    panel.list.addEventListener('click', (event) => {
      const agent = event.target.closest('a[data-agent]')?.dataset.agent;
      if (agent && screen) screen.opened = agent;
    });
    panel.empty = node('p', 'subagents-empty');
    panel.failure = node('div', 'view-notice subagents-failure');
    panel.failure.setAttribute('role', 'alert');
    const retry = node('button', '', 'Retry');
    retry.type = 'button';
    retry.onclick = () => retryView(view);
    panel.failure.append(node('span', '', 'Could not load subagents.'), retry);
    // Disabled only for assistive technology, so a key that pressed it keeps its focus.
    panel.more = node('button', 'load-more', 'Load more');
    panel.more.type = 'button';
    panel.more.onclick = () => void load(view);
    panel.append(panel.list, panel.empty, panel.failure, panel.more);
    panels[view] = panel;
  }
  tabs.addEventListener('keydown', (event) => {
    const order = Object.keys(views);
    const index = order.indexOf(screen?.view);
    const view = {
      ArrowLeft: order.at(index - 1),
      ArrowRight: order[(index + 1) % order.length],
      Home: order[0],
      End: order.at(-1),
    }[event.key];
    if (!view) return;
    event.preventDefault();
    choose(view);
    panels[view].tab.focus();
  });
  const bar = node('div', 'subagents-bar');
  const controls = node('div', 'subagents-controls');
  controls.append(tabs, all);
  bar.append(scope, controls);
  container.append(bar, ...Object.values(panels));
  return { panels, scope, all };
}

/**
 * Says which call a scoped page lists the subagents of, as its row in Trace does. A call that
 * isn't known here is named by its ID.
 */
function describe(scope) {
  const line = elements.scope;
  line.hidden = elements.all.hidden = !scope;
  if (!scope) return;
  elements.all.href = subagentsPath(screen.id);
  line.lead.textContent = scope.name ? 'Created by' : 'Created by call';
  line.name.textContent = scope.name || scope.call;
  line.summary.textContent = scope.name ? scope.summary : '';
  line.summary.hidden = !line.summary.textContent;
  line.title = line.textContent.replaceAll(/\s+/g, ' ').trim();
}

function choose(view) {
  if (!screen || screen.view === view) return;
  screen.places[screen.view] = place();
  screen.view = view;
  keepView();
  render();
  restore(screen.places[view]);
}

/** The view shown is kept in its history entry, so a reload shows it again. */
function keepView() {
  if (history.state?.subagentsView !== screen.view)
    history.replaceState({ ...history.state, subagentsView: screen.view }, '');
}

function link(id) {
  return elements.panels[screen.view].list.querySelector(`a[data-agent="${id}"]`);
}

/** Where the reader is in the view: a row on screen, or the one last opened, and its offset. */
function place() {
  const { scrollArea } = elements.app;
  const list = elements.panels[screen.view].list;
  const row =
    (screen.opened && link(screen.opened)?.parentElement) ||
    visibleRows(list, scrollArea).find(({ top }) => top >= scrollArea.getBoundingClientRect().top)
      ?.element;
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
  const list = elements.panels[screen.view].list;
  const row = saved?.row && list.querySelector(`li[data-id="${saved.row}"]`);
  if (row)
    scrollArea.scrollTop +=
      row.getBoundingClientRect().top - scrollArea.getBoundingClientRect().top - saved.offset;
  const focus = saved?.focus && link(saved.focus);
  if (saved) saved.focus = null;
  focus?.focus({ preventScroll: true });
  return !!focus;
}

/**
 * Loads a view's next page, and the first of the next state when that one completes. After a
 * reload it reads on until it reaches as far as the view had.
 */
async function load(view) {
  const current = screen;
  if (!current || current.loading[view]) return;
  const { app } = elements;
  const { pages, reads } = current;
  current.loading[view] = true;
  current.failed[view] = false;
  const slow = setTimeout(() => {
    current.slow[view] = true;
    if (screen === current) render();
  }, 1000);
  if (screen === current) render();
  const signal = AbortSignal.any([current.controller.signal, reads.signal]);
  try {
    let request;
    while ((request = pages.next(view))) {
      const page = await app.read(request.path, signal);
      if (signal.aborted) return;
      pages.page(request.state, page.data, page.revision);
      follow(current);
      const goal = current.goals[view];
      if (page.data.next && (!goal || pages.reaches(goal, view))) break;
    }
  } catch {
    if (!signal.aborted) current.failed[view] = true;
  } finally {
    clearTimeout(slow);
    // A reload has its own reads.
    if (pages === current.pages) current.loading[view] = current.slow[view] = false;
    if (screen === current) render();
  }
}

/** A failed read is tried again, and a refused subscription starts the pages again. */
function retryView(view) {
  if (!screen) return;
  if (!screen.stream?.refused) return void load(view);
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
      else current.failed[current.view] = next.refused = true;
      if (screen === current) render();
    },
  });
}

/**
 * Starts the page's pages again. Each view is read as far as it went, while the rows it listed
 * stay on screen, and a view that hasn't got that far again keeps its goal.
 */
function reload(current) {
  const { pages, goals } = current;
  for (const view of Object.keys(views))
    if (pages?.started(view) && (!goals[view] || pages.reaches(goals[view], view)))
      goals[view] = pages;
  current.reads?.abort();
  current.reads = new AbortController();
  current.stream?.controller.abort();
  current.stream = null;
  current.pages = new ChildPages(current.id, current.call, elements.app.deleted);
  current.loading = {};
  current.failed = {};
  current.slow = {};
}

function render() {
  const { panels } = elements;
  for (const [view, panel] of Object.entries(panels)) {
    const selected = view === screen.view;
    panel.hidden = !selected;
    panel.tab.setAttribute('aria-selected', String(selected));
    panel.tab.tabIndex = selected ? 0 : -1;
  }
  const view = screen.view;
  const panel = panels[view];
  const pages = screen.pages;
  // The page is shared, so another page's rows go first.
  if (panel.screen !== screen.key) {
    panel.screen = screen.key;
    panel.list.replaceChildren();
  }
  const next = pages.next(view);
  const loading = !!screen.loading[view];
  const failed = !!screen.failed[view];
  if (screen.goals[view] && pages.reaches(screen.goals[view], view)) delete screen.goals[view];
  const goal = screen.goals[view];
  // While the pages are read again, the rows they listed stay as they were.
  const rows = (goal || pages).rows(view);
  // Nothing to show yet, or every row loaded has moved on: read further.
  if (!loading && !failed && next && (goal || !rows.length)) return void load(view);
  draw(panel, rows);
  const listed = panel.list.childElementCount > 0;
  panel.list.hidden = !listed;
  panel.list.setAttribute('aria-busy', String(loading));
  const text = listed || failed ? '' : next ? (screen.slow[view] ? 'Loading…' : '') : empty[view];
  if (panel.empty.textContent !== text) panel.empty.textContent = text;
  panel.empty.hidden = !text;
  panel.failure.hidden = !failed;
  panel.more.hidden = failed || !listed || !next;
  panel.more.setAttribute('aria-disabled', String(loading));
}

/** Draws the rows, keeping those on screen in place and focus where it was. */
function draw(panel, rows) {
  const { app } = elements;
  // At the top, new agents come into view rather than push the list down.
  const anchors = app.scrollArea.scrollTop > 0 ? visibleRows(panel.list, app.scrollArea) : [];
  const active = panel.contains(document.activeElement) ? document.activeElement : null;
  const index = active ? [...panel.list.children].indexOf(active.closest('li')) : -1;
  const before = panel.list.childElementCount;
  renderAgentLinks(panel.list, rows, app.title, app.roleTitle);
  holdPlace(anchors, app.scrollArea);
  if (active) keepFocus(panel, active, index, before);
}

/**
 * Moving a row drops its focus, so it is given back. A row that leaves the view passes focus to
 * the row now in its place, and Load more once it hides to the first row it loaded.
 */
function keepFocus(panel, active, index, before) {
  if (active.isConnected && active.getClientRects().length) {
    if (document.activeElement !== active) active.focus({ preventScroll: true });
    return;
  }
  const links = panel.list.querySelectorAll('a');
  const next =
    index >= 0
      ? links[Math.min(index, links.length - 1)]
      : !panel.failure.hidden
        ? panel.failure.querySelector('button')
        : !panel.more.hidden
          ? panel.more
          : links[Math.min(before, links.length - 1)];
  (next || panel.tab).focus({ preventScroll: true });
}

/** The rows on screen and where they are, found by halving since rows stack in order. */
function visibleRows(list, scrollArea) {
  const rows = list.children;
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
  for (const { element, top } of anchors) {
    if (!element.isConnected) continue;
    const shift = Math.round(element.getBoundingClientRect().top - top);
    shifts.set(shift, (shifts.get(shift) || 0) + 1);
  }
  let shift = 0;
  let count = 0;
  for (const [value, times] of shifts) if (times > count) [shift, count] = [value, times];
  if (shift) scrollArea.scrollTop += shift;
}
