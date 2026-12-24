import { node, icon, copyButton, contentText, contentAttachments, isAttachment, pauseMedia, relativeTime } from './render.js';
import { childStatus, subagentsPath } from './subagents.js';
import { outputSummary } from './trace.js';
import { renderValue } from './value-view.js';

const statuses = {
  generating: ['Preparing call', 'clock'],
  streaming: ['Streaming'],
  running: ['Running on provider'],
  pending: ['Running', 'clock'],
  stopping: ['Stopping', 'stop'],
  complete: ['Completed', 'check'],
  error: ['Tool error', 'close'],
  unavailable: ['Result unavailable', 'code'],
  provider: ['Ran on provider', 'check'],
};
const kinds = {
  input: ['Your message', 'arrow-up'],
  text: ['Agent response', 'spark'],
  reasoning: ['Reasoning', 'compass'],
  tool: ['Tool call', 'code'],
  provider_tool: ['Provider tool', 'code'],
  compaction: ['Context compacted', 'compass'],
  turn_end: ['Turn ended', 'check'],
  unknown: ['Event', 'code'],
};
// A message from a background task, which Fleet records as input from a tool call.
const task = ['Message from a background task', 'dot'];
const kindOf = (row) => {
  if (row.from) return task;
  if (row.reason === 'refused') return ['Turn ended', 'close'];
  if (row.reason === 'interrupted') return ['Turn ended', 'stop'];
  return kinds[row.kind];
};
const excerptLength = 12_000;

function setText(element, text) {
  if (element.textContent === text) return;
  // Appending streamed text keeps existing selections intact.
  const child = element.firstChild;
  if (child?.nodeType === 3 && element.childNodes.length === 1 && text.startsWith(child.data))
    child.appendData(text.slice(child.length));
  else element.textContent = text;
}

function rawEvents(row) {
  return [row.event, row.detach, row.result].filter(Boolean);
}

function metadata(row) {
  const parts = [];
  if (row.call) {
    parts.push(`Call ${row.call.id}`);
    if (row.call.is_async) parts.push('Async');
  }
  if (row.kind === 'provider_tool') parts.push(`Provider call ${row.block.call_id}`);
  if (row.from) parts.push(`From call ${row.from.id}`);
  const model = row.event?.payload.provenance?.model_id;
  if (model) parts.push(model);
  const events = rawEvents(row);
  if (events.length) parts.push(`Events ${events.map((event) => event.cursor).join(', ')}`);
  return parts.join(' · ');
}

/** A tool's output as text and attachments, then any structured output. */
function outputSections(output, { key, label, name, structuredLabel, structuredName }) {
  const values = [];
  const images = output.content.filter(isAttachment);
  const content = contentText(output.content.filter((block) => !isAttachment(block)));
  if (content || images.length || output.structured_content == null)
    values.push({
      key,
      label,
      name,
      text: content || (images.length ? '' : 'No output'),
      copy: !!content,
      images,
    });
  if (output.structured_content != null)
    values.push({
      key: `${key}-structured`,
      label: structuredLabel,
      name: structuredName,
      text: JSON.stringify(output.structured_content, null, 2),
      value: output.structured_content,
      copy: true,
    });
  return values;
}

function sections(row) {
  if (row.kind === 'tool') {
    const input = row.call.input;
    const detached = row.detach?.payload.output;
    const result = row.result?.payload.output;
    const values = [
      {
        key: 'arguments',
        label: row.status === 'generating' ? 'Arguments · generating' : 'Arguments',
        text:
          input === undefined
            ? 'Not in the loaded history. Load earlier messages to see them.'
            : typeof input === 'string'
              ? input || 'Waiting for arguments…'
              : JSON.stringify(input, null, 2),
        value: input !== null && typeof input === 'object' ? input : undefined,
        copy: !!input,
        note: !input,
      },
    ];
    if (detached) {
      const label = detached.is_error
        ? 'Continued in background with error'
        : 'Continued in background';
      values.push(
        ...outputSections(detached, {
          key: 'detached',
          label,
          name: 'background output',
          structuredLabel: `${label} · Structured output`,
          structuredName: 'structured background output',
        }),
      );
    }
    if (result) {
      values.push(
        ...outputSections(result, {
          key: 'result',
          label: result.is_error ? 'Error' : 'Result',
          name: 'result',
          structuredLabel: 'Structured output',
          structuredName: 'structured output',
        }),
      );
    } else if (row.status !== 'generating') {
      values.push({
        key: 'result',
        label: 'Result',
        text:
          row.status === 'pending'
            ? 'Running…'
            : row.status === 'stopping'
              ? 'Stopping…'
              : 'Result unavailable',
        copy: false,
        note: true,
      });
    }
    return values;
  }
  const label = kindOf(row)[0];
  const content = row.kind === 'input' ? row.event.payload.content : [];
  const placeholder =
    row.kind === 'provider_tool'
      ? row.streaming
        ? 'Running on provider…'
        : 'No readable content from provider'
      : row.summary;
  const text =
    row.kind === 'input'
      ? contentText(content.filter((block) => !isAttachment(block)))
      : row.text || placeholder;
  return [
    {
      key: 'content',
      label,
      text,
      copy: row.kind === 'input' ? !!text : !!row.text,
      note: row.kind !== 'input' && !row.text,
      prose: ['input', 'text', 'reasoning', 'turn_end'].includes(row.kind),
      images: content.filter(isAttachment),
    },
  ];
}

function updateSection(section) {
  const text = section.full ? section.text : section.text.slice(0, excerptLength);
  setText(section.pre, text);
  section.more.hidden = section.full || section.text.length <= excerptLength;
  section.more.textContent = `Show all ${section.text.length.toLocaleString()} characters`;
}

/**
 * Links to agents, keyed by ID so focus and position survive status updates. Only rows that
 * change are written, and a row that moves is the only one moved, so long lists stay cheap.
 */
export function renderAgentLinks(list, agents, agentTitle, roleTitle) {
  const listed = new Set(agents.map((agent) => agent.id));
  for (const item of [...list.children]) if (!listed.has(item.dataset.id)) item.remove();
  const old = new Map([...list.children].map((item) => [item.dataset.id, item]));
  let position = list.firstElementChild;
  for (const agent of agents) {
    let item = old.get(agent.id);
    if (!item) {
      item = node('li');
      item.dataset.id = agent.id;
      item.link = node('a', 'trace-agent');
      item.link.href = `#agent/${agent.id}`;
      item.link.dataset.agent = agent.id;
      item.dot = node('span', 'state-dot');
      item.dot.setAttribute('aria-hidden', 'true');
      item.name = node('span', 'trace-agent-title');
      item.roleName = node('span', 'trace-agent-role');
      const label = node('span', 'trace-agent-label');
      label.append(item.name, item.roleName);
      item.status = node('span', 'trace-agent-status');
      item.reason = node('span', 'trace-agent-reason');
      item.link.append(item.dot, label, item.status, icon('chevron'), item.reason);
      item.append(item.link);
    }
    const name = agentTitle(agent);
    // An untitled agent is already named after its role.
    const role = agent.title ? roleTitle(agent.role) : '';
    const { dot, time, label, reason } = childStatus(agent);
    const status = time ? `${label} · ${relativeTime(time)}` : label;
    const signature = [dot, name, role, status, reason].join('\n');
    if (item.signature !== signature) {
      item.signature = signature;
      item.dot.className = `state-dot ${dot}`;
      setText(item.name, name);
      setText(item.roleName, role);
      item.roleName.hidden = !role;
      setText(item.status, status);
      setText(item.reason, reason);
      item.reason.hidden = !reason;
      item.link.title = `Open ${name}`;
      item.link.setAttribute(
        'aria-label',
        [name, role, status, reason].filter(Boolean).join(' · '),
      );
    }
    // A row in the way that moved later is passed over here and placed when its turn comes.
    if (position && position !== item && position.nextElementSibling === item) position = item;
    if (item !== position) list.insertBefore(item, position);
    position = item.nextElementSibling;
  }
}

/** How Trace names the agents a call has created. */
export function subagentsText(count) {
  return `${count} ${count === 1 ? 'subagent' : 'subagents'}`;
}

/** The way from a call to the Subagents page of the agents it created, once it has any. */
function updateSubagents(element) {
  const { row } = element;
  if (!row.subagents) {
    element.subagents?.remove();
    return;
  }
  if (!element.subagents) {
    element.subagents = node('a', 'text-button trace-subagents');
    element.subagents.append(icon('subagents'), node('span', '', 'Subagents'), icon('chevron'));
  }
  const href = subagentsPath(element.agentId, row.call.id);
  if (element.subagents.getAttribute('href') !== href) element.subagents.href = href;
  element.subagents.title = `Show the ${subagentsText(row.subagents)} this call created`;
  if (element.body.firstChild !== element.subagents) element.body.prepend(element.subagents);
}

/** The way from a message to the call in Trace that sent it, named as Trace names calls. */
function updateOrigin(element) {
  const { row } = element;
  if (!row.from) {
    element.origin?.remove();
    return;
  }
  if (!element.origin) {
    element.origin = node('a', 'text-button trace-origin');
    element.origin.label = node('span');
    element.origin.append(icon('code'), element.origin.label, icon('chevron'));
  }
  const { id, name, summary } = row.from;
  setText(element.origin.label, [name || 'Show call', summary].filter(Boolean).join(' · '));
  const href = `#agent/${element.agentId}?call=${encodeURIComponent(id)}`;
  if (element.origin.getAttribute('href') !== href) element.origin.href = href;
  element.origin.dataset.call = id;
  element.origin.title = 'Show the call that sent this message';
  if (element.body.firstChild !== element.origin) element.body.prepend(element.origin);
}

function updateDetails(element) {
  if (!element.open) return;
  if (!element.body) {
    element.body = node('div', 'trace-detail');
    element.sections = new Map();
    element.footer = node('div', 'trace-detail-footer');
    element.meta = node('span', 'trace-meta');
    element.raw = node('button', 'text-button', 'Raw events');
    element.raw.type = 'button';
    element.raw.setAttribute('aria-haspopup', 'dialog');
    element.raw.onclick = () => {
      const events = rawEvents(element.row);
      document.getElementById('event-title').textContent =
        `Events ${events.map((event) => event.cursor).join(', ')}`;
      document.getElementById('event-detail').textContent = JSON.stringify(
        events.length === 1 ? events[0] : events,
        null,
        2,
      );
      document.getElementById('event-dialog').showModal();
    };
    element.footer.append(element.meta, element.raw);
    element.body.append(element.footer);
    element.append(element.body);
  }
  const keep = new Set();
  const values = sections(element.row);
  for (const [index, value] of values.entries()) {
    keep.add(value.key);
    let section = element.sections.get(value.key);
    if (!section) {
      section = node('section', 'trace-section');
      const heading = node('div', 'trace-section-heading');
      section.label = node('span');
      section.copy = copyButton(() => section.text, `Copy ${value.name || value.key}`);
      heading.append(section.label, section.copy);
      section.pre = node('pre');
      section.pre.tabIndex = 0;
      section.more = node('button', 'text-button trace-show-more');
      section.more.type = 'button';
      section.more.onclick = () => {
        section.full = true;
        updateSection(section);
        section.pre.focus({ preventScroll: true });
      };
      section.view = node('div', 'trace-value');
      section.view.tabIndex = -1;
      section.images = node('div');
      section.append(heading, section.pre, section.view, section.more, section.images);
      element.sections.set(value.key, section);
      // A detach can arrive after the result's placeholder is shown, and goes before it.
      const next = values
        .slice(index + 1)
        .map((later) => element.sections.get(later.key))
        .find(Boolean);
      element.body.insertBefore(section, next || element.footer);
    }
    section.text = value.text;
    setText(section.label, value.label);
    section.copy.hidden = !value.copy;
    // Arguments and structured output read as named values. Copying still gives their JSON.
    const structured = value.value !== undefined;
    // Arguments that finish streaming change from text to values. Focus goes with them.
    const focused = structured && document.activeElement === section.pre;
    section.view.hidden = !structured;
    if (section.view.signature !== (structured ? value.text : '')) {
      section.view.signature = structured ? value.text : '';
      section.view.replaceChildren(...(structured ? [renderValue(value.value)] : []));
    }
    section.pre.hidden = structured || !value.text;
    if (focused) section.view.focus({ preventScroll: true });
    section.pre.classList.toggle('trace-prose', !!value.prose && !value.note);
    section.pre.classList.toggle('trace-note', !!value.note);
    section.pre.setAttribute('aria-label', value.label);
    const images = value.images || [];
    const signature = JSON.stringify(images);
    if (section.images.signature !== signature) {
      section.images.replaceChildren(...contentAttachments(images));
      section.images.signature = signature;
    }
    if (structured) section.more.hidden = true;
    else updateSection(section);
  }
  for (const [key, section] of element.sections) {
    if (!keep.has(key)) {
      section.remove();
      element.sections.delete(key);
    }
  }
  updateSubagents(element);
  updateOrigin(element);
  setText(element.meta, metadata(element.row));
  element.raw.hidden = !rawEvents(element.row).length;
}

function createRow(expanded) {
  const element = node('details', 'trace-row');
  const summary = node('summary', 'trace-line');
  const chevron = node('span', 'trace-chevron');
  chevron.append(icon('chevron'));
  element.symbol = node('span', 'trace-symbol');
  element.toolName = node('span', 'trace-name');
  element.summary = node('span', 'trace-summary');
  element.subagentsCount = node('span', 'trace-subagents-count');
  element.subagentsCount.title = 'Subagents this call created';
  element.outcome = node('span', 'trace-outcome');
  summary.append(
    chevron,
    element.symbol,
    element.toolName,
    element.summary,
    element.subagentsCount,
    element.outcome,
  );
  element.append(summary);
  element.addEventListener('toggle', () => {
    if (!element.isConnected) return;
    if (!element.open) pauseMedia(element);
    if (element.open) expanded.add(element.dataset.key);
    else expanded.delete(element.dataset.key);
    updateDetails(element);
  });
  return element;
}

function updateRow(element, row, agentId) {
  element.agentId = agentId;
  element.row = row;
  element.dataset.key = row.key;
  element.dataset.kind = row.from ? 'task' : row.kind;
  element.dataset.status = row.status || (row.streaming ? 'streaming' : '');
  element.dataset.reason = row.reason || '';
  element.dataset.cursor = row.event?.cursor || row.detach?.cursor || row.result?.cursor || '';
  const [label, kindSymbol] = kindOf(row);
  const [status, statusSymbol] = statuses[element.dataset.status] || ['', kindSymbol];
  const symbol = statusSymbol || kindSymbol;
  if (element.symbol.dataset.icon !== symbol) {
    element.symbol.dataset.icon = symbol;
    element.symbol.replaceChildren(icon(symbol));
  }
  element.symbol.title = [label, status].filter(Boolean).join(' · ');
  element.symbol.setAttribute('aria-hidden', 'true');
  element.firstElementChild.title = element.symbol.title;
  setText(element.toolName, row.name || '');
  element.toolName.hidden = !row.name;
  setText(element.summary, row.summary);
  const subagents = row.subagents ? subagentsText(row.subagents) : '';
  setText(element.subagentsCount, subagents);
  element.subagentsCount.hidden = !subagents;
  let outcome = '';
  if (row.kind === 'tool') {
    outcome = row.result ? outputSummary(row.result.payload.output) : status;
    if (row.status === 'error') outcome = `Error · ${outcome}`;
  } else if (row.kind === 'provider_tool') {
    outcome = status;
  }
  setText(element.outcome, outcome);
  element.outcome.hidden = !outcome;
  element.outcome.title = outcome;
  element.firstElementChild.setAttribute(
    'aria-label',
    [label, row.name, status, row.summary, subagents, outcome !== status ? outcome : '']
      .filter(Boolean)
      .join(' · '),
  );
  updateDetails(element);
}

/** Draws Trace's rows for agent `agentId`, keeping open rows, focus and selections. */
export function renderTrace(container, rows, expanded, agentId) {
  if (container.dataset.view !== 'trace') {
    container.replaceChildren();
    container.dataset.view = 'trace';
  }
  const active = container.contains(document.activeElement) ? document.activeElement : null;
  const old = new Map([...container.children].map((element) => [element.dataset.key, element]));
  const keep = new Set();
  let position = container.firstElementChild;
  for (const row of rows) {
    let element = old.get(row.key) || old.get(row.previewKey);
    if (!element) {
      element = createRow(expanded);
      element.open = expanded.has(row.key);
    } else if (element.dataset.key !== row.key) {
      // Keep an open preview's DOM and disclosure state when its response commits.
      expanded.delete(element.dataset.key);
      if (element.open) expanded.add(row.key);
    }
    updateRow(element, row, agentId);
    keep.add(element);
    if (element !== position) container.insertBefore(element, position);
    position = element.nextElementSibling;
  }
  for (const element of [...container.children]) if (!keep.has(element)) element.remove();
  if (active?.isConnected && document.activeElement !== active)
    active.focus({ preventScroll: true });
}
