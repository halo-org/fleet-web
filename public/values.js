export function isScalar(value) {
  return value === null || typeof value !== 'object';
}

const longText = 80;
const fewItems = 12;

/**
 * Whether a value needs lines of its own rather than a place beside its name. Short text and a
 * few short items fit on the line.
 */
export function isBlock(value) {
  if (typeof value === 'string') return value.length > longText || value.includes('\n');
  if (isScalar(value)) return false;
  if (!Array.isArray(value)) return Object.keys(value).length > 0;
  if (value.length > fewItems) return true;
  return !value.every(isScalar) || value.some(isBlock) || value.join(', ').length > longText;
}

/** Text on one line, cut short with an ellipsis. */
export function compactText(text, limit = 240) {
  const compact = String(text ?? '')
    .replaceAll(/\s+/g, ' ')
    .trim();
  return compact.length > limit ? `${compact.slice(0, limit - 1)}…` : compact;
}

const count = (number, noun) => `${number} ${noun}${number === 1 ? '' : 's'}`;

/** A value in a few words, for a line with room for no more. */
export function briefValue(value) {
  if (typeof value === 'string') return value;
  if (isScalar(value)) return String(value);
  if (Array.isArray(value)) {
    if (!value.length) return 'empty list';
    return isBlock(value) ? count(value.length, 'item') : value.map(String).join(', ');
  }
  const keys = Object.keys(value);
  return keys.length ? count(keys.length, 'field') : 'empty';
}

/** An object as `name value` pairs on one line. Other values are described as they are. */
export function briefEntries(value) {
  if (isScalar(value) || Array.isArray(value)) return briefValue(value);
  const pairs = [];
  // A line shows a handful of pairs at most, so the rest are not worth describing.
  for (const key in value) {
    if (!Object.hasOwn(value, key)) continue;
    if (pairs.length === fewItems) break;
    pairs.push(`${key} ${briefValue(value[key])}`);
  }
  return pairs.join(' · ');
}
