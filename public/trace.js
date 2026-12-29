import { messageCall } from './queue.js';
import { compare } from './state.js';
import { briefEntries, briefValue, compactText } from './values.js';

export function inputSummary(input) {
  if (typeof input === 'string') {
    try {
      return inputSummary(JSON.parse(input));
    } catch {
      return compactText(input);
    }
  }
  if (!input) return '';
  for (const key of [
    'command',
    'cmd',
    'path',
    'file_path',
    'filename',
    'query',
    'url',
    'pattern',
    'title',
  ]) {
    if (input[key] !== undefined) return compactText(briefValue(input[key]));
  }
  return compactText(briefEntries(input));
}

export function toolLabel(call) {
  return call.toolkit ? `${call.toolkit} · ${call.tool}` : call.tool;
}

function turnSummary(reason) {
  switch (reason) {
    case 'refused':
      return 'Request refused';
    case 'interrupted':
      return 'Interrupted';
    case 'tool_requested':
      return 'Ended at tool’s request';
    default:
      return 'Turn completed';
  }
}

function contentText(content = []) {
  return content
    .map((block) => (block.type === 'text' ? block.text : `[${block.type}]`))
    .join('\n\n');
}

/** Structured output on a line. Empty output is still output, and is named as such. */
function structuredSummary(value) {
  if (value === '') return 'Empty text';
  const summary = compactText(briefEntries(value)) || briefValue(value);
  return summary === 'empty' || summary === 'empty list'
    ? `E${summary.slice(1)}`
    : summary;
}

export function outputSummary(output) {
  const text = contentText(output.content);
  return (
    compactText(text) ||
    (output.structured_content != null && structuredSummary(output.structured_content)) ||
    (output.is_error ? 'Tool returned an error' : 'No output')
  );
}

/**
 * How Trace names call `id`: its tool and a summary of its arguments. Null when the call is
 * neither loaded nor running.
 */
export function callName(events, tools, id) {
  for (const event of events) {
    if (event.status === 'deleted' || event.payload.type !== 'model_response') continue;
    const call = event.payload.output.find(
      (block) => block.type === 'tool_call' && block.id === id,
    );
    if (call) return { name: toolLabel(call), summary: inputSummary(call.input) };
  }
  const running = tools.find((tool) => tool.id === id);
  return running ? { name: toolLabel(running), summary: '' } : null;
}

/**
 * Async calls the server reports as pending, oldest first. Calls outside the loaded history come
 * first, without arguments. A loaded result means the call has finished. `subagents` gives the
 * number of agents each call has created, by call ID.
 */
export function backgroundCalls(events, tools = [], subagents = new Map()) {
  const calls = new Map();
  const finished = new Set();
  for (const event of events) {
    if (event.status === 'deleted') continue;
    if (event.payload.type === 'model_response') {
      event.payload.output.forEach((block, index) => {
        if (block.type === 'tool_call') calls.set(block.id, { block, cursor: event.cursor, index });
      });
    } else if (event.payload.type === 'tool_result') finished.add(event.payload.call_id);
  }
  const order = (a, b) => {
    const [x, y] = [calls.get(a.id), calls.get(b.id)];
    if (x && y) return compare(x.cursor, y.cursor) || x.index - y.index;
    return !!x - !!y || a.id.localeCompare(b.id);
  };
  return tools
    .filter((tool) => tool.status === 'pending' && tool.is_async && !finished.has(tool.id))
    .map((tool) => {
      const loaded = calls.get(tool.id);
      return {
        id: tool.id,
        name: toolLabel(tool),
        summary: loaded ? inputSummary(loaded.block.input) : '',
        loaded: !!loaded,
        subagents: subagents.get(tool.id) || 0,
      };
    })
    .sort(order);
}

/**
 * A display projection only: never fold results or previews into the durable event cache.
 * `subagents` gives the number of agents each call has created, by call ID.
 */
export function traceRows(
  events,
  tools = [],
  preview = null,
  subagents = new Map(),
  activity = {},
) {
  const ordered = events
    .filter((event) => event.status !== 'deleted')
    .sort((a, b) => compare(a.cursor, b.cursor));
  const pending = new Map(
    tools.filter((tool) => tool.status === 'pending').map((tool) => [tool.id, tool]),
  );
  const stopping = (tool) =>
    tool.interrupt_pending ||
    (activity.interrupt_pending &&
      (!tool.is_async || activity.interrupt_includes_async_tool_calls));
  const calls = new Set();
  const detaches = new Map();
  const results = new Map();
  for (const event of ordered) {
    if (event.payload.type === 'model_response') {
      for (const block of event.payload.output) if (block.type === 'tool_call') calls.add(block.id);
    } else if (event.payload.type === 'tool_call_detached') {
      if (!detaches.has(event.payload.call_id)) detaches.set(event.payload.call_id, event);
    } else if (event.payload.type === 'tool_result') {
      results.set(event.payload.call_id, event);
    }
  }

  function toolRow(call, event = null, streaming = false) {
    const id = call.id;
    const result = results.get(id);
    const named = call.tool ? call : pending.get(id);
    return {
      key: `tool:${id}`,
      kind: 'tool',
      name: named?.tool ? toolLabel(named) : 'Tool',
      summary:
        inputSummary(call.input) ||
        (event || streaming ? '' : `Call ${id} · earlier call not loaded`),
      status: result
        ? result.payload.output.is_error
          ? 'error'
          : 'complete'
        : streaming
          ? 'generating'
          : pending.has(id)
            ? stopping(pending.get(id))
              ? 'stopping'
              : 'pending'
            : 'unavailable',
      subagents: subagents.get(id) || 0,
      call,
      event,
      detach: detaches.get(id),
      result,
    };
  }

  function outputRows(output, event, inputCursor) {
    return output.map((block, index) => {
      const streaming = !event;
      const previewKey = `preview:${inputCursor}:${block.index ?? index}`;
      const base = {
        key: event ? `event:${event.cursor}:${index}` : previewKey,
        previewKey,
        event,
        block,
        streaming,
      };
      switch (block.type) {
        case 'tool_call':
          return toolRow(block, event, streaming);
        case 'provider_tool_call':
          return {
            ...base,
            key: `provider:${block.call_id}`,
            kind: 'provider_tool',
            name: block.name,
            text: block.content || '',
            summary: compactText(block.content),
            status: streaming ? 'running' : 'provider',
          };
        case 'text':
          return {
            ...base,
            kind: 'text',
            text: block.text,
            summary: compactText(block.text) || (streaming ? 'Writing…' : 'Empty response'),
          };
        case 'reasoning': {
          const text = block.content || block.text || '';
          return {
            ...base,
            kind: 'reasoning',
            text,
            summary:
              compactText(text) ||
              (streaming
                ? 'Thinking…'
                : block.redacted_content
                  ? 'Reasoning hidden by provider'
                  : 'No reasoning text'),
          };
        }
        default:
          return {
            ...base,
            kind: 'unknown',
            text: JSON.stringify(block, null, 2),
            summary: block.type,
          };
      }
    });
  }

  const rows = [];
  const orphans = new Set();
  let previousCursor = null;
  for (const event of ordered) {
    const payload = event.payload;
    const base = { key: `event:${event.cursor}`, kind: payload.type, event };
    switch (payload.type) {
      case 'model_response':
        if (payload.output.length) rows.push(...outputRows(payload.output, event, previousCursor));
        else rows.push({ ...base, kind: 'text', text: '', summary: 'No visible output' });
        break;
      case 'tool_call_detached':
      case 'tool_result':
        // A history page can start between a call and its result. Keep the result visible;
        // the same key will move to the original call's position when it is loaded.
        if (!calls.has(payload.call_id) && !orphans.has(payload.call_id)) {
          orphans.add(payload.call_id);
          rows.push(toolRow({ ...pending.get(payload.call_id), id: payload.call_id }));
        }
        break;
      case 'input': {
        const text = contentText(payload.content);
        const call = messageCall(payload.origin);
        // A message from a background task names the call that sent it, once that is known.
        const from = call !== null && { id: call, ...callName(ordered, tools, call) };
        rows.push({
          ...base,
          text,
          summary: compactText(text) || 'Empty message',
          ...(from && { from, name: from.name }),
        });
        break;
      }
      case 'turn_end':
        rows.push({
          ...base,
          reason: payload.reason,
          summary: turnSummary(payload.reason),
          text: payload.reason === 'refused' ? payload.message : '',
        });
        break;
      case 'compaction':
        rows.push({
          ...base,
          summary: 'Context compacted',
          text: `Through event ${payload.last_event} · ${payload.input.length} retained inputs`,
        });
        break;
      default:
        rows.push({
          ...base,
          kind: 'unknown',
          summary: payload.type,
          text: JSON.stringify(payload, null, 2),
        });
    }
    previousCursor = event.cursor;
  }

  // Pending calls may predate the loaded history. Do not invent arguments or a start time.
  // Async ones are listed with the other running async calls instead.
  for (const tool of pending.values()) {
    if (!calls.has(tool.id) && !orphans.has(tool.id) && !tool.is_async) rows.push(toolRow(tool));
  }
  const obsolete =
    preview &&
    ordered.some(
      (event) =>
        compare(event.cursor, preview.input_cursor) > 0 &&
        ['model_response', 'compaction', 'turn_end'].includes(event.payload.type),
    );
  if (preview?.status === 'streaming' && !obsolete) {
    const known = new Set(rows.map((row) => row.key));
    for (const row of outputRows(
      [...preview.output].sort((a, b) => a.index - b.index),
      null,
      preview.input_cursor,
    )) {
      if (!known.has(row.key)) rows.push(row);
    }
  }
  return rows;
}
