import { request } from './api.js';

export const HOUR = 3_600_000;

/**
 * The periods Usage shows, each ending with the bar in progress. Day is the last 24 UTC hours,
 * which are local hours where the offset from UTC is whole hours. Week and Month are local
 * calendar days, which last 23 or 25 hours across a daylight saving change. Year is local
 * calendar months, totalled from days.
 */
export const periods = {
  day: { label: 'Day', title: 'Last 24 hours', count: 24 },
  week: { label: 'Week', title: 'Last 7 days', count: 7 },
  month: { label: 'Month', title: 'Last 30 days', count: 30 },
  year: { label: 'Year', title: 'Last 12 months', count: 12 },
};

/** The bars `period` shows at `now`, oldest first, each from `start` until `end`. */
export function periodBuckets(period, now = Date.now()) {
  const { count } = periods[period];
  const today = new Date(now);
  const first = count - 1;
  const at =
    period === 'day'
      ? (index) => now - (now % HOUR) + (index - first) * HOUR
      : period === 'year'
        ? (index) => new Date(today.getFullYear(), today.getMonth() + index - first, 1).getTime()
        : (index) =>
            new Date(
              today.getFullYear(),
              today.getMonth(),
              today.getDate() + index - first,
            ).getTime();
  return Array.from({ length: count }, (_, index) => ({ start: at(index), end: at(index + 1) }));
}

const groups = 'model,role,kind';

/**
 * The `GET /usage` queries for a period's bars. Fleet starts days at one offset from UTC, so
 * days are read in parts that each keep the offset local midnight has, split at the first
 * midnight after a daylight saving change. Each part reads whole local days.
 */
export function usageQueries(period, buckets) {
  const from = buckets[0].start;
  const until = buckets.at(-1).end;
  if (period === 'day') return [{ from, until, group_by: groups, interval: 'hour' }];
  const queries = [];
  const first = new Date(from);
  for (let index = 0; ; index++) {
    const day = new Date(first.getFullYear(), first.getMonth(), first.getDate() + index);
    const time = day.getTime();
    if (time >= until) break;
    const offset = -day.getTimezoneOffset();
    const last = queries.at(-1);
    if (last?.utc_offset === offset) continue;
    if (last) last.until = time;
    queries.push({ from: time, until, group_by: groups, interval: 'day', utc_offset: offset });
  }
  return queries;
}

/** Whether Fleet records usage, from Fleet #81. */
export async function hasUsage(signal) {
  try {
    await request('/usage?from=0&until=0', { signal });
    return true;
  } catch (error) {
    if (error.status === 404) return false;
    throw error;
  }
}

/**
 * The usage of `period` at `now`, as its bars and the totals in them. `rows` is null when Fleet
 * does not record usage.
 */
export async function readUsage(period, signal, now = Date.now()) {
  const buckets = periodBuckets(period, now);
  try {
    const parts = await Promise.all(
      usageQueries(period, buckets).map(async (query) => {
        const { data } = await request(`/usage?${new URLSearchParams(query)}`, { signal });
        return placeTotals(buckets, data, query.from);
      }),
    );
    return { period, buckets, rows: parts.flat() };
  } catch (error) {
    if (error.status === 404) return { period, buckets, rows: null };
    throw error;
  }
}

/** The bar whose time holds `time`, or -1. */
export function bucketIndex(buckets, time) {
  let low = 0;
  let high = buckets.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (time < buckets[middle].start) high = middle - 1;
    else if (time >= buckets[middle].end) low = middle + 1;
    else return middle;
  }
  return -1;
}

/**
 * Fleet's totals as rows in the bar that holds their start. A day of 25 hours comes back as a
 * day and an hour, which both fall in it. Where local midnight is skipped, a day starts after
 * its midnight at the new offset, so a total that starts before `from`, the start of its query,
 * belongs to the bar at `from`. `model` is a key that is empty for an unknown model.
 */
export function placeTotals(buckets, totals, from = -Infinity) {
  return totals.flatMap((total) => {
    const bucket = bucketIndex(buckets, Math.max(total.start, from));
    if (bucket < 0) return [];
    return [
      {
        bucket,
        model: modelKey(total.model),
        role: total.role ?? '',
        kind: total.kind,
        input: total.input,
        output: total.output,
        cacheRead: total.cache_read,
        tokens: total.input + total.output,
        calls: total.requests,
      },
    ];
  });
}

const modelKey = (model) => (model ? JSON.stringify([model.provider_id, model.model_id]) : '');

/**
 * Each model's name, its ID, and its provider as `detail` when another provider has a model of
 * the same ID.
 */
export function modelNames(rows) {
  const keys = new Set(rows.map((row) => row.model));
  const providers = new Map();
  for (const key of keys) {
    if (!key) continue;
    const [, id] = JSON.parse(key);
    providers.set(id, (providers.get(id) ?? 0) + 1);
  }
  return new Map(
    [...keys].map((key) => {
      if (!key) return [key, modelName(key)];
      const [provider, id] = JSON.parse(key);
      return [key, providers.get(id) > 1 ? { name: id, detail: provider } : { name: id }];
    }),
  );
}

/** A model named by its ID alone, as when no other provider has a model of that ID. */
export function modelName(key) {
  return key ? { name: JSON.parse(key)[1] } : { name: 'Unknown model' };
}

/** The figures of `rows` together. Compaction counts within the totals as well. */
export function sumRows(rows) {
  const sum = {
    tokens: 0,
    input: 0,
    output: 0,
    cacheRead: 0,
    calls: 0,
    compaction: 0,
    compactions: 0,
  };
  for (const row of rows) {
    sum.tokens += row.tokens;
    sum.input += row.input;
    sum.output += row.output;
    sum.cacheRead += row.cacheRead;
    sum.calls += row.calls;
    if (row.kind !== 'compaction') continue;
    sum.compaction += row.tokens;
    sum.compactions += row.calls;
  }
  return sum;
}

/** The share of input read from cache, or null without input. */
export const cacheShare = ({ input, cacheRead }) => (input > 0 ? cacheRead / input : null);

/** The share of tokens spent on compaction, or null without tokens. */
export const compactionShare = ({ tokens, compaction }) =>
  tokens > 0 ? compaction / tokens : null;

/**
 * The models or roles in `rows` by their tokens, the largest first, and how many of them the
 * chart shows on their own. The rest are folded into one more series, Other, unless only one
 * would be folded, which is then shown instead.
 */
export function rankSeries(rows, dimension, limit = 5) {
  const tokens = new Map();
  for (const row of rows)
    tokens.set(row[dimension], (tokens.get(row[dimension]) ?? 0) + row.tokens);
  const ranked = [...tokens]
    .map(([key, value]) => ({ key, tokens: value }))
    .sort((a, b) => b.tokens - a.tokens || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return { ranked, shown: ranked.length > limit + 1 ? limit : ranked.length };
}

/**
 * Each bar's tokens by series, in the order of `ranked`, with Other last when the chart folds
 * any. Bars without usage are kept, with no tokens and no calls, so they show as gaps.
 */
export function stackBuckets(rows, count, dimension, { ranked, shown }) {
  const slot = new Map(ranked.map(({ key }, index) => [key, Math.min(index, shown)]));
  const size = shown + (ranked.length > shown ? 1 : 0);
  const bars = Array.from({ length: count }, () => ({
    values: Array(size).fill(0),
    rows: [],
  }));
  for (const row of rows) {
    const bar = bars[row.bucket];
    bar.values[slot.get(row[dimension])] += row.tokens;
    bar.rows.push(row);
  }
  return bars.map(({ values, rows }) => ({ values, ...sumRows(rows) }));
}

/**
 * Palette slots for the series a chart shows, given in rank order. `memory` holds the slot each
 * key had before, so a model or role keeps its color while the page is open. A key ranked above
 * another takes their shared slot. New keys take free slots that no key has had, if any are left.
 */
export function assignSlots(keys, memory, size) {
  const slots = [];
  const taken = new Set();
  for (const [index, key] of keys.entries()) {
    const slot = memory.get(key);
    if (slot !== undefined && !taken.has(slot)) {
      slots[index] = slot;
      taken.add(slot);
    }
  }
  const used = new Set(memory.values());
  for (const [index, key] of keys.entries()) {
    if (slots[index] !== undefined) continue;
    const free = Array.from({ length: size }, (_, slot) => slot).filter((slot) => !taken.has(slot));
    const slot = free.find((candidate) => !used.has(candidate)) ?? free[0];
    slots[index] = slot;
    taken.add(slot);
    used.add(slot);
    memory.set(key, slot);
  }
  return slots;
}

/** The top of a chart's scale: the next round number at or above `value`. */
export function scaleMax(value) {
  if (value <= 0) return 0;
  const power = 10 ** Math.floor(Math.log10(value));
  return [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((step) => step * power >= value) * power;
}

/** A number of tokens in a few characters, such as 1.2M, or in words with `long`. */
export function formatTokens(value, { long = false, locale } = {}) {
  return new Intl.NumberFormat(locale, {
    notation: 'compact',
    compactDisplay: long ? 'long' : 'short',
  }).format(value);
}

export function formatExact(value, locale) {
  return new Intl.NumberFormat(locale).format(value);
}

/** A count of calls, written out until it grows long. */
export function formatCount(value, locale) {
  return value < 10_000 ? formatExact(value, locale) : formatTokens(value, { locale });
}

/**
 * A share as a percentage, with a decimal below 10%. A share that rounds to 0% or 100% without
 * being either is written as beyond the nearest figure that isn't.
 */
export function formatShare(share, locale) {
  const percent = (value, digits) =>
    new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: digits }).format(
      value,
    );
  if (share > 0 && share < 0.001) return `<${percent(0.001, 1)}`;
  if (share < 1 && share >= 0.995) return `>${percent(0.99, 0)}`;
  return percent(share, share > 0 && share < 0.1 ? 1 : 0);
}

const formats = {
  day: { weekday: 'short', hour: 'numeric', minute: '2-digit' },
  week: { weekday: 'short', month: 'short', day: 'numeric' },
  month: { weekday: 'short', month: 'short', day: 'numeric' },
  year: { month: 'long', year: 'numeric' },
};

/** When a bar's usage happened, in the device's locale and time zone. */
export function bucketTime(period, { start, end }, locale) {
  const format = new Intl.DateTimeFormat(locale, formats[period]);
  return period === 'day' ? format.formatRange(start, end) : format.format(start);
}

/** When bar `index` of `buckets` happened. The last was in progress when read, so it is so far. */
export function barTime(period, buckets, index, locale) {
  const time = bucketTime(period, buckets[index], locale);
  return index === buckets.length - 1 ? `${time}, so far` : time;
}

/**
 * The labels under a period's bars, empty where a label would crowd its neighbors. Hours are
 * labelled every six, and the last 30 days every seventh day back from today.
 */
export function axisLabels(period, buckets, locale) {
  const last = buckets.length - 1;
  return buckets.map(({ start }, index) => {
    const date = new Date(start);
    if (period === 'day') {
      if (date.getHours() % 6) return '';
      // A 24-hour clock reads as a time with its minutes, as 18:00. A 12-hour clock has AM or PM.
      const { hourCycle } = new Intl.DateTimeFormat(locale, { hour: 'numeric' }).resolvedOptions();
      const clock = ['h23', 'h24'].includes(hourCycle);
      return new Intl.DateTimeFormat(locale, {
        hour: clock ? '2-digit' : 'numeric',
        ...(clock || date.getMinutes() ? { minute: '2-digit' } : {}),
      }).format(date);
    }
    if (period === 'week')
      return new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(date);
    if (period === 'month')
      return (last - index) % 7
        ? ''
        : new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(date);
    return new Intl.DateTimeFormat(locale, { month: 'short' }).format(date);
  });
}
