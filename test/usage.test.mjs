import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  HOUR,
  assignSlots,
  axisLabels,
  barTime,
  bucketTime,
  cacheShare,
  compactionShare,
  formatCount,
  formatShare,
  formatTokens,
  modelNames,
  periodBuckets,
  placeTotals,
  rankSeries,
  scaleMax,
  stackBuckets,
  sumRows,
  usageQueries,
} from '../public/usage.js';

// Daylight saving time in New York starts on March 8, 2026 and ends on November 1, 2026.
process.env.TZ = 'America/New_York';

const local = (...parts) => new Date(...parts).getTime();
const iso = (time) => new Date(time).toISOString();
const total = (start, figures = {}) => ({
  start,
  model: { provider_id: 'openai', model_id: 'gpt-5' },
  role: 'coder',
  kind: 'model_response',
  input: 100,
  output: 10,
  cache_read: 0,
  cache_write: 0,
  requests: 1,
  ...figures,
});

test('a day is the last 24 hours, ending with the hour in progress', () => {
  const now = Date.UTC(2026, 11, 8, 14, 25);
  const buckets = periodBuckets('day', now);
  assert.equal(buckets.length, 24);
  assert.equal(iso(buckets[0].start), '2026-12-07T15:00:00.000Z');
  assert.equal(iso(buckets.at(-1).end), '2026-12-08T15:00:00.000Z');
  assert.ok(buckets.every(({ start, end }) => end - start === HOUR));
  assert.deepEqual(usageQueries('day', buckets), [
    {
      from: buckets[0].start,
      until: buckets.at(-1).end,
      group_by: 'model,role,kind',
      interval: 'hour',
    },
  ]);
});

test('a week and a month are local days ending today, read at the local offset', () => {
  const now = local(2026, 11, 8, 9, 30);
  const week = periodBuckets('week', now);
  assert.equal(week.length, 7);
  assert.equal(week[0].start, local(2026, 11, 2));
  assert.equal(week.at(-1).end, local(2026, 11, 9));
  assert.deepEqual(usageQueries('week', week), [
    {
      from: local(2026, 11, 2),
      until: local(2026, 11, 9),
      group_by: 'model,role,kind',
      interval: 'day',
      utc_offset: -300,
    },
  ]);
  const month = periodBuckets('month', now);
  assert.equal(month.length, 30);
  assert.equal(month[0].start, local(2026, 10, 9));
});

test('days across a daylight saving change are read in parts at each offset', () => {
  const week = periodBuckets('week', local(2026, 2, 10, 12));
  // March 8 has 23 hours.
  assert.equal(week[4].end - week[4].start, 23 * HOUR);
  const queries = usageQueries('week', week);
  assert.deepEqual(
    queries.map(({ from, until, utc_offset }) => [iso(from), iso(until), utc_offset]),
    [
      ['2026-03-04T05:00:00.000Z', '2026-03-09T04:00:00.000Z', -300],
      ['2026-03-09T04:00:00.000Z', '2026-03-11T04:00:00.000Z', -240],
    ],
  );
  // November 1 has 25 hours. Fleet returns its last hour as a day of its own, which starts at
  // 23:00 local time and so falls in November 1.
  const autumn = periodBuckets('week', local(2026, 10, 3, 12));
  assert.equal(autumn[4].end - autumn[4].start, 25 * HOUR);
  const rows = placeTotals(autumn, [
    total(local(2026, 10, 1)),
    total(local(2026, 10, 1) + 24 * HOUR),
    total(local(2026, 10, 2)),
  ]);
  assert.deepEqual(
    rows.map(({ bucket }) => bucket),
    [4, 4, 5],
  );
});

test('a day whose midnight is skipped keeps its usage', () => {
  // In Santiago, September 6, 2026 starts at 01:00, when the offset changes from -4 to -3 hours.
  process.env.TZ = 'America/Santiago';
  try {
    for (const now of [local(2026, 8, 9, 12), local(2026, 8, 12, 12)]) {
      const week = periodBuckets('week', now);
      const day = week.findIndex(({ start }) => new Date(start).getDate() === 6);
      assert.equal(iso(week[day].start), '2026-09-06T04:00:00.000Z');
      const query = usageQueries('week', week).find(({ utc_offset }) => utc_offset === -180);
      assert.equal(query.from, week[day].start);
      // Fleet starts the day at midnight at the new offset, an hour before the day began.
      const rows = placeTotals(week, [total(Date.UTC(2026, 8, 6, 3))], query.from);
      assert.deepEqual(
        rows.map(({ bucket }) => bucket),
        [day],
      );
    }
  } finally {
    process.env.TZ = 'America/New_York';
  }
});

test('a year is local calendar months, with days totalled into their month', () => {
  const now = local(2026, 11, 8, 9);
  const buckets = periodBuckets('year', now);
  assert.equal(buckets.length, 12);
  assert.equal(buckets[0].start, local(2026, 0, 1));
  assert.equal(buckets.at(-1).end, local(2027, 0, 1));
  // Two changes of offset make three parts.
  assert.deepEqual(
    usageQueries('year', buckets).map(({ utc_offset }) => utc_offset),
    [-300, -240, -300],
  );
  const rows = placeTotals(buckets, [
    total(local(2026, 0, 31)),
    total(local(2026, 1, 1)),
    total(local(2026, 11, 31)),
    total(local(2025, 11, 31)),
  ]);
  assert.deepEqual(
    rows.map(({ bucket }) => bucket),
    [0, 1, 11],
  );
});

test('bars without usage are kept as gaps', () => {
  const buckets = periodBuckets('week', local(2026, 11, 8, 9));
  const rows = placeTotals(buckets, [total(local(2026, 11, 4), { requests: 3 })]);
  const bars = stackBuckets(rows, buckets.length, 'model', rankSeries(rows, 'model'));
  assert.deepEqual(
    bars.map(({ tokens, calls }) => [tokens, calls]),
    [
      [0, 0],
      [0, 0],
      [110, 3],
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
    ],
  );
});

test('beyond six series, all but the largest five fold into Other', () => {
  const rows = (count) =>
    Array.from({ length: count }, (_, index) => ({
      bucket: index % 2,
      model: '',
      role: `role-${index}`,
      kind: 'model_response',
      tokens: (index + 1) * 10,
      input: 0,
      output: 0,
      cacheRead: 0,
      calls: 1,
    }));
  const six = rankSeries(rows(6), 'role');
  assert.equal(six.shown, 6);
  assert.equal(six.ranked[0].key, 'role-5');
  const eight = rankSeries(rows(8), 'role');
  assert.equal(eight.shown, 5);
  assert.deepEqual(
    eight.ranked.map(({ key }) => key),
    ['role-7', 'role-6', 'role-5', 'role-4', 'role-3', 'role-2', 'role-1', 'role-0'],
  );
  const bars = stackBuckets(rows(8), 2, 'role', eight);
  // Other holds roles 0, 1 and 2, of 10, 20 and 30 tokens.
  assert.deepEqual(
    bars.map(({ values }) => values),
    [
      [0, 70, 0, 50, 0, 10 + 30],
      [80, 0, 60, 0, 40, 20],
    ],
  );
});

test('a model or role keeps its color while others come and go', () => {
  const memory = new Map();
  assert.deepEqual(assignSlots(['a', 'b', 'c'], memory, 6), [0, 1, 2]);
  // New keys take colors no key has had before reusing one.
  assert.deepEqual(assignSlots(['c', 'd'], memory, 6), [2, 3]);
  assert.deepEqual(assignSlots(['e', 'f', 'g'], memory, 6), [4, 5, 0]);
  // g took a's color, so a takes another color while g is shown.
  assert.deepEqual(assignSlots(['g', 'a'], memory, 6), [0, 1]);
  assert.equal(memory.get('c'), 2);
});

test('an unknown model and a model ID two providers share are named apart', () => {
  const rows = placeTotals(
    [{ start: 0, end: HOUR }],
    [
      total(0, { model: null }),
      total(0, { model: { provider_id: 'openai', model_id: 'gpt-5' } }),
      total(0, { model: { provider_id: 'azure', model_id: 'gpt-5' } }),
      total(0, { model: { provider_id: 'openai', model_id: 'o3' } }),
    ],
  );
  assert.deepEqual(
    [...modelNames(rows).values()],
    [
      { name: 'Unknown model' },
      { name: 'gpt-5', detail: 'openai' },
      { name: 'gpt-5', detail: 'azure' },
      { name: 'o3' },
    ],
  );
});

test('cache and compaction shares need input and tokens', () => {
  const rows = placeTotals(
    [{ start: 0, end: HOUR }],
    [
      total(0, { input: 800, output: 100, cache_read: 600 }),
      total(0, { kind: 'compaction', input: 90, output: 10, cache_read: 0 }),
    ],
  );
  const sum = sumRows(rows);
  assert.deepEqual(sum, {
    tokens: 1000,
    input: 890,
    output: 110,
    cacheRead: 600,
    calls: 2,
    compaction: 100,
    compactions: 1,
  });
  assert.equal(cacheShare(sum), 600 / 890);
  assert.equal(compactionShare(sum), 0.1);
  assert.equal(cacheShare({ input: 0, cacheRead: 0 }), null);
  assert.equal(compactionShare({ tokens: 0, compaction: 0 }), null);
});

test('numbers are short, with shares that never round to 0% or 100%', () => {
  const locale = 'en-US';
  assert.equal(formatTokens(0, { locale }), '0');
  assert.equal(formatTokens(950, { locale }), '950');
  assert.equal(formatTokens(1234, { locale }), '1.2K');
  assert.equal(formatTokens(1_234_567, { locale }), '1.2M');
  assert.equal(formatTokens(48_000_000_000, { locale }), '48B');
  assert.equal(formatTokens(1_234_567, { long: true, locale }), '1.2 million');
  assert.match(formatTokens(1_234_567, { locale: 'de-DE' }), /^1,2\sMio\.$/);
  assert.equal(formatCount(1204, locale), '1,204');
  assert.equal(formatCount(48_210, locale), '48K');
  assert.equal(formatShare(0, locale), '0%');
  assert.equal(formatShare(0.0004, locale), '<0.1%');
  assert.equal(formatShare(0.054, locale), '5.4%');
  assert.equal(formatShare(0.72, locale), '72%');
  assert.equal(formatShare(0.997, locale), '>99%');
  assert.equal(formatShare(1, locale), '100%');
});

test('a scale rounds up to a number that halves cleanly', () => {
  assert.equal(scaleMax(0), 0);
  assert.equal(scaleMax(7), 8);
  assert.equal(scaleMax(1_234_567), 1_500_000);
  assert.equal(scaleMax(14_200_000), 15_000_000);
  assert.equal(scaleMax(4_000_000), 4_000_000);
  assert.equal(scaleMax(5_100), 6_000);
});

test('times are in the device’s locale and time zone', () => {
  const locale = 'en-US';
  const day = periodBuckets('day', local(2026, 11, 8, 14, 25));
  assert.equal(bucketTime('day', day.at(-1), locale).replace(/\s/g, ' '), 'Tue, 2:00 – 3:00 PM');
  assert.deepEqual(axisLabels('day', day, locale).filter(Boolean), [
    '6 PM',
    '12 AM',
    '6 AM',
    '12 PM',
  ]);
  assert.deepEqual(axisLabels('day', day, 'en-GB').filter(Boolean), [
    '18:00',
    '00:00',
    '06:00',
    '12:00',
  ]);
  const month = periodBuckets('month', local(2026, 11, 8, 9));
  assert.equal(bucketTime('month', month.at(-1), locale), 'Tue, Dec 8');
  assert.deepEqual(axisLabels('month', month, locale).filter(Boolean), [
    'Nov 10',
    'Nov 17',
    'Nov 24',
    'Dec 1',
    'Dec 8',
  ]);
  const year = periodBuckets('year', local(2026, 11, 8, 9));
  assert.equal(bucketTime('year', year[0], locale), 'January 2026');
});

test('the bar in progress is marked as so far', () => {
  const locale = 'en-US';
  const week = periodBuckets('week', local(2026, 11, 8, 9));
  assert.equal(barTime('week', week, 6, locale), 'Tue, Dec 8, so far');
  assert.equal(barTime('week', week, 5, locale), 'Mon, Dec 7');
  const year = periodBuckets('year', local(2026, 11, 8, 9));
  assert.equal(barTime('year', year, 11, locale), 'December 2026, so far');
  assert.equal(barTime('year', year, 0, locale), 'January 2026');
});
