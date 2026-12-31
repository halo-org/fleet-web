import { attachmentTitle } from './uploads.js';
import { Attachments } from './attachments.js';
import {
  Resume,
  StalledSearch,
  isStalled,
  needsAttention,
  stallNotice,
  stalledRoots,
} from './stalled.js';
import { composerAction, prepareDelivery } from './composer.js';
import { Connectivity } from './connectivity.js';
import { AgentDeletion, deletionError, deletionText } from './deletion.js';
import { enableDeliveryChoice } from './delivery.js';
import { enableMenu } from './menu.js';
import { collapse, enter, glide, leave, removeClosed, slide } from './motion.js';
import { dismissNotifications, enableNotifications } from './notifications.js';
import { request, prepareWrite, write, subscribe, newId } from './api.js';
import { AgentList, Conversation, compare, minimum } from './state.js';
import {
  QueueChanges,
  canStashMessage,
  editedContent,
  fromTask,
  messageText,
  readStash,
  unsupported,
} from './queue.js';
import { QueueView } from './queue-view.js';
import { RolePicker } from './roles.js';
import { closeProviders, openProviders } from './connections.js';
import { providerRoute } from './providers.js';
import { closeSkills, openSkills } from './skill-view.js';
import {
  closeSubagents,
  forgetSubagents,
  openSubagents,
  refreshSubagents,
  subagentSummary,
} from './subagent-view.js';
import { hasSubagents, subagentsRoute } from './subagents.js';
import { listSkills, skillRoute } from './skills.js';
import { hasUsage } from './usage.js';
import { closeUsage, openUsage } from './usage-view.js';
import { RoleEdit, roleLoadError } from './role-editor.js';
import { providerTools } from './role-tools.js';
import {
  renderRole,
  renderRoleDelete,
  renderRoleEditor,
  renderRoleError,
  renderRoleList,
} from './role-view.js';
import {
  distanceFromEnd,
  followPosition,
  glideDuration,
  glideTop,
  switchedPosition,
} from './scroll.js';
import { enableSheets } from './sheet.js';
import { enableSidebarSwipe } from './sidebar.js';
import { TitleEdit, agentTitle, initialTitle, newestMetadata } from './titles.js';
import { backgroundCalls, callName, toolLabel, traceRows } from './trace.js';
import { renderTrace } from './trace-render.js';
import { renderBackground } from './background.js';
import {
  node,
  focusQuietly,
  icon,
  populateIcons,
  renderEvents,
  renderPreview,
  renderPending,
  isAttachment,
  renderAgentList,
  renderConfirmation,
  pauseMedia,
  isOpen,
} from './render.js';

const $ = (id) => document.getElementById(id);
const mobile = matchMedia('(max-width: 760px)');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const scrollArea = $('scroll-area');
let following = true;
// The reader scrolled back from the end, or was placed there, rather than following stopping.
let scrolledBack = false;
let seekingEnd = false;
let lastScrollTop = 0;
// Where the view was last placed for the reader, so that scroll isn't taken as theirs.
let placedTop = null;
// A scroll under way toward a place that may still move.
let gliding = null;
let list = new AgentList();
// The last collection revision applied. A rebuilt list resumes from it to learn of deletions.
let listRevision;
let listController;
let listStatus = 'connecting';
let viewError = null;
let settledNext;
// Whether every page of unsettled agents has arrived, so an empty Ready list means none.
let listComplete = false;
let settledLoaded = false;
let settledLoading = false;
let focused = null;
const bookmarks = new Map();
// Subagents left through the header's Subagents link, which takes focus again on their return.
const leftForSubagents = new Set();
// Agents known outside the agent list, such as the open subagent's parent once it has been read.
const agentsKnown = new Map();
let roleView = null;
let providerPage = null;
let skillPage = null;
let usagePage = null;
// The agent whose Subagents page is open.
let subagentsPage = null;
// A call's Subagents page whose header was followed back to the call.
let returnToCall = null;
let trace = false;
let sending = false;
const interrupting = new Set();
const stoppingBackground = new Set();
const resumes = new Map();
let inboxWriting = false;
let agentDeletion = null;
const deletions = new Map();
let titleEdit = null;
let frame;
let eventsChanged = false;
let pendingWrite = readLocal('pending-write', null);
// The docked sidebar stays hidden across visits. The drawer on small screens always starts closed.
let sidebarCollapsed = readLocal('sidebar-collapsed', false);
// Which agents the sidebar lists: those ready for the reader, or one of the groups kept out of
// the way at its foot. It starts with the ready ones on every visit.
let sidebarView = 'pending';
const views = { busy: 'Working', snoozed: 'Snoozed', settled: 'Settled' };
const drafts = readLocal('drafts', {});
const roleDrafts = Object.assign(Object.create(null), readLocal('role-drafts', {}));
const inboxMenu = enableMenu({
  button: $('inbox-button'),
  menu: $('inbox-menu'),
  available: canOpenMenu,
});
const connectivity = new Connectivity(renderStatus);
const attachments = new Attachments($('attachments'), draftKey, renderHeader, toast, (id) =>
  pendingWrite && JSON.parse(pendingWrite.fingerprint).images?.some((image) => image.blob_id === id),
);
const rolePicker = new RolePicker($('role-picker'), readLocal('role', ''), renderHeader);
// Changes outlive a visit, so that they reach Fleet in order.
const queues = new Map();
// Keep the edit and its uploads through navigation and subscription resets.
const messageEdits = new Map();
const queueView = new QueueView($('queued-messages'), {
  edit: (message) => startEdit('messages', message),
  remove: (id) => changeQueue('messages', 'remove', id),
  move: (id, before) => changeQueue('messages', 'move', id, before),
  transfer: (id) => {
    const message = focused.log.messages.get(id);
    if (canStash() && message && canStashMessage(message)) changeQueue('messages', 'transfer', id);
  },
  leave: () => $('composer').focus({ preventScroll: true }),
});
const stashView = new QueueView($('stashed-messages'), {
  edit: (message) => startEdit('stash', message),
  remove: (id) => changeQueue('stash', 'remove', id),
  transfer: (id, mode) => changeQueue('stash', 'transfer', id, mode),
  leave: () => $('stash-dialog').close(),
});
const delivery = enableDeliveryChoice({
  button: $('send'),
  shortcut: $('delivery-options'),
  menu: $('delivery'),
  composer: $('composer'),
  available: () => $('send').classList.contains('has-options'),
});

function readLocal(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(`fleet.${key}`)) ?? fallback;
  } catch {
    return fallback;
  }
}

function saveLocal(key, value) {
  try {
    localStorage.setItem(`fleet.${key}`, JSON.stringify(value));
  } catch {
    /* Storage may be unavailable. */
  }
}

function roleTitle(name) {
  return rolePicker.roleTitle(name);
}

// Conversations and the Subagents page name roles too, so they are drawn again once their titles
// are known.
function showRoleTitles() {
  renderSidebar();
  scheduleRender(false);
  refreshSubagents();
}

function title(agent) {
  const metadata = agent.id === focused?.id ? newestMetadata(agent, focused.log.metadata) : agent;
  return agentTitle(metadata, roleTitle(metadata.role));
}
function isSubagent() {
  return !!(focused?.log.metadata?.parent || (focused && list.parent(focused.id)));
}

/** An agent's summary: a root's from the agent list, or a subagent's as its page listed it. */
function summaryOf(id) {
  return list.agents.get(id) || subagentSummary(id);
}

function canStash() {
  return !!focused?.ready && !!focused.stashSupported && !isSubagent();
}

function activeEdit() {
  const edit = messageEdits.get(focused?.id);
  return edit && (trace || !edit.task) ? edit : null;
}

function draftKey() {
  return activeEdit() || focused?.id || 'new';
}
function updateJump() {
  $('jump-latest').hidden = !focused || distanceFromEnd(scrollArea) < 80;
}

function newestResponseTop() {
  if (trace) return undefined;
  const last = $('events').lastElementChild;
  const response =
    $('preview').firstElementChild || (last?.matches('.message.assistant') ? last : null);
  if (!response) return undefined;
  const offset = response.getBoundingClientRect().top - scrollArea.getBoundingClientRect().top;
  return Math.round(scrollArea.scrollTop + offset - 16);
}

const endTop = () => scrollArea.scrollHeight - scrollArea.clientHeight;

function stopGlide() {
  cancelAnimationFrame(gliding?.frame);
  gliding = null;
}

/**
 * Scrolls to `target()` in a fixed time. The target is asked for on every frame, so the end
 * of a reply that is still streaming is reached however fast it grows. A glide already under
 * way takes a new target and keeps its time. Scrolling it did not make, by the reader or by
 * focus moving, ends it and leaves the view to them.
 */
function glideTo(target) {
  if (reducedMotion.matches) {
    stopGlide();
    return scrollArea.scrollTo({ top: target(), behavior: 'instant' });
  }
  if (gliding) return void (gliding.target = target);
  const step = (now) => {
    if (Math.abs(scrollArea.scrollTop - gliding.top) > 1) {
      stopGlide();
      following = seekingEnd = false;
      scrolledBack = true;
      return updateJump();
    }
    gliding.start ??= now;
    const done = reducedMotion.matches || now - gliding.start >= glideDuration;
    const to = gliding.target();
    scrollArea.scrollTop = done ? to : glideTop(gliding.from, to, now - gliding.start);
    gliding.top = lastScrollTop = scrollArea.scrollTop;
    if (done) {
      stopGlide();
      return updateJump();
    }
    gliding.frame = requestAnimationFrame(step);
  };
  const from = scrollArea.scrollTop;
  gliding = { target, from, top: from, frame: requestAnimationFrame(step) };
}

/** Keeps new content in view until a response fills the screen, then lets it be read. */
function keepFollowing() {
  if (!focused || !following) return;
  const { top, follow, smooth } = followPosition({
    scrollTop: scrollArea.scrollTop,
    scrollHeight: scrollArea.scrollHeight,
    clientHeight: scrollArea.clientHeight,
    responseTop: seekingEnd ? undefined : newestResponseTop(),
  });
  following = follow;
  // A large step glides, and a glide under way goes on to wherever following now leads.
  if (gliding || (smooth && !reducedMotion.matches)) glideTo(follow ? endTop : () => top);
  else if (Math.abs(top - scrollArea.scrollTop) >= 1)
    scrollArea.scrollTo({ top, behavior: 'instant' });
  lastScrollTop = scrollArea.scrollTop;
  updateJump();
}

/** The keyboard and composer resize the view; stay pinned to the end without motion. */
function keepPinned() {
  if (!focused || !following || gliding) return;
  scrollArea.scrollTo({ top: scrollArea.scrollHeight, behavior: 'instant' });
  lastScrollTop = scrollArea.scrollTop;
  updateJump();
}

function toLatest(smooth = false) {
  following = true;
  scrolledBack = false;
  seekingEnd = true;
  placedTop = null;
  if (smooth) glideTo(endTop);
  else {
    stopGlide();
    scrollArea.scrollTo({ top: scrollArea.scrollHeight, behavior: 'instant' });
  }
  lastScrollTop = scrollArea.scrollTop;
  updateJump();
}

/** A short message. One about an agent leaves with it when the agent is deleted. */
function toast(message, action, agent) {
  const element = node('div', 'toast');
  if (agent) element.dataset.agent = agent;
  element.append(node('span', '', message));
  if (action) {
    const button = node('button', 'toast-action', action.label);
    button.type = 'button';
    button.onclick = () => {
      action.run();
      element.remove();
    };
    element.append(button);
  }
  const dismiss = node('button', 'toast-dismiss');
  dismiss.type = 'button';
  dismiss.setAttribute('aria-label', 'Dismiss notification');
  dismiss.append(icon('close'));
  dismiss.onclick = () => leave(element);
  element.append(dismiss);
  const target = $('stash-dialog').open ? $('stash-notices') : $('toasts');
  target.replaceChildren(element);
  setTimeout(() => leave(element), action ? 12_000 : 6500);
}

function showError(message, retry) {
  viewError = message ? { message, retry } : null;
  renderStatus();
}

function reconnect() {
  void connectList();
  if (focused && !focused.ready) void openAgent(focused.id, focused.targetCall);
}

/** Connection problems stay quiet until they last. Errors that need the user show at once. */
function viewStatus(stage) {
  if (viewError)
    return { tone: 'error', text: viewError.message, action: viewError.retry && 'Retry' };
  if (focused?.slow && !focused.ready && stage !== 'lost' && stage !== 'offline')
    return { tone: 'quiet', text: 'Loading…' };
  const text = connectivity.problem;
  if (!text) return null;
  const action = stage === 'lost' && listStatus !== 'live' ? 'Retry now' : undefined;
  return { tone: stage === 'slow' ? 'quiet' : 'alert', text, action, problem: true };
}

function renderStatus() {
  const stage = connectivity.stage;
  $('connection-detail').hidden = !connectivity.problem || stage === 'offline';
  const container = $('view-status');
  const hadFocus = container.contains(document.activeElement);
  renderViewStatus(container, viewStatus(stage), stage);
  // Keep keyboard focus nearby when the button it was on goes away.
  if (hadFocus && !container.contains(document.activeElement))
    (
      container.querySelector('button') ||
      (container.closest('#sidebar') && $('close-sidebar')) ||
      ($('header-title').hidden
        ? [$('header-roles'), $('header-providers'), $('header-skills')].find(
            (link) => !link.hidden,
          )
        : $('header-title'))
    ).focus({ preventScroll: true });
}

/** The open drawer covers the main view, so the status moves into it until it closes. */
function placeStatus(inDrawer) {
  const container = $('view-status');
  const hadFocus = container.contains(document.activeElement);
  if (inDrawer) $('sidebar-header').after(container);
  else $('scroll-area').before(container);
  if (hadFocus) container.querySelector('button')?.focus({ preventScroll: true });
}

function renderViewStatus(container, status, stage) {
  if (!status) {
    // After a reported connection problem, say once that it is over.
    if (container.problem && stage === 'live') {
      container.problem = false;
      container.replaceChildren(node('span', 'sr-only', 'Reconnected'));
    } else if (container.signature) container.replaceChildren();
    container.signature = undefined;
    return;
  }
  const signature = JSON.stringify(status);
  if (container.signature === signature) return;
  container.signature = signature;
  container.problem = !!status.problem;
  const pill = node('div', 'status-pill');
  pill.dataset.tone = status.tone;
  pill.append(
    node('span', status.tone === 'quiet' ? 'spinner' : 'status-dot'),
    node('span', 'status-text', status.text),
  );
  if (status.action) {
    const button = node('button', 'status-action', status.action);
    button.type = 'button';
    button.onclick = () => (viewError ? viewError.retry() : reconnect());
    pill.append(button);
  }
  container.replaceChildren(pill);
}

function updateConnection() {
  connectivity.set(
    listStatus === 'live' &&
      (!focused?.ready || focused.status === 'live') &&
      (!subagentsPage?.status || subagentsPage.status === 'live'),
  );
  renderStatus();
}

/** The root agent of the open view, once its chain of parents is known. */
function focusedRoot() {
  return (focused.root ||= list.root(focused.id));
}

/**
 * What an empty Ready list says. It says nothing beside pinned agents or until it is known
 * which agents there are, so it never reads as an all-clear while something may be missing.
 */
function readyEmptyText(none, pinned) {
  if (pinned || !listComplete || (none && !settledLoaded)) return '';
  return none ? 'No agents yet' : 'Nothing waiting for you';
}

function renderSidebar() {
  const none = !list.agents.values().some((agent) => !agent.parent);
  const stalled = stalledRoots(list.agents.values(), focused?.stallShown ? focusedRoot() : null);
  const active = document.activeElement?.closest('.agent-row');
  const pinned = list.pinned();
  // An agent's Subagents page belongs to it.
  const open = focused?.id ?? subagentsPage?.id;
  $('pinned').hidden = !pinned.length || sidebarView !== 'pending';
  renderAgentList($('list-pinned'), pinned, open, title, roleTitle, stalled);
  for (const inbox of ['pending', 'busy', 'snoozed', 'settled']) {
    const agents = list.section(inbox, stalled);
    const empty =
      inbox === 'pending'
        ? readyEmptyText(none, pinned.length > 0)
        : inbox === 'settled' && settledLoading
          ? 'Loading…'
          : `No ${views[inbox].toLowerCase()} agents`;
    renderAgentList($(`list-${inbox}`), agents, open, title, roleTitle, stalled, empty);
    $(`list-${inbox}`).hidden = inbox !== sidebarView;
    if (inbox === 'busy' || inbox === 'snoozed') $(`count-${inbox}`).textContent = agents.length;
  }
  for (const button of $('agent-shelf').children)
    button.setAttribute('aria-pressed', String(button.dataset.view === sidebarView));
  // A row that moved to a list that is not showing takes focus to the way to that list.
  if (active && !active.isConnected) {
    const row = $('agent-lists').querySelector(`.agent-row[data-id="${active.dataset.id}"]`);
    const away = row?.closest('[hidden]');
    const way = $('agent-shelf').querySelector(`[data-view="${row?.parentElement.id.slice(5)}"]`);
    const shown = $('agent-shelf').querySelector('[aria-pressed="true"]');
    (away ? way || shown : row)?.focus({ preventScroll: true });
  }
  document.body.classList.toggle('agents-stalled', stalled.size > 0);
  $('open-sidebar').setAttribute(
    'aria-label',
    stalled.size ? `Open sidebar, ${stalled.size} stalled` : 'Open sidebar',
  );
  $('more-settled').hidden = !settledNext || sidebarView !== 'settled';
  $('more-settled').disabled = settledLoading;
  renderHeader();
}

/** Lists the ready agents, or one of the groups at the foot of the sidebar in their place. */
function showAgents(view) {
  sidebarView = view;
  $('agent-lists').scrollTop = 0;
  // Showing the list loads its first page. Only Load more asks for the next.
  if (view === 'settled' && !settledLoaded) void loadSettled();
  renderSidebar();
}

/** Renaming needs only the agent itself. Its other actions wait for its place in the list. */
function canOpenMenu() {
  const known = !!list.agents.get(focused?.id) || !!focused?.log.metadata;
  return known && !isSubagent() && !inboxWriting;
}

/**
 * Subagents are never removed alone, so once one is found, or a call counts one, the agent keeps
 * the way to them.
 */
function listsSubagents() {
  if (!focused) return false;
  focused.subagentsFound = hasSubagents(focused.subagentsFound, focused.log.subagents);
  return focused.subagentsFound;
}

/**
 * The header's menu button for a root agent, labeled with its inbox state. A settled agent
 * opened by its address is not in the list until Settled is opened, so its state is not known.
 */
function renderInboxStatus(summary, known) {
  const button = $('inbox-button');
  button.hidden = !summary && !known;
  if (button.hidden) return inboxMenu.close();
  const inbox = summary?.inbox || '';
  let label = '';
  for (const option of $('inbox-label').children) {
    const current = option.dataset.status === inbox;
    option.classList.toggle('current', current);
    if (current) label = option.textContent;
  }
  const until =
    inbox === 'snoozed' &&
    new Date(summary.until).toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  const pinned = !!summary && newestMetadata(summary, focused.log.metadata).pinned != null;
  $('inbox-dot').className = `state-dot ${inbox}`;
  $('inbox-dot').hidden = !summary;
  button.setAttribute(
    'aria-label',
    `${until ? `${label} until ${until}` : label}${pinned ? ', pinned' : ''}`,
  );
  button.title = until ? `Until ${until}` : summary ? 'Change status' : 'Agent actions';
  $('inbox-until').textContent = until ? `Until ${until}` : '';
  $('inbox-until').hidden = !until;
  const active = document.activeElement;
  const subagents = listsSubagents();
  $('open-subagents').hidden = !subagents;
  $('open-subagents').href = `#agent/${focused.id}/subagents`;
  $('subagents-separator').hidden = !subagents;
  $('rename').hidden = !focused.log.metadata;
  $('pin').textContent = pinned ? 'Unpin' : 'Pin';
  $('pin').hidden = !summary || inbox === 'settled';
  $('delete-agent').hidden = $('delete-separator').hidden = !summary;
  $('stop-background').hidden =
    !summary ||
    !hasBackgroundWork() ||
    focused.log.activity.interrupt_includes_async_tool_calls ||
    stoppingBackground.has(focused.id);
  $('inbox-actions').hidden = !summary || inbox === 'busy';
  const leading = !$('rename').hidden || !$('pin').hidden;
  $('pin-separator').hidden = !leading || $('inbox-actions').hidden;
  $('stop-separator').hidden =
    $('stop-background').hidden || (!leading && $('inbox-actions').hidden);
  $('inbox-restore').textContent = inbox === 'snoozed' ? 'Wake now' : 'Restore';
  for (const item of document.querySelectorAll('[data-inbox]'))
    item.hidden = item.dataset.inbox === inbox;
  if ($('inbox-menu').contains(active) && active.closest('[hidden]')) {
    inboxMenu.close();
    $('inbox-button').focus({ preventScroll: true });
  }
}

function renderRoleLink(link, role) {
  const text = role ? roleTitle(role) : '';
  link.hidden = !role;
  if (link.textContent !== text) link.textContent = text;
  if (role) link.href = `#roles/${encodeURIComponent(role)}`;
}

function renderHeader() {
  const summary = focused && summaryOf(focused.id);
  const known = !!focused?.log.metadata;
  const parent = focused?.log.metadata?.parent || summary?.parent;
  // The Subagents page sits below its agent as a subagent does below its parent.
  const above = parent || subagentsPage;
  $('header-parent').hidden = !above;
  $('header-parent').parentElement.classList.toggle('inspecting', !!above);
  if (parent) {
    const name = title(
      parentAgent(focused, parent.agent) || { id: parent.agent, role: 'Parent agent' },
    );
    $('header-parent').href = `#agent/${parent.agent}?call=${encodeURIComponent(parent.call)}`;
    $('header-parent-name').textContent = name;
    $('header-parent').title = `Back to the creating call in ${name}`;
    $('header-parent').setAttribute('aria-label', `Back to ${name}'s trace`);
  } else if (subagentsPage) {
    const { id, call } = subagentsPage;
    const name = title(newestMetadata(summaryOf(id), agentsKnown.get(id)) || { id, role: 'Agent' });
    // A page of one call's subagents leads back to that call.
    $('header-parent').href =
      call === null ? `#agent/${id}` : `#agent/${id}?call=${encodeURIComponent(call)}`;
    $('header-parent-name').textContent = name;
    $('header-parent').title =
      call === null ? `Back to ${name}` : `Back to the creating call in ${name}`;
    $('header-parent').setAttribute(
      'aria-label',
      call === null ? `Back to ${name}` : `Back to ${name}'s trace`,
    );
  }
  // The composer keeps its place while a conversation loads. Until Fleet says whether the
  // agent takes messages, it can't be used; after that, sending waits until it is ready.
  $('composer-form').hidden = !!parent;
  $('composer-form').inert = !!focused && !known && !summary;
  $('main').classList.toggle('inspecting', !!above);
  $('header-title').textContent = focused
    ? title(summary || focused.log.metadata || { id: focused.id, role: 'Agent' })
    : subagentsPage
      ? 'Subagents'
      : roleView?.title ||
        providerPage?.title ||
        skillPage?.title ||
        usagePage?.title ||
        'New agent';
  document.title =
    focused || subagentsPage || roleView || providerPage || skillPage || usagePage
      ? `${$('header-title').textContent} · Fleet`
      : 'Fleet';
  $('header-title').title = $('header-title').textContent;
  $('header-title').hidden =
    (!!roleView && roleView.page !== 'list') || !!providerPage?.back || !!skillPage?.back;
  $('header-roles').hidden = !roleView || roleView.page === 'list';
  $('header-providers').hidden = !providerPage?.back;
  $('edit-provider').hidden = !providerPage?.edit;
  if (providerPage?.edit) $('edit-provider').href = providerPage.edit;
  $('upgrade-plugin').hidden = !providerPage?.upgrade;
  if (providerPage?.upgrade) $('upgrade-plugin').href = providerPage.upgrade;
  $('new-role').hidden = roleView?.page !== 'list' && !roleView?.missing;
  $('edit-role').hidden = roleView?.page !== 'role' || !!roleView.missing;
  if (roleView?.page === 'role')
    $('edit-role').href = `#roles/${encodeURIComponent(roleView.name)}/edit`;
  $('header-skills').hidden = !skillPage?.back;
  if (skillPage?.back) {
    $('header-skills').href = skillPage.back.href;
    $('header-skills-name').textContent = skillPage.back.label;
  }
  $('new-skill').hidden = !skillPage?.add;
  $('edit-skill').hidden = !skillPage?.edit;
  if (skillPage?.edit) $('edit-skill').href = skillPage.edit;
  $('refresh-usage').hidden = !usagePage;
  if (agentDeletion && summary && focused.id === agentDeletion.deletion.id)
    agentDeletion.confirmation.describe(deletionText(isWorking(focused, summary)));
  $('trace').hidden = !known;
  $('trace').setAttribute('aria-pressed', String(trace));
  renderInboxStatus(parent ? null : summary, known && !parent);
  // A subagent has no status menu, so the way to its own subagents is in the header.
  $('header-subagents').hidden = !parent || !listsSubagents();
  if (parent) $('header-subagents').href = `#agent/${focused.id}/subagents`;
  if (focused?.focusSubagents && !$('header-subagents').hidden) {
    focused.focusSubagents = false;
    $('header-subagents').focus({ preventScroll: true });
  }
  const role = focused?.log.metadata?.role || summary?.role;
  renderRoleLink($('composer-role'), parent ? '' : role);
  renderRoleLink($('subagent-role'), parent ? role : '');
  $('role-picker').inert = sending;
  $('conversation').classList.toggle('trace-view', trace);
  const edit = activeEdit();
  $('message-edit').hidden = !edit;
  $('cancel-edit').hidden = !edit;
  $('cancel-edit').disabled = !!edit?.saving;
  $('composer').readOnly = !!edit?.saving || !!edit?.uncertain;
  if (edit) {
    $('edit-label').textContent =
      edit.resource === 'stash' ? 'Editing stashed message' : 'Editing queued message';
    $('edit-error').hidden = !edit.error;
    if ($('edit-error').textContent !== edit.error) $('edit-error').textContent = edit.error;
  }
  attachments.render();
  $('attach-media').disabled = sending || $('composer').readOnly;
  $('attachments').inert = $('attach-media').disabled;
  const working = canInterrupt();
  const action = composerAction({
    editing: !!edit,
    canStash: canStash(),
    text: $('composer').value,
    hasAttachments: attachments.entries().length > 0,
    canSend:
      !isSubagent() && !attachments.pending() && (focused ? focused.ready : !!rolePicker.name),
    canInterrupt: working,
    interruptPending:
      !!focused?.log.activity.interrupt_pending ||
      interrupting.has(focused?.id) ||
      stoppingBackground.has(focused?.id),
    sending: sending || !!edit?.saving,
  });
  const save = $('save-edit');
  save.hidden = !edit;
  save.disabled = !edit || action.disabled || (edit.resource === 'stash' && !canStash());
  if (edit) {
    const label = edit.saving ? 'Saving…' : edit.uncertain ? 'Retry' : edit.gone ? 'Save copy' : 'Save';
    if (save.textContent !== label) save.textContent = label;
  }
  const button = $('send');
  button.hidden = !!edit;
  button.type = action.type;
  button.title = action.label;
  button.setAttribute('aria-label', action.label);
  button.disabled = !!edit || action.disabled;
  button.classList.toggle('has-options', action.chooseDelivery);
  $('delivery-options').hidden = !action.chooseDelivery;
  if (action.chooseDelivery) {
    $('steer-label').textContent = working ? 'Steer' : 'Send';
    if (!working && document.activeElement === $('queue')) $('steer-label').parentElement.focus();
    $('queue').hidden = !working;
    $('stash').hidden = !canStash();
    button.title = 'Send message. Hold or press ↑ for delivery options.';
    button.setAttribute('aria-haspopup', 'menu');
    button.setAttribute('aria-keyshortcuts', 'ArrowUp Shift+F10');
    button.setAttribute('aria-expanded', String(!$('delivery').hidden));
  } else {
    delivery.close();
    button.removeAttribute('aria-haspopup');
    button.removeAttribute('aria-keyshortcuts');
    button.removeAttribute('aria-expanded');
  }
  if (!edit && button.dataset.icon !== action.icon) {
    button.dataset.icon = action.icon;
    button.replaceChildren(icon(action.icon));
  }
}

/** The elements that place events in the view. An open fold places them by its messages. */
function eventElements() {
  return [...$('events').children].flatMap((element) =>
    element.matches('.turn-fold[open]:not(.collapsing)')
      ? [...element.lastElementChild.children]
      : [element],
  );
}

function traceAnchor() {
  const bounds = scrollArea.getBoundingClientRect();
  return eventElements()
    .map((element) => ({
      element,
      top: element.getBoundingClientRect().top,
      bottom: element.getBoundingClientRect().bottom,
    }))
    .filter((anchor) => anchor.bottom > bounds.top && anchor.top < bounds.bottom);
}

function restoreTraceAnchor(anchors) {
  const anchor = anchors?.find(({ element }) => element.isConnected);
  if (!anchor) return false;
  scrollArea.scrollTop += anchor.element.getBoundingClientRect().top - anchor.top;
  return true;
}

/** Where the reader is: at the end, or at the event at the top of the screen. */
function readingPosition() {
  if (following) return { end: true };
  const top = scrollArea.getBoundingClientRect().top;
  const element = eventElements().find(
    (element) => element.dataset.cursor && element.getBoundingClientRect().bottom > top,
  );
  if (!element) return { top: scrollArea.scrollTop };
  return {
    key: element.dataset.key,
    cursor: element.dataset.cursor,
    offset: element.getBoundingClientRect().top - top,
  };
}

/**
 * Shows a reading position in the current view: its own row, or the first element from its
 * event on. When nothing here comes that late, the end is the closest place.
 */
function showPosition(position) {
  const elements = eventElements();
  const element =
    (position.key && elements.find((element) => element.dataset.key === position.key)) ||
    (position.cursor &&
      elements.find((element) => {
        const last = element.dataset.last || element.dataset.cursor;
        return last && compare(last, position.cursor) >= 0;
      }));
  if (position.end || (position.cursor && !element)) return toLatest();
  scrollArea.scrollTo({
    top: element
      ? scrollArea.scrollTop +
        element.getBoundingClientRect().top -
        scrollArea.getBoundingClientRect().top -
        position.offset
      : position.top || 0,
    behavior: 'instant',
  });
  placed();
}

/** After placing the view for the reader, who isn't following until they return to the end. */
function placed() {
  stopGlide();
  following = seekingEnd = false;
  scrolledBack = true;
  placedTop = lastScrollTop = scrollArea.scrollTop;
  updateJump();
}

/**
 * Switching between chat and trace keeps the same moment in view. Switching back without
 * scrolling returns to exactly where that view was.
 */
function toggleTrace() {
  queueView.cancelDrag();
  pauseMedia($('conversation'));
  const view = focused;
  if (view?.positioned) {
    const here = readingPosition();
    view.positions = { ...view.positions, [trace ? 'trace' : 'chat']: here };
    view.switched = switchedPosition(here, view.positions[trace ? 'chat' : 'trace'], !view.moved);
    view.moved = false;
  }
  trace = !trace;
  const edit = messageEdits.get(view?.id);
  if (edit?.task) {
    $('composer').value = trace ? edit.text : drafts[view.id] || '';
    renderHeader();
  }
  scheduleRender();
}

function rememberView() {
  if (!focused || focused.deleted) return;
  if (document.activeElement === $('header-subagents')) leftForSubagents.add(focused.id);
  else leftForSubagents.delete(focused.id);
  if (!focused.positioned) return;
  // A call left through its Subagents link takes focus again on the return.
  const subagents = document.activeElement?.closest('.trace-subagents');
  const row = subagents && $('events').contains(subagents) ? subagents.closest('.trace-row') : null;
  const element = row || traceAnchor()[0]?.element;
  bookmarks.set(focused.id, {
    trace,
    expanded: new Set(focused.traceExpanded),
    folds: new Set(focused.folds),
    oldest: focused.hasOlder ? focused.oldest : '0',
    end: following,
    top: scrollArea.scrollTop,
    focusSubagents: row?.row.call.id,
    anchor: element && {
      key: element.dataset.key,
      cursor: element.dataset.cursor,
      offset: element.getBoundingClientRect().top - scrollArea.getBoundingClientRect().top,
    },
  });
}

function restoreView(view) {
  const saved = view.restore;
  if (saved) {
    const rows = eventElements();
    const anchor = saved.anchor;
    const element =
      saved.call != null
        ? rows.find((row) => row.dataset.key === `tool:${saved.call}`)
        : rows.find(
            (row) =>
              anchor &&
              (trace || anchor.key
                ? row.dataset.key === anchor.key
                : row.dataset.cursor === anchor.cursor),
          ) ||
          // A message that has folded since is in its fold.
          (!trace &&
            anchor?.cursor &&
            rows.find(
              (row) =>
                row.dataset.last &&
                compare(row.dataset.cursor, anchor.cursor) <= 0 &&
                compare(row.dataset.last, anchor.cursor) >= 0,
            ));
    const top = element
      ? scrollArea.scrollTop +
        element.getBoundingClientRect().top -
        scrollArea.getBoundingClientRect().top -
        // Leave room for the connection status above the call.
        (saved.call != null
          ? parseFloat(getComputedStyle(scrollArea).getPropertyValue('--status-space'))
          : anchor.offset)
      : saved.top || 0;
    // A conversation left at its end returns to its end, including anything new.
    if (saved.end && saved.call == null) toLatest();
    else {
      scrollArea.scrollTo({ top, behavior: 'instant' });
      placed();
    }
    const focus =
      trace &&
      saved.focusSubagents != null &&
      rows
        .find((row) => row.dataset.key === `tool:${saved.focusSubagents}`)
        ?.querySelector('.trace-subagents');
    if (focus) focus.focus({ preventScroll: true });
    else if (saved.focusCall && element) element.firstElementChild.focus({ preventScroll: true });
  } else {
    toLatest();
  }
  if (!document.activeElement || document.activeElement === document.body)
    $('header-title').focus({ preventScroll: true });
}

function renderHistory(view) {
  if (trace) {
    view.traceRows = traceRows(
      view.events || [],
      view.log.tools.values(),
      view.log.preview,
      view.log.subagents,
      view.log.activity,
    );
    renderTrace($('events'), view.traceRows, view.traceExpanded, view.id);
  } else {
    // A message that takes the place of its preview or pending bubble must not arrive twice.
    const live =
      view.positioned &&
      !$('preview').childElementCount &&
      !$('pending-messages').childElementCount;
    const from = view.log.ranges.length ? minimum(view.log.ranges.map((range) => range.from)) : '0';
    return renderEvents($('events'), view.events || [], view.folds, {
      from,
      live,
      reading,
      preview: $('preview'),
    });
  }
}

/** Whether the reader, scrolled back from the end, has some of `bounds` in view. */
function reading(bounds) {
  if (following || !scrolledBack) return false;
  const view = scrollArea.getBoundingClientRect();
  return bounds.bottom > view.top + 24 && bounds.top < view.bottom - 24;
}

/**
 * Closes folds that formed around messages on screen. The last one keeps its end in place, so
 * a final reply stays where it was read, unless the reader is above it.
 */
function settleFolds(formed) {
  const last = formed.at(-1);
  if (!last) return;
  const view = scrollArea.getBoundingClientRect();
  const holdEnd = following || last.top < view.top;
  let shrink = 0;
  let clock = null;
  for (const { element, top, bottom } of formed) {
    if (element.open) continue;
    const height = holdEnd ? bottom - Math.max(top, view.top) : Math.min(bottom, view.bottom) - top;
    const by = collapse(element, height, holdEnd);
    if (by) clock ??= element.getAnimations()[0];
    shrink += by;
  }
  if (holdEnd) holdBottom(last.element, last.bottom, shrink, clock);
}

/** Space after the conversation while folds close, so that the view is not pulled to its end. */
let foldSpace = null;

/**
 * Keeps `element`'s bottom at `bottom` in the view while folds above it close by `shrink`
 * pixels on `clock`, until the reader scrolls. Where the view cannot scroll back that far, it
 * scrolls back the same share of each step, and the element rises the rest of the way as they
 * close rather than all at once after the view stops. Space after the conversation keeps its
 * length meanwhile, starting with what left its end, such as the working indicator, and the
 * browser's own anchoring stays out of the way.
 */
function holdBottom(element, bottom, shrink, clock) {
  foldSpace?.cancel();
  foldSpace = null;
  scrollArea.style.overflowAnchor = '';
  const wanted = element.getBoundingClientRect().bottom - bottom;
  const before = scrollArea.scrollTop;
  const left = clock
    ? Math.max(0, wanted - (scrollArea.scrollHeight - scrollArea.clientHeight - before))
    : 0;
  const start = Math.max(0, before + wanted);
  const total = shrink + left;
  const share = total > start ? start / total : 1;
  const conversation = $('conversation');
  const padding = parseFloat(getComputedStyle(conversation).paddingBottom);
  const space = clock
    ? (foldSpace = conversation.animate(
        [
          { paddingBottom: `${padding + left}px` },
          { paddingBottom: `${padding + total * (1 - share)}px` },
        ],
        clock.effect.getTiming(),
      ))
    : null;
  scrollArea.scrollTop = start;
  lastScrollTop = scrollArea.scrollTop;
  if (!space) return;
  scrollArea.style.overflowAnchor = 'none';
  const end = () => {
    scrollArea.style.overflowAnchor = '';
    updateJump();
  };
  let top = scrollArea.scrollTop;
  const hold = () => {
    if (foldSpace !== space) return;
    if (!element.isConnected) {
      space.cancel();
      return end();
    }
    const target = start - total * share * (clock.effect.getComputedTiming().progress ?? 1);
    // The browser keeps the view within what is left, as it does when it gives the space back.
    const kept = Math.min(top, scrollArea.scrollHeight - scrollArea.clientHeight);
    const at = scrollArea.scrollTop;
    if (Math.abs(at - kept) > 1 && Math.abs(at - target) > 1) return end();
    scrollArea.scrollTop = target;
    top = lastScrollTop = scrollArea.scrollTop;
    if (clock.playState === 'running') requestAnimationFrame(hold);
    else end();
  };
  requestAnimationFrame(hold);
}

/** Running async calls, listed in Trace only. */
function renderBackgroundCalls(view) {
  const calls = backgroundCalls(view.events || [], view.log.tools.values(), view.log.subagents);
  const section = $('background');
  const active = section.contains(document.activeElement) ? document.activeElement : null;
  renderBackground(section, trace ? calls : [], view.id);
  // Moving a row drops its focus, and a finished call takes its link with it.
  if (active && (document.activeElement !== active || section.hidden)) {
    const target = section.hidden
      ? $('header-title')
      : active.isConnected
        ? active
        : section.querySelector('a');
    target.focus({ preventScroll: true });
  }
  return calls;
}

/** Opens a loaded call in place. Calls outside the loaded history navigate. */
function showCall(event) {
  const link = event.target.closest('a[data-call]');
  const call = link?.dataset.call;
  const modified = event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey;
  if (!call || modified || event.altKey || event.defaultPrevented) return;
  if (!focused?.ready || !focused.log.hasToolCall(call)) return;
  event.preventDefault();
  const key = `tool:${call}`;
  focused.traceExpanded.add(key);
  const row = [...$('events').children].find((element) => element.dataset.key === key);
  if (row) row.open = true;
  focused.restore = { call, focusCall: true };
  focused.positioned = false;
  scheduleRender();
}

/** The empty state follows what's visible, including when a history page contains only tools. */
function renderEmpty() {
  $('conversation-empty').hidden =
    !$('older-events').hidden ||
    !!$('events').childElementCount ||
    !!$('preview').childElementCount ||
    !!$('pending-messages').childElementCount ||
    !$('queued-messages').hidden ||
    !$('working-indicator').hidden ||
    !$('background').hidden ||
    !$('background-hint').hidden ||
    !$('stall-notice').hidden;
}

function scheduleRender(updateEvents = true) {
  eventsChanged ||= updateEvents;
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = null;
    if (!focused?.ready) return;
    const anchor = trace && !following ? traceAnchor() : null;
    const log = focused.log;
    if (eventsChanged) focused.events = log.orderedEvents();
    // Folds settle once everything else has changed, from where their messages were.
    const formed = (trace || eventsChanged) && renderHistory(focused);
    eventsChanged = false;
    renderPreview($('preview'), trace ? null : log.preview);
    const pending = log.pendingMessages();
    renderPending(
      $('pending-messages'),
      pending.filter((message) => message.mode !== 'queue'),
      trace,
      focused.positioned,
    );
    const queued = pending.filter((message) => message.mode === 'queue');
    renderMessageLists(queued);
    // Async calls can outlive the turn, so they do not keep its spinner.
    const tools = log.tools.values().filter((tool) => !tool.is_async);
    const compacting = log.preview?.status === 'compacting';
    const working =
      log.activity.turn === 'active' ||
      tools.length ||
      log.preview ||
      log.activity.interrupt_pending;
    const visibleActivity = trace
      ? focused.traceRows.some(
          (row) =>
            row.streaming ||
            ['generating', 'streaming'].includes(row.status) ||
            (['pending', 'stopping'].includes(row.status) &&
              !row.call.is_async &&
              !log.tools.get(row.call.id)?.is_async),
        )
      : $('preview').lastElementChild?.done === false;
    $('working-indicator').hidden =
      !working || (visibleActivity && !log.activity.interrupt_pending && !compacting);
    // Chat says that work goes on, not how. Trace names the running tools.
    $('working-indicator').lastElementChild.textContent = log.activity.interrupt_pending
      ? 'Interrupting…'
      : compacting
        ? 'Compacting context…'
        : trace && tools.length
          ? `Running ${tools.length === 1 ? toolLabel(tools[0]) : `${tools.length} tools`}…`
          : 'Working…';
    // A stalled agent isn't working; the notice takes the indicator's place.
    const stall = stallState(focused);
    if (stall.notice) $('working-indicator').hidden = true;
    renderStall(focused, stall);
    // The sidebar keeps the root's mark for as long as the notice holds through a retry. A
    // notice that only waits for a deadline marks nothing by itself.
    const marked = stall.retrying
      ? !!focused.stallShown
      : !!stall.notice &&
        (!stall.notice.waiting || needsAttention(list.agents.get(focusedRoot())));
    if (!!focused.stallShown !== marked) {
      focused.stallShown = marked;
      renderSidebar();
    }
    const background = renderBackgroundCalls(focused);
    // Chat only hints that work continues after the turn, without saying what it is.
    $('background-hint').hidden = trace || !!working || !background.length;
    renderEmpty();
    if (formed) settleFolds(formed);
    renderHeader();
    if (!focused.positioned) {
      focused.positioned = true;
      restoreView(focused);
    } else if (focused.switched) {
      showPosition(focused.switched);
      focused.switched = null;
    } else if (following) keepFollowing();
    else {
      restoreTraceAnchor(anchor);
      lastScrollTop = scrollArea.scrollTop;
      updateJump();
    }
  });
}

async function read(path, { signal }) {
  return request(path, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
  });
}

async function connectList(resume = true) {
  listController?.abort();
  const controller = new AbortController();
  listController = controller;
  listStatus = 'connecting';
  updateConnection();
  try {
    const first = await read('/agents?inbox=unsettled&direction=backward&limit=100', controller);
    if (controller.signal.aborted) return;
    list = new AgentList(list.deleted, list.parents);
    listComplete = false;
    settledLoaded = false;
    settledNext = undefined;
    list.page(first.data);
    // The new list may have missed what the old one learned, including a deletion.
    if (focused && !focused.subagentsFound) void findSubagents(focused);
    if (subagentsPage) readSubagentsAgent(subagentsPage);
    // The root's summary says whether a notice that only waits marks it.
    if (isStalled(focused?.log.activity)) scheduleRender(false);
    renderSidebar();
    if (!resume || !listRevision) listRevision = first.revision;
    void subscribe('/agents/subscription', {
      after: listRevision,
      signal: controller.signal,
      onStatus: (status) => {
        if (!controller.signal.aborted) {
          listStatus = status;
          updateConnection();
        }
      },
      onEvent: (event) => {
        if (event.type !== 'update') return;
        listRevision = event.id;
        const data = JSON.parse(event.data);
        // An update without changes only moves past changes to subagents.
        if (!data.agents?.length && !data.removed?.length) return;
        agentsRemoved(list.update(data), true);
        renderSidebar();
        // The root's summary says whether a notice that only waits marks it.
        if (isStalled(focused?.log.activity)) scheduleRender(false);
      },
      onReset: () => connectList(false),
    });
    let next = first.data.next;
    while (next && !controller.signal.aborted) {
      const page = await read(
        `/agents?inbox=unsettled&direction=backward&limit=100&from=${encodeURIComponent(next)}`,
        controller,
      );
      list.page(page.data);
      renderSidebar();
      next = page.data.next;
    }
    if (controller.signal.aborted) return;
    listComplete = true;
    renderSidebar();
    // With no agent out of settled, its first page says whether there are any agents at all.
    const none = !list.agents.values().some((agent) => !agent.parent);
    if (sidebarView === 'settled' || none) void loadSettled();
  } catch (error) {
    if (controller.signal.aborted) return;
    listStatus = 'offline';
    updateConnection();
    setTimeout(() => {
      if (!controller.signal.aborted) void connectList();
    }, 5000);
  }
}

/**
 * The open subagent's parent as last known. The list keeps a root's summary current. Without one,
 * the parent is read once for each view and list, since its title may have changed unseen.
 */
function parentAgent(view, id) {
  const summary = list.agents.get(id);
  if (!summary && view.parentList !== list) {
    view.parentList = list;
    void readParent(view, id);
  }
  const agent = newestMetadata(summary || subagentSummary(id), agentsKnown.get(id));
  if (agent) agentsKnown.set(id, agent);
  return agent;
}

async function readParent(view, id) {
  let data;
  try {
    ({ data } = await read(`/agents/${id}`, view.controller));
  } catch (error) {
    // A subagent is only deleted with its root. Otherwise the link names the parent by its ID.
    if (error.status === 404) agentsRemoved(deleteTree(id), true);
    return;
  }
  agentsKnown.set(id, newestMetadata(agentsKnown.get(id), data));
  agentsRemoved(list.link(id, data.parent?.agent), true);
  if (focused === view) renderHeader();
  void readAncestors(data.parent?.agent);
}

/**
 * Reads the ancestors from `id` up to the root that aren't known here, even once the reader has
 * moved on. Fleet reports a tree's deletion by its root, which then reaches the subagents this
 * browser keeps something of.
 */
async function readAncestors(id) {
  const seen = new Set();
  while (id && !seen.has(id) && !list.deleted.has(id)) {
    seen.add(id);
    if (list.parent(id) === undefined) {
      try {
        const { data } = await request(`/agents/${id}`, { signal: AbortSignal.timeout(15_000) });
        agentsKnown.set(id, newestMetadata(agentsKnown.get(id), data));
        agentsRemoved(list.link(id, data.parent?.agent), true);
      } catch (error) {
        if (error.status === 404) agentsRemoved(deleteTree(id), true);
        return;
      }
    }
    id = list.parent(id);
  }
}

/**
 * Whether the agent has a subagent, so that its menu or header leads to them. Later ones are
 * counted by the calls that create them.
 */
async function findSubagents(view) {
  try {
    const { data } = await read(`/agents?parent=${view.id}&limit=1`, view.controller);
    view.subagentsFound ||= data.agents.length > 0;
    if (focused === view) renderHeader();
  } catch {
    // The way to them shows once a call counts one.
  }
}

/** A stalled agent below the view's agent, once found for its current activity. */
function stalledDescendant(view) {
  view.stalls ??= new StalledSearch(
    view.id,
    async (path, signal) =>
      (await read(path, { signal: AbortSignal.any([view.controller.signal, signal]) })).data,
    () => {
      if (focused === view) scheduleRender(false);
    },
  );
  return view.stalls.agent(view.log.activity, view.log.activityRevision);
}

/** What a retry needs from the view's current state. */
function stallSnapshot(view, notice) {
  const log = view.log;
  return {
    revision: log.activityRevision,
    notice,
    latest: log.latestCursor(),
    preview: log.preview,
    work:
      log.activity.turn === 'active' ||
      log.tools.values().length > 0 ||
      log.pendingMessages().length > 0,
  };
}

/** The view's stall notice, held in place while a retry settles. */
function stallState(view) {
  const notice = stallNotice(view.log.activity, stalledDescendant(view));
  const resume = resumes.get(view.id);
  return resume?.retry ? resume.status(stallSnapshot(view, notice)) : { notice, retrying: false };
}

function renderStall(view, { notice, retrying }) {
  const container = $('stall-notice');
  if (!notice) {
    if (container.contains(document.activeElement)) {
      $('header-title').focus({ preventScroll: true });
      view.stallFocus = { latest: view.log.latestCursor() };
    }
    container.hidden = true;
    return;
  }
  container.hidden = false;
  const reason = $('stall-reason');
  if ($('stall-title').textContent !== notice.title) $('stall-title').textContent = notice.title;
  if (reason.textContent !== notice.reason) reason.textContent = notice.reason;
  reason.hidden = !notice.reason;
  container.classList.toggle('waiting', notice.waiting);
  container.classList.toggle('retrying', retrying);
  const action = notice.waiting ? 'Retry now' : 'Retry';
  if ($('retry-label').textContent !== action) $('retry-label').textContent = action;
  $('retry-stall').setAttribute('aria-disabled', String(retrying));
  // A stall that returns before the conversation moves on gets back the focus it took away.
  if (
    view.stallFocus &&
    view.stallFocus.latest === view.log.latestCursor() &&
    document.activeElement === $('header-title')
  )
    $('retry-stall').focus({ preventScroll: true });
  view.stallFocus = null;
}

/** Resumes the agent and everything stalled below it. Live activity decides what shows next. */
async function resumeStalled() {
  const view = focused;
  if (!view?.ready) return;
  if (!resumes.has(view.id)) resumes.set(view.id, new Resume(view.id));
  const resume = resumes.get(view.id);
  const notice = stallNotice(view.log.activity, stalledDescendant(view));
  const sent = resume.send(stallSnapshot(view, notice), !!view.log.activity.stalled);
  scheduleRender(false);
  try {
    // Merged like any update, so newer live activity wins.
    const read = await sent;
    if (read && focused === view) view.log.update({ activity: read.data }, read.revision);
  } catch (error) {
    if (focused?.id === view.id)
      toast(resume.operation ? 'Could not confirm the retry. Try again.' : error.message);
  } finally {
    scheduleRender(false);
  }
}

async function loadSettled() {
  if (settledLoading || (settledLoaded && !settledNext)) return;
  settledLoading = true;
  $('more-settled').disabled = true;
  const controller = listController;
  try {
    const page = await read(
      `/agents?inbox=settled&direction=backward&limit=100${settledNext ? `&from=${encodeURIComponent(settledNext)}` : ''}`,
      controller,
    );
    if (controller.signal.aborted) return;
    list.page(page.data);
    settledNext = page.data.next;
    settledLoaded = true;
  } catch (error) {
    if (!controller.signal.aborted)
      toast('Could not load settled agents.', { label: 'Retry', run: loadSettled });
  } finally {
    settledLoading = false;
    renderSidebar();
  }
}

/**
 * Opens agent `id`'s conversation, or its Trace at `call`. Returning to a call from the page of
 * its subagents focuses the way back to them.
 */
async function openAgent(id, call, fromSubagents = false) {
  rememberView();
  saveDraft();
  resetMessageLists();
  if (focused?.log.metadata) agentsKnown.set(focused.id, focused.log.metadata);
  focused?.controller.abort();
  let saved = bookmarks.get(id);
  if (call != null && (fromSubagents || !saved?.trace || !saved.expanded.has(`tool:${call}`))) {
    saved = {
      ...saved,
      trace: true,
      expanded: new Set([...(saved?.expanded || []), `tool:${call}`]),
      call,
      focusSubagents: fromSubagents ? call : undefined,
    };
  }
  trace = saved?.trace ?? false;
  const controller = new AbortController();
  const view = {
    id,
    targetCall: call,
    controller,
    log: new Conversation(),
    status: 'connecting',
    ready: false,
    oldest: null,
    traceExpanded: new Set(saved?.expanded),
    folds: new Set(saved?.folds),
    restore: saved,
    positioned: false,
  };
  if (leftForSubagents.has(id)) {
    // Its link showed when it was left, and subagents are never removed alone. Focus returns to
    // the link once it shows, unless the reader moves first.
    view.subagentsFound = view.focusSubagents = true;
    for (const type of ['keydown', 'pointerdown'])
      addEventListener(type, () => (view.focusSubagents = false), {
        capture: true,
        once: true,
        signal: controller.signal,
      });
  }
  const left = focused?.id;
  focused = view;
  if (left !== undefined) retireQueue(left);
  stopGlide();
  following = false;
  dismissNotifications(id);
  $('jump-latest').hidden = true;
  showView('conversation');
  $('events').replaceChildren();
  $('preview').replaceChildren();
  $('preview').signature = undefined;
  $('pending-messages').replaceChildren();
  $('working-indicator').hidden = true;
  $('stall-notice').hidden = true;
  $('background-hint').hidden = true;
  renderBackground($('background'), [], id);
  $('conversation-empty').hidden = true;
  $('older-events').hidden = true;
  $('older-events').disabled = false;
  $('composer').value = activeEdit()?.text ?? drafts[id] ?? '';
  $('composer').placeholder = 'Send a message…';
  viewError = null;
  // Only mention loading when it is slow enough to notice.
  setTimeout(() => {
    view.slow = true;
    if (focused === view) renderStatus();
  }, 1000);
  renderSidebar();
  updateConnection();
  if (list.deleted.has(id)) return showError('This agent was deleted.');
  // A subagent opened from its page is known to be one before its details arrive.
  const listed = summaryOf(id);
  if (listed?.parent) {
    const removed = list.link(id, listed.parent.agent);
    removed.forEach(forgetAgent);
    if (removed.length) return showError('This agent was deleted.');
  }
  void findSubagents(view);
  try {
    const base = `/agents/${id}`;
    const details = read(base, controller);
    const [agent, events, messages, activity, tools, stash] = await Promise.all([
      details,
      read(`${base}/events?direction=backward&limit=100`, controller),
      read(`${base}/messages`, controller),
      read(`${base}/activity`, controller),
      read(`${base}/tool-calls`, controller),
      details.then(({ data }) => !data.parent && loadStash(view)),
    ]);
    if (controller.signal.aborted) return;
    const log = view.log;
    log.metadata = agent.data;
    log.metadataRevision = agent.revision;
    agentsRemoved(list.link(id, agent.data.parent?.agent), true);
    if (controller.signal.aborted) return;
    log.eventPage(events.data, events.revision);
    log.messagePage(messages.data, messages.revision);
    log.activity = activity.data;
    log.activityRevision = activity.revision;
    resumes.get(id)?.reloaded(activity.revision);
    log.toolCallPage(tools.data, tools.revision);
    view.oldest = events.data.at(-1)?.cursor;
    view.hasOlder = events.data.length === 100;
    while (
      view.hasOlder &&
      ((saved?.oldest && compare(view.oldest, saved.oldest) > 0) ||
        (call != null && !log.hasToolCall(call)) ||
        // A call left for its subagents may have resolved since, taking its count with its
        // history.
        (saved?.focusSubagents != null && !log.hasToolCall(saved.focusSubagents)))
    ) {
      const cursor = view.oldest;
      const page = await read(
        `${base}/events?direction=backward&limit=100&from=${cursor}`,
        controller,
      );
      if (controller.signal.aborted) return;
      log.eventPage(page.data, page.revision, cursor);
      view.oldest = page.data.at(-1)?.cursor;
      view.hasOlder = page.data.length === 100;
    }
    view.ready = true;
    $('older-events').hidden = !view.hasOlder;
    if (isSubagent()) $('composer').value = '';
    updateConnection();
    scheduleRender();
    renderSidebar();
    void subscribe(`${base}/subscription`, {
      after: minimum([
        agent.revision,
        events.revision,
        messages.revision,
        ...(stash ? [stash.revision] : []),
        activity.revision,
        tools.revision,
      ]),
      signal: controller.signal,
      onStatus: (status) => {
        if (controller.signal.aborted) return;
        view.status = status;
        updateConnection();
      },
      onEvent: (event) => {
        if (event.type === 'update') {
          const data = JSON.parse(event.data);
          log.update(data, event.id);
          if (data.agent) renderSidebar();
          scheduleRender();
        }
      },
      onReset: (status) => {
        if (controller.signal.aborted) return;
        // The stream of a deleted agent ends, and reconnecting finds it gone.
        if (status === 404) agentsRemoved(deleteTree(id), true);
        else void openAgent(id, call);
      },
    });
    void subscribe(`${base}/preview/subscription`, {
      signal: controller.signal,
      onEvent: (event) => {
        log.previewEvent(event);
        scheduleRender(false);
      },
      onStatus: (status) => {
        if (status === 'offline') {
          log.preview = null;
          scheduleRender(false);
        }
      },
    });
  } catch (error) {
    if (controller.signal.aborted) return;
    view.status = 'offline';
    updateConnection();
    if (error.status === 404 && list.deleted.has(id)) return showError('This agent was deleted.');
    // A message can never reach an agent that doesn't exist.
    const pendingPath = pendingWrite?.operation.path;
    if (error.status === 404 && [`/agents/${id}/messages`, `/agents/${id}/stash`].includes(pendingPath))
      forgetPendingWrite(id);
    showError(
      error.status === 404 ? 'This agent could not be found.' : 'Could not load this conversation.',
      () => openAgent(id, call),
    );
  }
}

async function loadOlder() {
  const view = focused;
  if (!view?.oldest) return;
  $('older-events').disabled = true;
  const cursor = view.oldest;
  try {
    const page = await read(
      `/agents/${view.id}/events?direction=backward&limit=100&from=${cursor}`,
      view.controller,
    );
    if (focused !== view) return;
    // Earlier history moves everything below it, so a glide's place is no longer where it was.
    stopGlide();
    const height = scrollArea.scrollHeight;
    const top = scrollArea.scrollTop;
    const anchor = trace ? traceAnchor() : null;
    view.log.eventPage(page.data, page.revision, cursor);
    view.oldest = page.data.at(-1)?.cursor;
    view.events = view.log.orderedEvents();
    renderHistory(view);
    // Earlier calls can count the first subagents, which the status menu then leads to.
    renderHeader();
    renderPreview($('preview'), trace ? null : view.log.preview);
    // Earlier results can finish background calls, but never start them.
    if (!renderBackgroundCalls(view).length) $('background-hint').hidden = true;
    view.hasOlder = page.data.length === 100;
    $('older-events').hidden = !view.hasOlder;
    renderEmpty();
    if (!restoreTraceAnchor(anchor)) scrollArea.scrollTop = top + scrollArea.scrollHeight - height;
  } catch (error) {
    if (!view.controller.signal.aborted)
      toast('Could not load earlier messages.', { label: 'Retry', run: loadOlder });
  } finally {
    if (focused === view) $('older-events').disabled = false;
  }
}

function saveDraft() {
  if (isSubagent() || focused?.deleted) return;
  const value = $('composer').value;
  const edit = activeEdit();
  if (edit) {
    edit.text = value;
    return;
  }
  if (value) drafts[draftKey()] = value;
  else delete drafts[draftKey()];
  saveLocal('drafts', drafts);
}

function showView(view) {
  const main = $('main');
  const from = main.dataset.view;
  const composer = from && from !== view && $('composer-form').getBoundingClientRect();
  main.dataset.view = view;
  $('welcome').hidden = view !== 'welcome';
  $('conversation').hidden = view !== 'conversation';
  $('roles-view').hidden = view !== 'roles';
  $('providers-view').hidden = view !== 'providers';
  $('skills-view').hidden = view !== 'skills';
  $('usage-view').hidden = view !== 'usage';
  $('subagents-view').hidden = view !== 'subagents';
  if (!composer) return;
  // The composer is the same control in every view, so it moves to its new place.
  glide($('composer-form'), composer);
  if (view === 'welcome') enter($('welcome'));
}

async function openRoles(page, name, from) {
  const view = { page, name, title: name || 'Roles', controller: new AbortController() };
  roleView = view;
  const container = $('roles-view');
  showView('roles');
  showError('');
  container.replaceChildren();
  scrollArea.scrollTop = 0;
  setTimeout(() => {
    if (roleView === view && !container.childElementCount)
      container.append(node('p', 'role-notice', 'Loading…'));
  }, 500);
  try {
    const { data } =
      page === 'edit' && !name
        ? {}
        : await request(name ? `/roles/${encodeURIComponent(name)}` : '/roles', {
            signal: view.controller.signal,
          });
    if (roleView !== view) return;
    let target;
    if (page === 'edit') {
      view.title = name ? `Edit ${data.title || data.name}` : 'New role';
      target = editRole(view, data);
    } else if (name) {
      view.title = data.title || data.name;
      target = renderRole(
        container,
        data,
        () => {
          rolePicker.select(name);
          location.hash = 'new';
        },
        providerTools(view.controller.signal),
      );
    } else {
      renderRoleList(container, data);
      const links = [...container.querySelectorAll('a')];
      target =
        from &&
        (links.find((link) => link.getAttribute('href') === `#roles/${encodeURIComponent(from)}`) ||
          links[0]);
    }
    enter(container);
    const active = document.activeElement;
    if (!active || active === document.body || !active.getClientRects().length) {
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'nearest' });
    }
  } catch (error) {
    if (view.controller.signal.aborted) return;
    const { message, detail, missing } = roleLoadError(name, error);
    view.missing = missing;
    renderRoleError(container, message, detail, !missing && (() => openRoles(page, name, from)));
  }
  renderHeader();
}

function editRole(view, role) {
  const draft = roleDrafts[role?.name || ''];
  const edit = new RoleEdit(role, draft);
  const discard = () => {
    delete roleDrafts[edit.key];
    saveLocal('role-drafts', roleDrafts);
  };
  view.edit = edit;
  view.editor = renderRoleEditor($('roles-view'), edit, {
    restored: !!draft,
    cancel: edit.name ? `#roles/${encodeURIComponent(edit.name)}` : '#roles',
    onCancel: discard,
    onDiscard: () => {
      discard();
      void openRoles('edit', edit.name);
    },
    onInput: () => saveRoleDraft(edit),
    onReload: () => reloadRole(view),
    onSubmit: (event) => saveRole(event, view),
    onDelete: () => confirmRoleDelete(view, role.title || role.name),
  });
  return view.editor.title;
}

function confirmRoleDelete(view, title) {
  const confirmation = renderRoleDelete($('roles-view'), view.edit, title, () => deleteRole(view));
  confirmation.dialog.onclose = () => {
    removeClosed(confirmation.dialog);
    if (view.confirmation === confirmation) view.confirmation = null;
    if (roleView === view) view.editor.remove.focus({ preventScroll: true });
  };
  view.confirmation = confirmation;
}

async function deleteRole(view) {
  const edit = view.edit;
  if (edit.deleting) return;
  const draft = roleDrafts[edit.key];
  edit.deleting = true;
  view.confirmation?.update();
  renderRoleEdit(view);
  let message = '';
  try {
    await edit.delete();
    if (roleDrafts[edit.key] === draft) {
      delete roleDrafts[edit.key];
      saveLocal('role-drafts', roleDrafts);
    }
    rolePicker.forms.delete(edit.name);
    void rolePicker.load().then(showRoleTitles);
    if (roleView === view) {
      view.confirmation?.dialog.close();
      location.hash = '#roles';
    }
    return;
  } catch (error) {
    message =
      error.status === 412
        ? 'This role changed since you opened it. Delete again to delete the current version.'
        : edit.deletion
          ? 'Could not confirm the deletion. Retry to confirm it.'
          : error.message;
  } finally {
    edit.deleting = false;
  }
  view.confirmation?.update(message);
  renderRoleEdit(view, view.confirmation ? '' : message);
}

function saveRoleDraft(edit) {
  if (edit.changed) roleDrafts[edit.key] = edit.draft;
  else delete roleDrafts[edit.key];
  saveLocal('role-drafts', roleDrafts);
}

function renderRoleEdit(view, message) {
  if (roleView !== view) return;
  view.editor.update(message);
  if (!document.activeElement || document.activeElement === document.body)
    (view.edit.conflict ? view.editor.reload : view.editor.save).focus({ preventScroll: true });
}

async function reloadRole(view) {
  const edit = view.edit;
  edit.saving = true;
  renderRoleEdit(view);
  let message;
  try {
    await edit.refresh();
    saveRoleDraft(edit);
    message =
      'This role changed while you were editing. Your changes are kept. Save again to replace it, or cancel to keep the current version.';
  } catch (error) {
    message =
      error.status === 404
        ? 'This role was deleted while you were editing.'
        : 'Could not load the current role. Your changes are kept. Load it before saving again.';
  } finally {
    edit.saving = false;
  }
  renderRoleEdit(view, message);
}

async function saveRole(event, view) {
  event.preventDefault();
  const edit = view.edit;
  if (edit.saving || edit.conflict) return;
  edit.saving = true;
  renderRoleEdit(view);
  let message = '';
  try {
    const name = await edit.save();
    delete roleDrafts[edit.key];
    saveLocal('role-drafts', roleDrafts);
    // The role's parameters may have changed, so its form is drawn again when next chosen.
    rolePicker.forms.delete(name);
    void rolePicker.load().then(showRoleTitles);
    if (roleView === view) location.hash = `#roles/${encodeURIComponent(name)}`;
    return;
  } catch (error) {
    if (error.status === 412 && edit.conflict) {
      edit.saving = false;
      await reloadRole(view);
      return;
    }
    message =
      error.status === 412
        ? 'A role with this name already exists. Choose another name.'
        : edit.operation
          ? 'Could not confirm the save. Your changes are kept. Retry to confirm it.'
          : error.message;
  } finally {
    edit.saving = false;
  }
  renderRoleEdit(view, message);
}

function route() {
  pauseMedia(document);
  closeSidebar();
  document.querySelector('body > dialog.image-viewer[open]')?.close();
  $('title-dialog').close();
  $('event-dialog').close();
  $('snooze-dialog').close();
  $('settings-dialog').close();
  agentDeletion?.confirmation.dialog.close();
  titleEdit = null;
  const from = roleView?.name;
  const confirmation = roleView?.confirmation;
  roleView?.controller.abort();
  roleView = null;
  confirmation?.dialog.close();
  closeProviders();
  providerPage = null;
  closeSkills();
  skillPage = null;
  closeUsage();
  usagePage = null;
  closeSubagents();
  subagentsPage?.controller.abort();
  subagentsPage = null;
  const back = returnToCall;
  returnToCall = null;
  const match = /^#agent\/(\d{1,39})(?:\?(.*))?$/.exec(location.hash);
  if (match) {
    const call = new URLSearchParams(match[2]).get('call');
    void openAgent(match[1], call, call != null && back?.id === match[1] && back.call === call);
    return;
  }
  rememberView();
  saveDraft();
  resetMessageLists();
  const view = focused;
  focused?.controller.abort();
  focused = null;
  if (view) retireQueue(view.id);
  stopGlide();
  $('composer').value = drafts.new || '';
  $('composer').placeholder = 'Describe your task…';
  $('jump-latest').hidden = true;
  const roles = /^#roles(?:\/([^/]+)(\/edit)?)?$/.exec(location.hash);
  const providers = providerRoute(location.hash);
  const skills = skillRoute(location.hash);
  const subagents = subagentsRoute(location.hash);
  if (subagents) {
    openSubagentsPage(subagents, view);
  } else if (providers) {
    showView('providers');
    showError('');
    scrollArea.scrollTop = 0;
    providerPage = openProviders($('providers-view'), providers, renderHeader);
    renderHeader();
  } else if (skills) {
    showView('skills');
    showError('');
    scrollArea.scrollTop = 0;
    skillPage = openSkills($('skills-view'), skills, renderHeader);
    renderHeader();
  } else if (location.hash === '#usage') {
    showView('usage');
    showError('');
    scrollArea.scrollTop = 0;
    usagePage = openUsage($('usage-view'));
    renderHeader();
  } else if (location.hash === '#new-role') {
    void openRoles('edit');
  } else if (roles) {
    let name = roles[1];
    try {
      name &&= decodeURIComponent(name);
    } catch {
      /* Keep a malformed name as written. */
    }
    void openRoles(roles[2] ? 'edit' : name ? 'role' : 'list', name, from);
  } else {
    showView('welcome');
    scrollArea.scrollTop = 0;
    viewError = null;
  }
  renderSidebar();
  updateConnection();
}

/**
 * An agent's subagents, live or ended, on a page of their own, or those one of its calls created.
 * `view` is the conversation just left, which may know the call.
 */
function openSubagentsPage({ id, call }, view) {
  const page = {
    id,
    call,
    controller: new AbortController(),
    found: !!(summaryOf(id) || agentsKnown.get(id)),
  };
  subagentsPage = page;
  showView('subagents');
  showError('');
  if (list.deleted.has(id)) {
    // The page lists nothing, not even what it listed before.
    $('subagents-view').hidden = true;
    renderHeader();
    return showError('This agent was deleted.');
  }
  const returned = openSubagents($('subagents-view'), id, callScope(id, call, view), {
    deleted: list.deleted,
    read: (path, signal) => read(path, { signal }),
    // Subagents are only deleted with their root, so the page's agent is gone too.
    removed: () => agentsRemoved(deleteTree(id), true),
    status: (status) => {
      if (subagentsPage !== page) return;
      page.status = status;
      updateConnection();
    },
    scrollArea,
    title,
    roleTitle,
  });
  renderHeader();
  const active = document.activeElement;
  if (!returned && (!active || active === document.body || !active.getClientRects().length))
    $('header-title').focus({ preventScroll: true });
  // A root's summary is kept current. A subagent's may have changed since it was listed.
  if (!list.agents.get(id)) readSubagentsAgent(page);
}

/**
 * The call a Subagents page is scoped to, named as Trace names it when the conversation just left
 * knows it. The name is kept in the page's history entry, so Back and reloads show it again.
 */
function callScope(id, call, view) {
  if (call === null) return null;
  const kept = history.state?.subagentsCall;
  if (kept?.call === call) return kept;
  const known =
    view?.id === id && view.ready
      ? callName(view.log.events.values(), view.log.tools.values(), call)
      : null;
  if (!known) return { call, name: '', summary: '' };
  const scope = { call, ...known };
  history.replaceState({ ...history.state, subagentsCall: scope }, '');
  return scope;
}

/**
 * Reads the Subagents page's agent, for its name and to learn whether it still exists. An agent
 * known here and missing now was deleted while Fleet's report of it was missed.
 */
function readSubagentsAgent(page) {
  read(`/agents/${page.id}`, page.controller).then(
    ({ data }) => {
      page.found = true;
      agentsKnown.set(page.id, newestMetadata(agentsKnown.get(page.id), data));
      agentsRemoved(list.link(page.id, data.parent?.agent), true);
      if (subagentsPage === page) renderHeader();
      void readAncestors(data.parent?.agent);
    },
    (error) => {
      if (subagentsPage !== page || error.status !== 404) return;
      if (page.found) agentsRemoved(deleteTree(page.id), true);
      else
        showError(
          list.deleted.has(page.id) ? 'This agent was deleted.' : 'This agent could not be found.',
        );
    },
  );
}

// Async calls can outlive the turn, so stopping the turn leaves them running.
function canInterrupt() {
  return (
    !!focused?.log.metadata &&
    (focused.log.activity.turn === 'active' ||
      focused.log.tools.values().some((tool) => !tool.is_async))
  );
}

function hasBackgroundWork() {
  return (
    !!focused?.log.metadata &&
    backgroundCalls(focused.events || [], focused.log.tools.values()).length > 0
  );
}

async function interruptAgent() {
  if (
    !canInterrupt() ||
    focused.log.activity.interrupt_pending ||
    interrupting.has(focused.id) ||
    stoppingBackground.has(focused.id)
  )
    return;
  await requestInterrupt(interrupting, false);
}

async function stopBackground() {
  if (
    !hasBackgroundWork() ||
    focused.log.activity.interrupt_includes_async_tool_calls ||
    stoppingBackground.has(focused.id)
  )
    return;
  await requestInterrupt(stoppingBackground, true);
}

async function requestInterrupt(requests, includeAsyncToolCalls) {
  const id = focused.id;
  const operation = prepareWrite(`/agents/${id}/interrupts`, {
    include_async_tool_calls: includeAsyncToolCalls,
  });
  requests.add(id);
  renderHeader();
  try {
    await write(operation);
  } catch (error) {
    toast(error.message);
  } finally {
    requests.delete(id);
    renderHeader();
  }
}

async function sendMessage(event) {
  event.preventDefault();
  const text = $('composer').value.trim();
  const role = rolePicker.name;
  const images = attachments.content();
  if (
    sending ||
    isSubagent() ||
    attachments.pending() ||
    (!text && !images.length) ||
    (focused && !focused.ready)
  )
    return;
  if (activeEdit()) return saveEdit();
  if (!focused && !role) {
    $('role-picker').querySelector('input')?.focus();
    return;
  }
  let parameters;
  if (!focused) {
    try {
      parameters = rolePicker.values();
    } catch {
      return;
    }
  }
  const id = focused?.id;
  const key = draftKey();
  // A plain send steers, or retries an unconfirmed send as it was first sent.
  const mode =
    event.submitter?.value ||
    (pendingWrite && JSON.parse(pendingWrite.fingerprint).mode) ||
    'steer';
  const stashing = mode === 'stash';
  if (stashing && !canStash() && !pendingWrite) return;
  const fingerprint = JSON.stringify({
    id,
    text,
    ...(images.length && { images }),
    mode,
    ...(!id && { role, parameters }),
  });
  if (pendingWrite && pendingWrite.fingerprint !== fingerprint) {
    const blocked = pendingWrite;
    toast(
      'An earlier send is still unconfirmed. Retry it before sending a different message.',
      {
        label: 'Restore',
        run: () => {
          if (pendingWrite !== blocked || activeEdit()) return;
          const previous = JSON.parse(blocked.fingerprint);
          drafts[previous.id || 'new'] = previous.text;
          attachments.restore(previous.id || 'new', previous.images || []);
          saveLocal('drafts', drafts);
          if (draftKey() === (previous.id || 'new')) $('composer').value = previous.text;
          else location.hash = previous.id ? `agent/${previous.id}` : 'new';
          if (!previous.id) {
            rolePicker.restore(previous.role, previous.parameters);
          }
          renderHeader();
        },
      },
      blocked.agentId,
    );
    return;
  }
  if (!pendingWrite) {
    const agentId = id || newId();
    const message = {
      id: newId(),
      mode,
      content: [...(text ? [{ type: 'text', text }] : []), ...images],
    };
    const operation = id
      ? prepareDelivery(id, message)
      : prepareWrite('/agents', {
          id: agentId,
          role,
          parameters,
          title: initialTitle(text, attachmentTitle(images)),
          message,
        });
    pendingWrite = { fingerprint, agentId, operation };
    saveLocal('pending-write', pendingWrite);
  }
  const pending = pendingWrite;
  sending = true;
  renderHeader();
  if (focused && !stashing) {
    focused.moved = true;
    toLatest(true);
  }
  const agentId = pending.agentId;
  try {
    await write(pending.operation);
    if (stashing && focused?.id === id) void loadStash(focused);
    if (!id) saveLocal('role', role);
    pendingWrite = null;
    saveLocal('pending-write', null);
    attachments.clear(key, images);
    if (drafts[key]?.trim() === text) delete drafts[key];
    saveLocal('drafts', drafts);
    if (draftKey() === key && $('composer').value.trim() === text) $('composer').value = '';
    if (!id && draftKey() === key && !list.deleted.has(agentId)) location.hash = `agent/${agentId}`;
    else if (focused?.id === id && following) keepFollowing();
  } catch (error) {
    if (error.status && error.status < 500 && error.status !== 409) {
      pendingWrite = null;
      saveLocal('pending-write', null);
    }
    // A deleted agent takes its draft with it.
    if (list.deleted.has(agentId)) return;
    if (images.length && error.status === 404 && error.code === 'not_found') {
      toast('An attachment expired or was deleted. Remove it and attach it again.', null, agentId);
      return;
    }
    const retry = () => {
      if (draftKey() !== key || $('composer').value.trim() !== text || attachments.pending()) return;
      if (JSON.stringify(attachments.content()) !== JSON.stringify(images)) return;
      const option = { steer: null, queue: $('queue'), stash: $('stash') }[mode];
      $('composer-form').requestSubmit(option);
    };
    toast(
      `${error.message} Your draft is kept.`,
      { label: 'Retry', run: retry },
      agentId,
    );
  } finally {
    sending = false;
    renderHeader();
  }
}

async function loadStash(view) {
  const { id, controller } = view;
  if (controller.signal.aborted) return;
  try {
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]);
    const read = await readStash(id, signal);
    if (controller.signal.aborted) return;
    view.stashSupported = !!read;
    if (read) view.log.stash.snapshot(read.data, read.revision);
    if (view.ready) scheduleRender(false);
    return read;
  } catch {
    if (!controller.signal.aborted)
      toast('Could not load stashed messages.', { label: 'Retry', run: () => loadStash(view) }, id);
  }
}

function resetMessageLists() {
  delivery.close();
  $('stash-dialog').close();
  $('open-stash').hidden = true;
  queueView.reset();
  stashView.reset();
}

function renderMessageLists(queued) {
  const changes = queues.get(focused.id)?.messages;
  const messages = changes ? changes.apply(queued) : queued;
  const edit = messageEdits.get(focused.id);
  if (edit && !edit.saving) {
    if (edit.resource === 'stash') {
      if (canStash() && !focused.log.stash.get(edit.id)) stashEditGone(edit);
    } else if (!messages.some((message) => message.id === edit.id)) finishEdit(edit);
  }
  queueView.render(messages, !isSubagent(), {
    trace,
    canStash: canStash(),
    editing: activeEdit(),
  });
  renderStash();
}

function renderStash() {
  const changes = queues.get(focused.id)?.stash;
  const stash = canStash() ? focused.log.stashedMessages() : [];
  const messages = changes ? changes.apply(stash) : stash;
  const button = $('open-stash');
  const count = messages.length;
  if (!count) $('stash-dialog').close();
  button.hidden = !count;
  if (!count) return;
  if ($('stash-count').textContent !== String(count)) {
    $('stash-count').textContent = count;
    button.setAttribute('aria-label', `Open stash, ${count} ${count === 1 ? 'message' : 'messages'}`);
  }
  if ($('stash-dialog').open)
    stashView.render(messages, true, { working: canInterrupt(), editing: activeEdit() });
}

function queueOf(agent, resource) {
  if (!queues.has(agent)) queues.set(agent, {});
  const lists = queues.get(agent);
  if (!lists[resource]) {
    lists[resource] = new QueueChanges(
      agent,
      (read, source) => {
        if (focused?.id !== agent) return retireQueue(agent);
        if (read) focused.log[source].snapshot(read.data, read.revision);
        scheduleRender(false);
      },
      resource,
    );
  }
  return lists[resource];
}

function retireQueue(agent) {
  const lists = queues.get(agent);
  if (lists && focused?.id !== agent && Object.values(lists).every((list) => !list.changes.length))
    queues.delete(agent);
}

async function changeQueue(resource, kind, id, argument, retry) {
  if (!focused?.ready || isSubagent() || (resource === 'stash' && !canStash())) return;
  const agent = focused.id;
  const edit = messageEdits.get(agent);
  if (kind !== 'move' && edit?.resource === resource && edit.id === id) return;
  const queue = queueOf(agent, resource);
  try {
    const result = retry ? queue.send(retry) : queue[kind](id, argument);
    scheduleRender(false);
    await result;
  } catch (error) {
    const change = queue.failed(kind, id);
    const run = () => {
      if (focused?.id !== agent || queue.failed(kind, id) !== change) return;
      changeQueue(resource, kind, id, argument, change);
    };
    toast(queueError(error, kind), change && { label: 'Retry', run }, agent);
  } finally {
    if (focused?.id === agent) scheduleRender(false);
  }
}

function queueError(error, kind) {
  if (unsupported(error)) return 'Fleet could not find this message or action. Refresh and try again.';
  if (!error.uncertain) return error.message;
  const change = { edit: 'edit', remove: 'removal', move: 'move', transfer: 'transfer' }[kind];
  return `Could not confirm the ${change}. Retry to confirm it.`;
}

/** The edit itself keys a temporary set of uploads. The draft can keep uploading separately. */
function startEdit(resource, message) {
  if (!message || message.removing || sending || isSubagent() || activeEdit()) return;
  const agent = focused.id;
  if (messageEdits.has(agent)) {
    $('stash-dialog').close();
    toggleTrace();
    $('composer').focus({ preventScroll: true });
    toast('Finish editing the background message first.', null, agent);
    return;
  }
  saveDraft();
  delivery.close();
  $('stash-dialog').close();
  queueView.open = null;
  const { id, content, origin } = message;
  const text = messageText(content);
  const edit = { agent, resource, id, text, content, task: fromTask(origin), error: '' };
  messageEdits.set(agent, edit);
  const input = $('composer');
  input.value = text;
  attachments.restore(edit, content.filter(isAttachment));
  edit.files = attachments.content();
  scheduleRender(false);
  input.focus({ preventScroll: true });
  input.setSelectionRange(text.length, text.length);
}

function finishEdit(edit, saved = false) {
  if (!edit || edit.saving) return;
  if (activeEdit() === edit) $('composer').value = drafts[edit.agent] || '';
  messageEdits.delete(edit.agent);
  const queue = queues.get(edit.agent)?.[edit.resource];
  queue?.forget(queue.failed('edit', edit.id));
  attachments.finishEdit(edit, saved || edit.uncertain);
  scheduleRender(false);
  renderHeader();
}

function stashEditGone(edit) {
  if (edit.gone) return;
  edit.gone = true;
  edit.uncertain = false;
  edit.error = 'This message left the stash. Save your changes as a new stashed message or cancel.';
}

async function saveEdit() {
  const edit = activeEdit();
  if (!edit || edit.saving || $('save-edit').disabled || attachments.pending()) return;
  const { agent, id, resource, text } = edit;
  const queue = queueOf(agent, resource);
  const files = attachments.content();
  const changedFiles = JSON.stringify(files) !== JSON.stringify(edit.files);
  if (!edit.gone && !changedFiles && text === messageText(edit.content)) return finishEdit(edit);

  const current = focused.log[resource].get(id);
  const latest = current && queue.apply([current])[0]?.content;
  if (!latest && !edit.gone) {
    if (resource === 'stash') stashEditGone(edit);
    else finishEdit(edit);
    renderHeader();
    return;
  }
  const content = editedContent(
    edit.gone ? edit.content : latest,
    text,
    changedFiles ? files : undefined,
  );
  if (!content.length) {
    edit.error = 'The attachments changed. Add text or a file to save this message.';
    renderHeader();
    return;
  }
  edit.saving = true;
  edit.error = '';
  renderHeader();
  try {
    let saved;
    if (edit.gone) {
      edit.copy ??= prepareDelivery(agent, { id: newId(), mode: 'stash', content });
      await write(edit.copy);
      if (focused?.id === agent) void loadStash(focused);
      saved = true;
    } else {
      const retry = queue.failed('edit', id);
      const result = retry ? queue.send(retry) : queue.edit(id, content);
      scheduleRender(false);
      saved = await result;
    }
    edit.saving = false;
    if (!saved && resource === 'stash') stashEditGone(edit);
    else return finishEdit(edit, saved);
  } catch (error) {
    edit.saving = false;
    edit.uncertain = !error.status || error.status >= 500;
    if (!edit.uncertain) edit.copy = null;
    edit.error = edit.uncertain
      ? 'Could not confirm the edit. Retry to confirm it.'
      : queueError(error, 'edit');
    if (activeEdit() !== edit && !list.deleted.has(agent)) toast(edit.error, null, agent);
  }
  if (focused?.id === agent) {
    scheduleRender(false);
    renderHeader();
  }
}

function titleError(message) {
  $('title-error').textContent = message;
  $('title-error').hidden = !message;
}

function renderTitleEditor() {
  const edit = titleEdit;
  if (!edit) return;
  $('title-input').disabled = edit.saving || !!edit.operation;
  $('title-clear').disabled = edit.saving || !!edit.operation;
  $('title-save').disabled = edit.saving || edit.conflict;
  $('title-save').textContent = edit.saving
    ? 'Saving…'
    : edit.operation
      ? 'Retry save'
      : 'Save title';
  $('title-reload').hidden = !edit.conflict;
  $('title-reload').disabled = edit.saving;
  $('title-form').setAttribute('aria-busy', String(edit.saving));
}

function openTitleEditor() {
  if (!focused?.log.metadata || isSubagent()) return;
  titleEdit = new TitleEdit(newestMetadata(list.agents.get(focused.id), focused.log.metadata));
  $('title-input').value = titleEdit.value;
  titleError('');
  renderTitleEditor();
  $('title-dialog').showModal();
  $('title-input').focus();
  $('title-input').select();
}

function applyTitleRead(id, response) {
  if (focused?.id !== id) return;
  focused.log.update({ agent: response.data }, response.revision);
  renderSidebar();
}

async function reloadTitle(edit = titleEdit) {
  if (!edit) return;
  edit.saving = true;
  renderTitleEditor();
  try {
    const response = await edit.refresh();
    applyTitleRead(edit.id, response);
    if (titleEdit !== edit) return;
    const current = edit.current ? `“${edit.current}”` : 'no title';
    titleError(
      `The title changed elsewhere to ${current}. Your draft is kept. Review it, then save again.`,
    );
  } catch (error) {
    if (titleEdit === edit)
      titleError(
        'Could not load the current title. Your draft is kept. Load it before saving again.',
      );
  } finally {
    edit.saving = false;
    if (titleEdit === edit) renderTitleEditor();
  }
}

async function saveTitle(event) {
  event.preventDefault();
  const edit = titleEdit;
  if (!edit || edit.saving || edit.conflict) return;
  edit.value = $('title-input').value;
  edit.saving = true;
  titleError('');
  renderTitleEditor();
  try {
    await edit.save();
    if (titleEdit === edit) {
      $('title-dialog').close();
      titleEdit = null;
    }
    // Reads and subscriptions can race. Merge the read instead of optimistically
    // assigning a title with an invented revision or collection version.
    if (focused?.id === edit.id) {
      try {
        applyTitleRead(
          edit.id,
          await request(`/agents/${edit.id}`, {
            signal: AbortSignal.timeout(15_000),
          }),
        );
      } catch {
        /* The agent subscription delivers the saved title. */
      }
    }
  } catch (error) {
    if (titleEdit !== edit) return;
    if (error.status === 412) await reloadTitle(edit);
    else
      titleError(
        edit.operation
          ? 'Could not confirm the change. Your draft is kept; retry this save to confirm it.'
          : `${error.message} Your draft is kept.`,
      );
  } finally {
    edit.saving = false;
    if (titleEdit === edit) renderTitleEditor();
  }
}

async function setInbox(state, until) {
  const summary = focused && list.agents.get(focused.id);
  if (!summary || isSubagent() || inboxWriting) return;
  const operation = prepareWrite(
    `/agents/${summary.id}/inbox`,
    { state, ...(until !== undefined && { until }) },
    { method: 'PUT', version: summary.version },
  );
  inboxWriting = true;
  $('snooze-error').hidden = true;
  renderHeader();
  try {
    await write(operation);
    $('snooze-dialog').close();
    if (focused?.id === summary.id) {
      const next = list.focusAfterInboxChange(summary, state);
      if (next !== summary.id) location.hash = next ? `agent/${next}` : 'new';
    }
  } catch (error) {
    const message =
      error.status === 412 ? 'This agent changed. Review its state and try again.' : error.message;
    if (state === 'snoozed' && $('snooze-dialog').open) {
      $('snooze-error').textContent = message;
      $('snooze-error').hidden = false;
    } else toast(message);
  } finally {
    inboxWriting = false;
    renderHeader();
  }
}

async function setPinned(pinned) {
  const summary = focused && list.agents.get(focused.id);
  if (!summary || isSubagent() || inboxWriting) return;
  const metadata = newestMetadata(summary, focused.log.metadata);
  const operation = prepareWrite(
    `/agents/${summary.id}/pinned`,
    { pinned },
    { method: 'PUT', version: metadata.metadata_version },
  );
  inboxWriting = true;
  renderHeader();
  try {
    await write(operation);
  } catch (error) {
    if (error.status === 412)
      toast('This agent changed.', { label: 'Retry', run: () => void setPinned(pinned) });
    else toast(error.message);
  } finally {
    inboxWriting = false;
    renderHeader();
  }
}

function isWorking(view, summary) {
  return (
    summary.inbox === 'busy' ||
    view.log.activity.turn === 'active' ||
    view.log.tools.values().length > 0
  );
}

function confirmAgentDelete() {
  const summary = focused && list.agents.get(focused.id);
  if (!summary || isSubagent() || agentDeletion) return;
  // A request outlives its dialog, so reopening shows it rather than sending another.
  const deletion = deletions.get(summary.id) || new AgentDeletion(summary.id);
  deletions.set(summary.id, deletion);
  const confirmation = renderConfirmation(document.body, {
    title: `Delete ${title(summary)}?`,
    description: deletionText(isWorking(focused, summary)),
    label: deletion.label(),
    busy: deletion.deleting,
    onConfirm: () => void deleteAgent(deletion),
  });
  confirmation.dialog.onclose = () => {
    removeClosed(confirmation.dialog);
    if (agentDeletion?.confirmation === confirmation) agentDeletion = null;
    if (focused?.id === deletion.id) $('inbox-button').focus({ preventScroll: true });
  };
  agentDeletion = { deletion, confirmation };
}

/** The agent leaves once Fleet confirms, or once the collection reports it removed. */
async function deleteAgent(deletion) {
  if (deletion.deleting) return;
  const sent = deletion.send();
  renderDeletion(deletion);
  try {
    await sent;
    agentsRemoved(list.delete(deletion.id));
  } catch (error) {
    if (!deletion.uncertain && deletions.get(deletion.id) === deletion)
      deletions.delete(deletion.id);
    if (!list.deleted.has(deletion.id)) renderDeletion(deletion, deletionError(error, deletion));
  }
}

/** A subagent is only deleted with its root, so a missing subagent means its tree is gone. */
function deleteTree(id) {
  const root = list.root(id);
  return [...(root ? list.delete(root) : []), ...list.delete(id)];
}

function renderDeletion(deletion, message = '') {
  const label = deletion.label();
  if (agentDeletion?.deletion === deletion)
    agentDeletion.confirmation.update({ label, busy: deletion.deleting, message });
  else if (message) toast(message);
}

/** Drops deleted agents from this browser, and leaves the open one. */
function agentsRemoved(ids, elsewhere = false) {
  if (!ids.length) return;
  const removed = new Set(ids);
  for (const id of ids) forgetAgent(id);
  let requested = false;
  if (agentDeletion && removed.has(agentDeletion.deletion.id)) {
    const { deletion, confirmation } = agentDeletion;
    requested = deletion.deleting || deletion.uncertain;
    confirmation.dialog.close();
  }
  if (removed.has(focused?.id ?? subagentsPage?.id)) {
    if (focused) focused.deleted = true;
    history.replaceState(null, '', '#new');
    route();
    // Typing must not carry on into the new-agent draft.
    const active = document.activeElement;
    if (!active?.getClientRects().length || $('main').contains(active) || active === document.body)
      $('header-title').focus({ preventScroll: true });
    if (elsewhere && !requested) toast('This agent was deleted.');
  }
  renderSidebar();
}

/** Other windows share local storage, so only this agent's entries change there. */
function forgetAgent(id) {
  agentsKnown.delete(id);
  queues.delete(id);
  const edit = messageEdits.get(id);
  if (edit) {
    messageEdits.delete(id);
    attachments.finishEdit(edit, edit.saving || edit.uncertain);
  }
  delete drafts[id];
  const saved = readLocal('drafts', {});
  if (Object.hasOwn(saved, id)) {
    delete saved[id];
    saveLocal('drafts', saved);
  }
  attachments.forget(id);
  forgetPendingWrite(id);
  for (const element of [...$('toasts').children])
    if (element.dataset.agent === id) element.remove();
  deletions.delete(id);
  bookmarks.delete(id);
  leftForSubagents.delete(id);
  forgetSubagents(id);
  resumes.delete(id);
  interrupting.delete(id);
  stoppingBackground.delete(id);
  dismissNotifications(id);
}

function forgetPendingWrite(id) {
  if (pendingWrite?.agentId === id) pendingWrite = null;
  if (readLocal('pending-write', null)?.agentId === id) saveLocal('pending-write', null);
}

/** Closes the drawer on small screens. A docked sidebar stays as the user left it. */
function closeSidebar() {
  document.body.classList.remove('sidebar-open');
  document.body.classList.toggle('sidebar-collapsed', sidebarCollapsed);
  const hidden = mobile.matches || sidebarCollapsed;
  $('open-sidebar').setAttribute('aria-expanded', String(!hidden));
  $('main').inert = false;
  $('sidebar').inert = hidden;
  placeStatus(false);
}

/**
 * Opens the drawer or shows the docked sidebar, and moves focus into it. Opened with a tap,
 * a click or a swipe, the focus draws no ring.
 */
function openSidebar(pointer = false) {
  if (mobile.matches) {
    document.body.classList.add('sidebar-open');
    $('open-sidebar').setAttribute('aria-expanded', 'true');
    $('main').inert = true;
    $('sidebar').inert = false;
    placeStatus(true);
  } else dockSidebar(true);
  if (pointer) focusQuietly($('close-sidebar'));
  else $('close-sidebar').focus({ preventScroll: true });
}

function hideSidebar(pointer = false) {
  if (mobile.matches) closeSidebar();
  else dockSidebar(false);
  if (pointer) focusQuietly($('open-sidebar'));
  else $('open-sidebar').focus({ preventScroll: true });
}

/** Shows or hides the docked sidebar on larger screens, and remembers the choice. */
function dockSidebar(shown) {
  if (sidebarCollapsed === !shown) return;
  sidebarCollapsed = !shown;
  saveLocal('sidebar-collapsed', sidebarCollapsed);
  slide($('sidebar'), closeSidebar);
}

populateIcons();
void rolePicker.load().then(showRoleTitles);
$('composer').value = drafts.new || '';
$('open-stash').onclick = () => {
  if (!canStash()) return;
  $('stash-dialog').showModal();
  renderStash();
};
$('stash-dialog').onclose = () => {
  if ($('stash-dialog').open) return;
  pauseMedia($('stash-dialog'));
  stashView.open = null;
  $('stash-notices').replaceChildren();
};
$('cancel-edit').onclick = () => finishEdit(activeEdit());
$('save-edit').onclick = saveEdit;
let pickerKey;
$('attach-media').onclick = () => {
  pickerKey = draftKey();
  $('media-files').click();
};
$('media-files').onchange = () => {
  if ((pickerKey === undefined || pickerKey === draftKey()) && !$('attach-media').disabled)
    attachments.add([...$('media-files').files]);
  pickerKey = undefined;
  $('media-files').value = '';
};
$('composer').addEventListener('paste', (event) => {
  const files = [...(event.clipboardData?.files || [])].filter((file) =>
    /^(image|audio|video)\//.test(file.type) || /\.(mp3|m4a|mp4|wav)$/i.test(file.name),
  );
  if ($('attach-media').disabled || !files.length) return;
  event.preventDefault();
  attachments.add(files);
});
$('composer-form').addEventListener('dragover', (event) => {
  if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
});
$('composer-form').addEventListener('drop', (event) => {
  if (!event.dataTransfer?.files.length) return;
  event.preventDefault();
  if (!$('attach-media').disabled) attachments.add([...event.dataTransfer.files]);
});
$('composer-form').addEventListener('submit', sendMessage);
$('send').onclick = () => {
  if ($('send').type === 'button' && !$('send').disabled) void interruptAgent();
};
// Pressing a composer button leaves the keyboard up.
for (const button of [$('send'), $('save-edit'), $('cancel-edit')])
  button.addEventListener('pointerdown', (event) => {
    if (event.isPrimary && event.button === 0 && document.activeElement === $('composer'))
      event.preventDefault();
  });
$('composer').addEventListener('input', () => {
  saveDraft();
  renderHeader();
});
$('composer-form').addEventListener(
  'keydown',
  (event) => {
    // The previous draft may have returned while the reader is still holding Enter.
    if (event.repeat && event.key === 'Enter' && !event.shiftKey) event.preventDefault();
  },
  { capture: true },
);
$('composer').addEventListener('keydown', (event) => {
  if (event.defaultPrevented || event.isComposing) return;
  if (event.key === 'Escape' && activeEdit()) {
    event.preventDefault();
    finishEdit(activeEdit());
    return;
  }
  if (event.key === 'Enter' && event.altKey && !event.shiftKey) {
    event.preventDefault();
    if (!activeEdit()) $('composer-form').requestSubmit($('queue'));
  } else if (
    event.key === 'Enter' &&
    !event.isComposing &&
    !event.shiftKey &&
    (event.metaKey || event.ctrlKey || !matchMedia('(pointer: coarse)').matches)
  ) {
    event.preventDefault();
    $('composer-form').requestSubmit();
  }
});
$('title-form').addEventListener('submit', saveTitle);
$('title-clear').onclick = () => {
  $('title-input').value = '';
  $('title-input').focus();
};
$('title-reload').onclick = () => void reloadTitle();
$('title-dialog').addEventListener('close', () => {
  if (!$('title-dialog').open) titleEdit = null;
});
// Escape, a tap outside or a drag must not close a dialog under a write still in flight.
$('title-dialog').oncancel = (event) => {
  if (titleEdit?.saving) event.preventDefault();
};
$('snooze-dialog').oncancel = (event) => {
  if (inboxWriting) event.preventDefault();
};
$('older-events').onclick = loadOlder;
$('retry-stall').onclick = () => void resumeStalled();
$('more-settled').onclick = loadSettled;
for (const button of $('agent-shelf').children)
  button.onclick = () =>
    showAgents(button.dataset.view === sidebarView ? 'pending' : button.dataset.view);
$('background').addEventListener('click', showCall);
// A message from a background task leads to the call that sent it.
$('events').addEventListener('click', showCall);
// The header of a call's Subagents page returns to the call. Back returns to where the reader was.
$('header-parent').addEventListener('click', (event) => {
  const modified =
    event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
  returnToCall = !modified && subagentsPage?.call != null ? subagentsPage : null;
});
$('trace').onclick = toggleTrace;
// Opening a row's details or a fold is reading, so new activity stops pulling the view to the end.
// This runs first, while the row is as it was.
$('events').addEventListener(
  'click',
  (event) => {
    const row = event.target.closest('summary')?.parentElement;
    if (!row?.matches('.trace-row, .turn-fold')) return;
    if (row.matches('.turn-fold') ? isOpen(row) : row.open) return;
    stopGlide();
    scrolledBack = true;
    if (!following) return;
    following = seekingEnd = false;
    updateJump();
  },
  true,
);
function chooseInbox(choice) {
  inboxMenu.close();
  $('inbox-button').focus({ preventScroll: true });
  choice();
}
// The item is a link, so it navigates as the menu closes.
$('open-subagents').onclick = () => inboxMenu.close();
$('rename').onclick = () => chooseInbox(openTitleEditor);
$('stop-background').onclick = () => chooseInbox(() => void stopBackground());
$('delete-agent').onclick = () => chooseInbox(confirmAgentDelete);
$('pin').onclick = () =>
  chooseInbox(() => {
    const summary = list.agents.get(focused.id);
    void setPinned(newestMetadata(summary, focused.log.metadata).pinned == null);
  });
for (const item of document.querySelectorAll('[data-inbox]'))
  item.onclick = () => chooseInbox(() => void setInbox(item.dataset.inbox));
for (const item of document.querySelectorAll('[data-snooze]'))
  item.onclick = () =>
    chooseInbox(() => {
      let until = Date.now() + Number(item.dataset.snooze) * 60_000;
      if (item.dataset.snooze === 'tomorrow') {
        const date = new Date();
        date.setDate(date.getDate() + 1);
        date.setHours(9, 0, 0, 0);
        until = date.getTime();
      }
      void setInbox('snoozed', until);
    });
$('snooze-choose').onclick = () =>
  chooseInbox(() => {
    $('snooze-error').hidden = true;
    const input = $('snooze-time');
    const nextHour = new Date();
    nextHour.setHours(nextHour.getHours() + 1, 0, 0, 0);
    input.min = localDateTime(new Date());
    input.value = localDateTime(nextHour);
    input.setCustomValidity('');
    $('snooze-dialog').showModal();
    input.focus();
    try {
      input.showPicker?.();
    } catch {
      // The field stays usable when the browser cannot open its picker.
    }
  });
function localDateTime(date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}
$('snooze-time').oninput = () => $('snooze-time').setCustomValidity('');
$('snooze-custom').onclick = () => {
  const input = $('snooze-time');
  const until = new Date(input.value).getTime();
  input.setCustomValidity(
    !Number.isFinite(until) || until <= Date.now() ? 'Choose a time in the future.' : '',
  );
  if (input.reportValidity()) void setInbox('snoozed', until);
};
for (const button of document.querySelectorAll('[data-close]'))
  button.onclick = () => $(button.dataset.close).close();
$('settings').onclick = () => {
  if ($('settings-skills').hidden) findSkills();
  if ($('settings-usage').hidden) findUsage();
  $('settings-dialog').showModal();
};
/** Skills are listed under Settings when Fleet stores them. */
function findSkills() {
  listSkills().then(
    (skills) => ($('settings-skills').hidden = !skills),
    () => {},
  );
}
findSkills();
/** Usage is listed under Settings when Fleet records it. */
function findUsage() {
  hasUsage().then(
    (recorded) => ($('settings-usage').hidden = !recorded),
    () => {},
  );
}
findUsage();
$('refresh-usage').onclick = () => usagePage?.refresh();
// A link to the page already open changes no address, so the dialog is closed here.
for (const link of $('settings-dialog').querySelectorAll('a'))
  link.onclick = () => $('settings-dialog').close();
// A click with no detail came from a key.
$('open-sidebar').onclick = (event) => openSidebar(event.detail > 0);
$('close-sidebar').onclick = $('backdrop').onclick = (event) => hideSidebar(event.detail > 0);
enableSidebarSwipe(
  () => openSidebar(true),
  () => hideSidebar(true),
);
enableSheets();
mobile.addEventListener('change', closeSidebar);
$('jump-latest').onclick = () => {
  focused.moved = true;
  toLatest(true);
};
scrollArea.addEventListener(
  'scroll',
  () => {
    const top = scrollArea.scrollTop;
    $('main').classList.toggle('scrolled', top > 2);
    if (top === placedTop) return;
    placedTop = null;
    // Scrolling up stops following; returning to the end resumes it.
    if (distanceFromEnd(scrollArea) <= 2) {
      following = true;
      seekingEnd = scrolledBack = false;
    } else if (top < lastScrollTop - 1) {
      following = seekingEnd = false;
      scrolledBack = true;
    }
    lastScrollTop = top;
    updateJump();
  },
  { passive: true },
);
// Only the reader's own scrolling keeps chat and trace from returning to their exact positions.
const readerMoved = (event) => {
  if (focused && (event.type !== 'pointerdown' || event.target === scrollArea))
    focused.moved = true;
};
for (const type of ['wheel', 'touchmove', 'keydown', 'pointerdown'])
  scrollArea.addEventListener(type, readerMoved, { passive: true });
// Keyboard, composer growth and late images change the space without a render.
new ResizeObserver(keepPinned).observe(scrollArea);
$('conversation').addEventListener('load', keepFollowing, true);
window.addEventListener('hashchange', route);
window.addEventListener('online', () => {
  connectivity.restart();
  updateConnection();
  reconnect();
});
window.addEventListener('offline', updateConnection);
window.addEventListener('pagehide', saveDraft);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  // Returning to the page reconnects; give it a fresh chance before reporting a problem.
  connectivity.restart();
  if (focused) dismissNotifications(focused.id);
});
enableNotifications($('notifications'), $('notifications-toggle'), $('notifications-note'));
document.addEventListener('keydown', (event) => {
  // Escape closes an open dialog or menu first, which returns focus to what opened it.
  if (document.querySelector('dialog[open], :popover-open')) return;
  if (event.key === 'Escape' && document.body.classList.contains('sidebar-open')) hideSidebar();
  if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key === 'b') {
    event.preventDefault();
    if ($('sidebar').inert) openSidebar();
    else hideSidebar();
  }
  if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === 'o') {
    event.preventDefault();
    location.hash = 'new';
  }
  if (event.key === 'Tab' && mobile.matches && document.body.classList.contains('sidebar-open')) {
    const items = [...$('sidebar').querySelectorAll('a, button, input, summary')].filter(
      (element) => !element.disabled && element.getClientRects().length,
    );
    if (event.shiftKey && document.activeElement === items[0]) {
      event.preventDefault();
      items.at(-1).focus();
    } else if (!event.shiftKey && document.activeElement === items.at(-1)) {
      event.preventDefault();
      items[0].focus();
    }
  }
});
setInterval(() => {
  renderSidebar();
  // A stall's deadline gains or loses its day at midnight.
  if (isStalled(focused?.log.activity)) scheduleRender(false);
  void focused?.stalls?.reread();
  refreshSubagents();
}, 60_000);
route();
void connectList();
