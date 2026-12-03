import { node } from './render.js';
import { isBlock, isScalar } from './values.js';

const excerptLength = 12_000;
const firstRows = 50;
const moreRows = 500;
const depthLimit = 4;
// Rows laid out for one value before the rest waits behind a button or falls back to JSON.
const rowBudget = 1000;

function button(label, onclick) {
  const element = node('button', 'text-button value-more', label);
  element.type = 'button';
  element.onclick = onclick;
  return element;
}

function text(value) {
  const block = node('pre', 'value-block');
  block.tabIndex = 0;
  block.textContent = value.slice(0, excerptLength);
  if (value.length <= excerptLength) return block;
  const more = button(`Show all ${value.length.toLocaleString()} characters`, () => {
    block.textContent = value;
    more.remove();
    block.focus({ preventScroll: true });
  });
  const element = node('div');
  element.append(block, more);
  return element;
}

function scalar(value) {
  // Text that is empty or edged with spaces is quoted, so it can be told from nothing.
  if (typeof value === 'string' && value && value === value.trim())
    return node('span', 'value-text', value);
  return node(
    'span',
    'value-literal',
    typeof value === 'string' ? JSON.stringify(value) : String(value),
  );
}

/**
 * Adds the rows of a list or record a batch at a time. The rest wait behind the button in
 * `more`, so a huge value costs nothing until it is asked for. Rows go before `more` when it
 * sits among them.
 */
function rows(container, entries, row, budget, more) {
  let shown = 0;
  const reveal = (limit, spend) => {
    const first = shown;
    const until = Math.min(entries.length, shown + Math.max(1, Math.min(limit, spend.left)));
    for (; shown < until; shown++) {
      spend.left--;
      const element = row(entries[shown], spend);
      if (more.parentNode === container) more.before(element);
      else container.append(element);
    }
    const left = entries.length - shown;
    if (left) more.firstChild.textContent = `Show more (${left.toLocaleString()} left)`;
    else more.remove();
    return container.children[first];
  };
  more.append(
    button('', () => {
      const first = reveal(moreRows, { left: rowBudget });
      // The button moves or goes, so focus continues at the first row it revealed.
      first.tabIndex = -1;
      first.focus({ preventScroll: true });
    }),
  );
  reveal(firstRows, budget);
}

function list(values, depth, budget) {
  const element = node('ul', 'value-list');
  const row = (value, spend) => {
    const item = node('li');
    item.append(render(value, depth + 1, spend));
    return item;
  };
  const more = node('li', 'value-rest');
  element.append(more);
  rows(element, values, row, budget, more);
  return element;
}

/** A few short items, set apart so the list is not taken for one piece of text. */
function items(values) {
  const element = node('ul', 'value-items');
  for (const value of values) {
    const item = node('li');
    item.append(scalar(value));
    element.append(item);
  }
  return element;
}

function record(value, depth, budget) {
  const element = node('dl', 'value-record');
  // Short values lead, so the names can be read down before the longer ones.
  const entries = Object.entries(value).map(([key, entry]) => ({
    key,
    entry,
    block: isBlock(entry),
  }));
  const ordered = [...entries.filter(({ block }) => !block), ...entries.filter(({ block }) => block)];
  const row = ({ key, entry, block }, spend) => {
    const item = node('div', block ? 'value-entry block' : 'value-entry');
    const content = node('dd');
    content.append(render(entry, depth + 1, spend));
    item.append(node('dt', '', key), content);
    return item;
  };
  // A list of names takes only names and values, so the button follows it.
  const more = node('div');
  const whole = node('div');
  whole.append(element, more);
  rows(element, ordered, row, budget, more);
  return more.parentNode ? whole : element;
}

function render(value, depth, budget) {
  if (typeof value === 'string' && isBlock(value)) return text(value);
  if (isScalar(value)) return scalar(value);
  const empty = Array.isArray(value) ? !value.length : !Object.keys(value).length;
  if (empty) return node('span', 'value-empty', Array.isArray(value) ? 'Empty list' : 'Empty');
  if (depth > depthLimit || budget.left <= 0) return text(JSON.stringify(value, null, 2));
  if (!Array.isArray(value)) return record(value, depth, budget);
  return isBlock(value) ? list(value, depth, budget) : items(value);
}

/**
 * A JSON value as it reads: text as text, lists as lists and objects as named rows. Strings are
 * plain and other scalars are set in the code face, so `5` and `"5"` stay apart. Values nested
 * too deep, or too large to lay out at once, are shown as JSON.
 */
export function renderValue(value) {
  return render(value, 0, { left: rowBudget });
}
