import { renderRoleError } from './role-view.js';
import { icon, node } from './render.js';
import {
  assignSlots,
  axisLabels,
  barTime,
  bucketTime,
  cacheShare,
  compactionShare,
  formatCount,
  formatExact,
  formatShare,
  formatTokens,
  modelName,
  modelNames,
  periods,
  rankSeries,
  readUsage,
  scaleMax,
  stackBuckets,
  sumRows,
} from './usage.js';

const palette = 6;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const motion = () => (reduced.matches ? 'auto' : 'smooth');
const plural = (count, word, written = formatCount(count)) =>
  `${written} ${count === 1 ? word : `${word}s`}`;
const dimensions = [
  ['model', 'Model'],
  ['role', 'Role'],
];
const listed = { model: 'Models', role: 'Roles' };
const other = { model: 'role', role: 'model' };
const units = { day: 'hour', week: 'day', month: 'day', year: 'month' };

// What the page shows is kept while the app is open, so it returns as it was left.
const shown = { period: 'week', by: 'model', filter: null, all: false };
// Each model and role keeps its color while the app is open.
const slots = { model: new Map(), role: new Map() };

let page = null;

/** Opens the usage page in `container`. */
export function openUsage(container) {
  const current = {
    container,
    title: 'Usage',
    body: node('div', 'usage-body'),
    data: null,
    chart: null,
    active: null,
    controller: null,
    events: new AbortController(),
  };
  current.refresh = () => load(current);
  page = current;
  current.body.append(...placeholder());
  container.replaceChildren(
    choice('Period', 'period', periodOptions(), shown.period, (period) => {
      shown.period = period;
      shown.all = false;
      void load(current);
    }),
    current.body,
  );
  // A tap elsewhere or Escape puts away what the chart showed.
  const { signal } = current.events;
  document.addEventListener(
    'pointerdown',
    (event) => {
      if (!current.chart?.plot.contains(event.target)) setActive(current, null);
    },
    { signal },
  );
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape') setActive(current, null);
    },
    { signal },
  );
  void load(current);
  return current;
}

export function closeUsage() {
  page?.controller?.abort();
  page?.events.abort();
  if (page) dropChart(page);
  page?.container.replaceChildren();
  page = null;
}

const periodOptions = () => Object.entries(periods).map(([value, { label }]) => [value, label]);

/**
 * Reads the period on show. What was drawn stays in place until the read completes, dimmed and
 * marked as loading once it is slow. Only the latest read changes the page.
 */
async function load(current) {
  current.controller?.abort();
  const controller = new AbortController();
  current.controller = controller;
  const latest = () =>
    page === current && current.controller === controller && !controller.signal.aborted;
  const { body } = current;
  if (!current.data) body.replaceChildren(...placeholder());
  body.setAttribute('aria-busy', 'true');
  const slow = setTimeout(() => {
    if (!latest()) return;
    if (!current.data) body.querySelector('.usage-waiting')?.replaceChildren('Loading…');
    else {
      body.classList.add('usage-loading');
      body.querySelector('.usage-caption')?.append(node('span', 'usage-pending', 'Loading…'));
    }
  }, 500);
  let data;
  let failure;
  try {
    data = await readUsage(shown.period, controller.signal);
  } catch (error) {
    failure = error;
  }
  clearTimeout(slow);
  if (!latest()) return;
  body.removeAttribute('aria-busy');
  body.classList.remove('usage-loading');
  if (!failure) {
    current.data = data;
    draw(current, { grow: true });
    return;
  }
  current.data = null;
  dropChart(current);
  renderRoleError(body, 'Could not load usage.', failure.message, () => void load(current));
}

/** The summary and chart before their first figures, at the size they will have. */
function placeholder() {
  const summary = node('section', 'usage-summary');
  summary.append(node('p', 'usage-caption', periods[shown.period].title));
  const card = node('div', 'usage-card usage-chart');
  const plot = node('div', 'usage-plot');
  plot.append(node('p', 'usage-waiting'));
  card.append(plot, node('div', 'usage-axis'));
  const section = node('section', 'usage-section');
  section.append(heading('Tokens'), card);
  return [summary, section];
}

/**
 * Draws the period read last, keeping focus on the control with the same key. A bar that is
 * gone leaves focus on the chart.
 */
function draw(current, { grow = false } = {}) {
  const { body, data } = current;
  const active = document.activeElement;
  const key = body.contains(active) && active.closest('[data-key]')?.dataset.key;
  dropChart(current);
  body.replaceChildren(...parts(current, data, grow));
  fitScale(body);
  if (!key) return;
  const target =
    body.querySelector(`[data-key="${CSS.escape(key)}"]`) ??
    (key.startsWith('bar:')
      ? current.chart?.buttons.find((button) => button.tabIndex === 0)
      : null);
  target?.focus({ preventScroll: true });
}

/**
 * Sizes the gutter beside the chart, which the cache trend shares, to the scale's widest figure.
 * Its width depends on the locale and font.
 */
function fitScale(body) {
  const widths = [...body.querySelectorAll('.usage-tick')].map(
    (tick) => tick.getBoundingClientRect().width,
  );
  body.style.setProperty('--gutter', `${Math.ceil(Math.max(0, ...widths))}px`);
}

function dropChart(current) {
  current.body.style.removeProperty('--gutter');
  current.chart?.resizing.disconnect();
  current.chart = null;
  current.active = null;
}

function parts(current, data, grow) {
  if (!data.rows)
    return [node('p', 'role-notice usage-notice', 'This Fleet doesn’t record usage.')];
  const { filter } = shown;
  const rows = filter ? data.rows.filter((row) => row[filter.dimension] === filter.key) : data.rows;
  const names = { model: modelNames(data.rows), role: null };
  const name = (dimension, key) =>
    dimension === 'model'
      ? (names.model.get(key) ?? modelName(key))
      : { name: key || 'Unknown role' };
  if (!rows.length) return [summary(current, null, filter && name(filter.dimension, filter.key))];
  const by = filter ? other[filter.dimension] : shown.by;
  const ranked = rankSeries(rows, by);
  const colors = assignSlots(
    ranked.ranked.slice(0, ranked.shown).map(({ key }) => key),
    slots[by],
    palette,
  );
  const series = ranked.ranked.map(({ key, tokens }, index) => {
    const { name: text, detail } = name(by, key);
    return {
      key,
      tokens,
      name: text,
      detail,
      label: detail ? `${text} (${detail})` : text,
      color: index < ranked.shown ? `var(--series-${colors[index]})` : 'var(--series-other)',
    };
  });
  const stacked = series.slice(0, ranked.shown);
  if (series.length > ranked.shown)
    stacked.push({ name: 'Other', label: 'Other', color: 'var(--series-other)' });
  const bars = stackBuckets(rows, data.buckets.length, by, ranked);
  const sum = sumRows(rows);
  const chosen = filter && { ...name(filter.dimension, filter.key), color: filterColor(filter) };
  return [
    summary(current, sum, chosen),
    chartSection(current, data, bars, stacked, by, grow),
    breakdown(current, series, by, sum, chosen),
    cacheSection(current, data, bars, sum),
    compactionCard(sum),
  ];
}

function filterColor({ dimension, key }) {
  const slot = slots[dimension].get(key);
  return slot === undefined ? 'var(--series-other)' : `var(--series-${slot})`;
}

/** The period's total, or why there is none, with the chosen model or role to clear. */
function summary(current, sum, chosen) {
  const element = node('section', 'usage-summary');
  element.setAttribute('aria-label', 'Total');
  const caption = node('p', 'usage-caption', periods[current.data.period].title);
  if (shown.filter) caption.append(clearButton(current, chosen));
  element.append(caption);
  if (!sum) {
    element.append(
      node('p', 'usage-total usage-none', 'No usage'),
      node(
        'p',
        'usage-figures',
        chosen
          ? `None for ${chosen.name} in this period.`
          : 'Fleet records usage from when it was updated to track it. Earlier use isn’t counted.',
      ),
    );
    return element;
  }
  const total = node('p', 'usage-total');
  const figure = node('span', 'usage-figure', formatTokens(sum.tokens));
  figure.title = `${formatExact(sum.tokens)} tokens`;
  total.append(figure, node('span', 'usage-unit', sum.tokens === 1 ? 'token' : 'tokens'));
  const figures = node('p', 'usage-figures');
  figures.append(
    exact(sum.input, 'input'),
    ' · ',
    exact(sum.output, 'output'),
    ' · ',
    plural(sum.calls, 'call'),
  );
  element.append(total, figures);
  return element;
}

function exact(value, label) {
  const element = node('span', '', `${formatTokens(value)} ${label}`);
  element.title = `${formatExact(value)} ${label}`;
  return element;
}

function clearButton(current, chosen) {
  const button = node('button', 'usage-filter');
  button.type = 'button';
  button.dataset.key = 'clear';
  button.append(
    node('span', 'sr-only', 'Show all, not just '),
    swatch(chosen.color),
    node(
      'span',
      'usage-filter-name',
      chosen.detail ? `${chosen.name} (${chosen.detail})` : chosen.name,
    ),
    icon('close'),
  );
  button.onclick = () => {
    const { dimension } = shown.filter;
    shown.by = dimension;
    shown.filter = null;
    shown.all = false;
    draw(current, { grow: true });
    current.body.querySelector(`[data-key="by:${dimension}"]`)?.focus({ preventScroll: true });
  };
  return button;
}

function heading(text, ...controls) {
  const element = node('div', 'role-section-heading usage-heading');
  element.append(node('h2', '', text), ...controls);
  return element;
}

/**
 * A choice of one of `options`, as radio buttons drawn side by side. `name` keys it, so focus
 * returns to it when the page is drawn again.
 */
function choice(label, name, options, value, onChange) {
  const group = node('fieldset', `usage-choice usage-${name}`);
  group.append(node('legend', 'sr-only', label));
  for (const [option, text] of options) {
    const item = node('label');
    const input = node('input');
    input.type = 'radio';
    input.name = `usage-${name}`;
    input.value = option;
    input.checked = option === value;
    input.dataset.key = `${name}:${option}`;
    input.onchange = () => input.checked && onChange(option);
    item.append(input, node('span', '', text));
    group.append(item);
  }
  return group;
}

function swatch(color) {
  const element = node('span', 'usage-swatch');
  element.style.setProperty('--color', color);
  return element;
}

/** Tokens over the period in stacked bars, one for each hour, day or month. */
function chartSection(current, data, bars, series, by, grow) {
  const toggle = shown.filter
    ? null
    : choice('Show by', 'by', dimensions, by, (value) => {
        shown.by = value;
        shown.all = false;
        draw(current, { grow: true });
      });
  const section = node('section', 'usage-section');
  section.append(heading('Tokens', ...(toggle ? [toggle] : [])));

  const card = node('div', 'usage-card usage-chart');
  const plot = node('div', 'usage-plot');
  const max = scaleMax(Math.max(...bars.map(({ tokens }) => tokens)));
  const scale = node('div', 'usage-scale');
  scale.ariaHidden = 'true';
  for (const level of [1, 0.5, 0]) {
    const line = node('span', 'usage-line');
    line.style.setProperty('--level', String(level));
    if (level && max) line.append(node('span', 'usage-tick', formatTokens(max * level)));
    scale.append(line);
  }

  const { buckets, period } = data;
  const unit = units[period];
  const group = node('div', `usage-bars${grow ? ' usage-grow' : ''}`);
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', `Tokens by ${unit}`);
  group.setAttribute('aria-describedby', 'usage-chart-summary');
  const buttons = bars.map((bar, index) => {
    const button = node('button', 'usage-bar');
    button.type = 'button';
    button.tabIndex = index === bars.length - 1 ? 0 : -1;
    button.dataset.index = String(index);
    button.dataset.key = `bar:${buckets[index].start}`;
    button.setAttribute('aria-label', barLabel(barTime(period, buckets, index), bar, series));
    const stack = node('span', 'usage-stack');
    stack.style.setProperty('--height', String(max ? bar.tokens / max : 0));
    if (bar.tokens) stack.classList.add('used');
    // Parts of a short bar are drawn without gaps, which would take all its height.
    if (bar.tokens < max * 0.05) stack.classList.add('short');
    for (const [slot, value] of bar.values.entries()) {
      if (!value) continue;
      const part = node('span', 'usage-part');
      part.style.setProperty('--color', series[slot].color);
      part.style.flexGrow = String(value);
      stack.append(part);
    }
    button.append(stack);
    return button;
  });
  group.append(...buttons);
  const tip = node('div', 'usage-tip');
  tip.ariaHidden = 'true';
  tip.hidden = true;
  plot.append(scale, group, tip);

  const axis = node('div', `usage-axis usage-axis-${period}`);
  axis.ariaHidden = 'true';
  const last = buckets.length - 1;
  for (const [index, text] of axisLabels(period, buckets).entries()) {
    const label = node('span', period === 'year' && (last - index) % 2 ? 'usage-minor' : '', text);
    axis.append(label);
  }
  const described = node('p', 'sr-only', chartSummary(data, bars));
  described.id = 'usage-chart-summary';
  card.append(plot, axis, described);
  section.append(card);

  // The figures move with their bar when the chart changes width.
  const resizing = new ResizeObserver(() => {
    if (current.active !== null) placeTip(tip, current.active, bars.length);
  });
  resizing.observe(plot);
  current.chart = { plot, group, buttons, tip, bars, series, data, trend: null, resizing };
  listen(current, group, buttons.length);
  return section;
}

function barLabel(time, bar, series) {
  if (!bar.calls) return `${time}, no usage`;
  const parts = bar.values.flatMap((value, slot) =>
    value ? [`${series[slot].label} ${formatTokens(value, { long: true })}`] : [],
  );
  const share = cacheShare(bar);
  return [
    `${time}, ${plural(bar.tokens, 'token', formatTokens(bar.tokens, { long: true }))}`,
    plural(bar.calls, 'call'),
    ...parts,
    ...(share === null ? [] : [`${formatShare(share)} of input from cache`]),
  ].join(', ');
}

function chartSummary({ period, buckets }, bars) {
  const used = bars.filter(({ calls }) => calls).length;
  const top = bars.reduce((best, bar, index) => (bar.tokens > bars[best].tokens ? index : best), 0);
  const had = `${used} of ${bars.length} ${units[period]}s had usage.`;
  if (!bars[top].tokens) return had;
  const most = formatTokens(bars[top].tokens, { long: true });
  return `${had} The most was ${bucketTime(period, buckets[top])}, with ${most} tokens.`;
}

/**
 * Pointing at a bar, touching it or sliding a finger across the chart shows that bar's figures.
 * The bar under a finger is found from where it is, so thin bars are as easy to reach.
 * Arrow keys move between bars.
 */
function listen(current, group, count) {
  const at = (event) => {
    const box = group.getBoundingClientRect();
    const index = Math.floor(((event.clientX - box.left) / box.width) * count);
    return Math.min(count - 1, Math.max(0, index));
  };
  const focused = () => {
    const index = document.activeElement?.closest('.usage-bar')?.dataset.index;
    return group.contains(document.activeElement) && index !== undefined ? Number(index) : null;
  };
  group.onpointerdown = (event) => {
    if (event.pointerType !== 'mouse') setActive(current, at(event));
  };
  group.onpointermove = (event) => {
    if (event.pointerType === 'mouse' || event.buttons) setActive(current, at(event));
  };
  group.onpointerleave = (event) => {
    if (event.pointerType === 'mouse') setActive(current, focused());
  };
  group.addEventListener('focusin', (event) => {
    const index = event.target.dataset.index;
    if (index === undefined) return;
    for (const button of current.chart.buttons) button.tabIndex = button === event.target ? 0 : -1;
    setActive(current, Number(index));
  });
  group.addEventListener('focusout', (event) => {
    if (!group.contains(event.relatedTarget)) setActive(current, null);
  });
  group.onkeydown = (event) => {
    const from = focused();
    const to = {
      ArrowLeft: from - 1,
      ArrowRight: from + 1,
      Home: 0,
      End: count - 1,
    }[event.key];
    if (from === null || to === undefined || to < 0 || to >= count) return;
    event.preventDefault();
    current.chart.buttons[to].focus();
  };
}

/** Shows the figures of bar `index`, or of none. */
function setActive(current, index) {
  if (current.active === index || !current.chart) return;
  current.active = index;
  const { group, buttons, tip, bars, series, data, trend } = current.chart;
  group.classList.toggle('usage-pointing', index !== null);
  for (const [at, button] of buttons.entries()) button.classList.toggle('active', at === index);
  for (const [at, bar] of (trend ?? []).entries()) bar.classList.toggle('active', at === index);
  trend?.[0]?.parentElement.classList.toggle('usage-pointing', index !== null);
  tip.hidden = index === null;
  if (index === null) return;
  const bar = bars[index];
  const lines = [node('p', 'usage-tip-time', barTime(data.period, data.buckets, index))];
  if (!bar.calls) lines.push(node('p', 'usage-tip-total', 'No usage'));
  else {
    lines.push(
      node(
        'p',
        'usage-tip-total',
        `${plural(bar.tokens, 'token', formatTokens(bar.tokens))} · ${plural(bar.calls, 'call')}`,
      ),
    );
    for (const [slot, value] of bar.values.entries()) {
      if (!value) continue;
      const line = node('p', 'usage-tip-line');
      line.append(
        swatch(series[slot].color),
        node('span', 'usage-tip-name', series[slot].label),
        node('span', 'usage-tip-value', formatTokens(value)),
      );
      lines.push(line);
    }
    const share = cacheShare(bar);
    if (share !== null)
      lines.push(node('p', 'usage-tip-cache', `${formatShare(share)} from cache`));
  }
  tip.replaceChildren(...lines);
  placeTip(tip, index, bars.length);
}

/**
 * Puts a bar's figures beside it, on a side where they fit, preferring the side with more room.
 * Where they fit on neither, they keep to the side with more room and may cover the bar.
 */
function placeTip(tip, index, count) {
  const plot = tip.parentElement;
  const width = plot.clientWidth;
  // The figures may reach into the scale's gutter and the card's padding.
  const style = getComputedStyle(plot);
  const right = width + parseFloat(style.marginRight) + 12;
  const left = -12;
  const column = width / count;
  const after = index * column + column + 4;
  const before = index * column - 4;
  tip.style.left = '0px';
  const size = tip.offsetWidth;
  const roomAfter = right - after;
  const roomBefore = before - left;
  const x =
    size <= roomAfter && (roomAfter >= roomBefore || size > roomBefore)
      ? after
      : size <= roomBefore
        ? before - size
        : roomAfter >= roomBefore
          ? right - size
          : left;
  tip.style.left = `${x}px`;
}

/** The models or roles of the period by tokens. Choosing one shows only its usage. */
function breakdown(current, series, by, sum, chosen) {
  const text = !shown.filter
    ? listed[by]
    : by === 'model'
      ? `Models used by ${chosen.name}`
      : `Roles using ${chosen.detail ? `${chosen.name} (${chosen.detail})` : chosen.name}`;
  const section = node('section', 'usage-section');
  section.append(heading(text));
  const list = node('ul', 'usage-card usage-list');
  list.setAttribute('aria-label', text);
  const limit = shown.all || series.length <= 10 ? series.length : 8;
  for (const item of series.slice(0, limit)) {
    const share = sum.tokens ? item.tokens / sum.tokens : 0;
    const row = node(shown.filter ? 'div' : 'button', 'usage-row');
    const name = node('span', 'usage-name', item.name);
    if (item.detail) name.append(' ', node('span', 'usage-detail', item.detail));
    const value = node('span', 'usage-value', formatTokens(item.tokens));
    value.title = `${formatExact(item.tokens)} tokens`;
    const meter = node('span', 'usage-meter');
    const fill = node('span');
    fill.style.setProperty('--share', String(share));
    fill.style.setProperty('--color', item.color);
    meter.append(fill);
    row.append(
      swatch(item.color),
      name,
      value,
      node('span', 'usage-share', formatShare(share)),
      meter,
    );
    if (!shown.filter) {
      row.type = 'button';
      row.dataset.key = `row:${item.key}`;
      row.onclick = () => {
        shown.filter = { dimension: by, key: item.key };
        shown.all = false;
        draw(current, { grow: true });
        const clear = current.body.querySelector('[data-key="clear"]');
        clear?.focus({ preventScroll: true });
        // The chosen usage shows above the list, so the page returns to it.
        clear?.closest('.usage-summary').scrollIntoView({ block: 'nearest', behavior: motion() });
      };
    }
    const entry = node('li');
    entry.append(row);
    list.append(entry);
  }
  section.append(list);
  if (limit < series.length) {
    const more = node('button', 'text-button usage-more', `Show all ${series.length}`);
    more.type = 'button';
    more.onclick = () => {
      shown.all = true;
      draw(current);
      // Rows that only show figures take focus here, so it stays where the list grew.
      const row = current.body.querySelectorAll('.usage-list .usage-row')[limit];
      if (row && row.tagName !== 'BUTTON') row.tabIndex = -1;
      row?.focus({ preventScroll: true });
    };
    section.append(more);
  }
  return section;
}

/** The share of input read from cache over the period, and in each bar beneath the chart's. */
function cacheSection(current, data, bars, sum) {
  const share = cacheShare(sum);
  const section = node('section', 'usage-section');
  section.append(heading('Cache'));
  const card = node('div', 'usage-card usage-stat');
  const figure = node('p', 'usage-stat-line');
  if (share === null) {
    figure.append(node('span', 'usage-stat-text', 'No input in this period'));
    card.append(figure);
    section.append(card);
    return section;
  }
  figure.append(
    node('span', 'usage-stat-figure', formatShare(share)),
    node('span', 'usage-stat-text', 'of input read from cache'),
  );
  const trend = node('div', 'usage-trend');
  const shares = bars.map(cacheShare);
  trend.setAttribute('role', 'img');
  trend.setAttribute('aria-label', trendLabel(data, shares));
  const columns = shares.map((value) => {
    const column = node('span', 'usage-trend-bar');
    if (value !== null) {
      const fill = node('span');
      fill.style.setProperty('--share', String(value));
      column.append(fill);
    }
    return column;
  });
  trend.append(...columns);
  const note = node(
    'p',
    'usage-stat-note',
    `${formatTokens(sum.cacheRead)} of ${formatTokens(sum.input)} input tokens`,
  );
  card.append(figure, trend, note);
  section.append(card);
  if (current.chart) current.chart.trend = columns;
  return section;
}

function trendLabel({ period, buckets }, shares) {
  const known = shares.flatMap((share, index) => (share === null ? [] : [{ share, index }]));
  const unit = units[period];
  if (known.length < 2) return `Share of input read from cache by ${unit}`;
  const low = known.reduce((a, b) => (b.share < a.share ? b : a));
  const high = known.reduce((a, b) => (b.share > a.share ? b : a));
  const at = ({ share, index }) => `${formatShare(share)} on ${bucketTime(period, buckets[index])}`;
  return `Share of input read from cache by ${unit}: lowest ${at(low)}, highest ${at(high)}`;
}

/** The share of tokens spent compacting context, kept to one line. */
function compactionCard(sum) {
  const share = compactionShare(sum);
  const card = node('div', 'usage-card usage-compaction');
  const label = node('span', 'usage-compaction-label', 'Compaction');
  const value = node(
    'span',
    'usage-compaction-value',
    !sum.compactions ? 'None' : share === null ? '' : `${formatShare(share)} of tokens`,
  );
  card.append(label, value);
  if (!sum.compactions) return card;
  const tokens = plural(sum.compaction, 'token', formatTokens(sum.compaction));
  const count = plural(sum.compactions, 'compaction');
  card.append(node('span', 'usage-compaction-note', `${tokens} in ${count}`));
  return card;
}
