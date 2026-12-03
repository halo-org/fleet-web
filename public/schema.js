/**
 * The one type a schema allows besides null. Optional values are often declared as
 * `["integer", "null"]`, and should get the control of their type rather than a JSON field.
 */
export function valueType(schema) {
  const types = [schema.type].flat().filter((type) => type !== undefined);
  const present = types.filter((type) => type !== 'null');
  return { type: present.length === 1 ? present[0] : undefined, nullable: types.includes('null') };
}

/** The values a schema limits its value to, with their titles, or null when it lists none. */
export function choices(schema) {
  if (Array.isArray(schema.enum))
    return schema.enum.map((value) => ({ value, title: String(value) }));
  const options = schema.oneOf;
  if (!Array.isArray(options) || !options.length) return null;
  if (!options.every((option) => isObject(option) && Object.hasOwn(option, 'const'))) return null;
  return options.map((option) => ({ value: option.const, title: option.title || String(option.const) }));
}

const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const naming = ['type', 'title', 'description', 'default'];
// The keywords each kind of value can be described with. Any other keyword has no words here.
const keywords = {
  choice: ['enum', 'oneOf'],
  boolean: [],
  string: ['minLength', 'maxLength', 'format', 'contentMediaType', 'writeOnly'],
  integer: ['minimum', 'maximum'],
  number: ['minimum', 'maximum'],
  array: ['items', 'uniqueItems'],
  object: ['additionalProperties'],
  any: [],
};
const formats = { email: 'Email address', uri: 'Web address', date: 'Date', time: 'Time' };

function range(low, high, unit = '') {
  if (low !== undefined && high !== undefined) return `, ${low} to ${high}${unit}`;
  if (low !== undefined) return `, ${low}${unit} or more`;
  return high !== undefined ? `, up to ${high}${unit}` : '';
}

/** The kind of value a schema describes, when the summary has words for all of its keywords. */
function kindOf(schema) {
  if (!isObject(schema)) return null;
  const types = [schema.type].flat().filter((type) => type !== undefined && type !== 'null');
  const listed = 'enum' in schema || 'oneOf' in schema;
  if (types.length > 1 || (listed && !choices(schema))) return null;
  const kind = listed ? 'choice' : (types[0] ?? 'any');
  const known = [...naming, ...(keywords[kind] || [])];
  return keywords[kind] && Object.keys(schema).every((key) => known.includes(key)) ? kind : null;
}

function accepted(schema, kind) {
  if (kind === 'choice')
    return `One of ${choices(schema)
      .map((option) => option.title)
      .join(', ')}`;
  if (kind === 'boolean') return 'On or off';
  if (kind === 'string') {
    const format = schema.format === undefined ? '' : formats[schema.format];
    const media = schema.contentMediaType;
    if (format === undefined || (media !== undefined && !String(media).startsWith('text/')))
      return null;
    if (schema.writeOnly !== undefined && typeof schema.writeOnly !== 'boolean') return null;
    return (
      (format || (schema.writeOnly ? 'Secret text' : 'Text')) +
      range(schema.minLength, schema.maxLength, ' characters')
    );
  }
  if (kind === 'integer' || kind === 'number')
    return (kind === 'integer' ? 'Whole number' : 'Number') + range(schema.minimum, schema.maximum);
  if (kind === 'object')
    return [undefined, true].includes(schema.additionalProperties) ? 'JSON object' : null;
  if (kind === 'array') return acceptedList(schema);
  return 'Any value';
}

/** A list is described through its items, which must be plain: no default and never null. */
function acceptedList(schema) {
  const unique = schema.uniqueItems;
  if (unique !== undefined && typeof unique !== 'boolean') return null;
  if (schema.items === undefined) return unique ? null : 'List';
  const kind = kindOf(schema.items);
  if (!kind || 'default' in schema.items || valueType(schema.items).nullable) return null;
  const items = accepted(schema.items, kind);
  if (items === null) return null;
  // Choosing from a set says each is taken once. Other lists have no words for that rule.
  if (kind === 'choice') return unique ? items.replace('One of', 'Any of') : `List, each ${items[0].toLowerCase()}${items.slice(1)}`;
  return unique ? null : `List of ${items[0].toLowerCase()}${items.slice(1)}`;
}

/**
 * What a parameter's schema accepts, in a line. Null when the schema says anything this cannot
 * put in words, so the caller can show the whole schema rather than part of it.
 */
export function schemaSummary(schema) {
  const kind = kindOf(schema);
  const summary = kind && accepted(schema, kind);
  if (!summary) return null;
  let preset = '';
  if (schema.default !== undefined) {
    if (schema.default === null || typeof schema.default === 'object') return null;
    const chosen = choices(schema)?.find((option) => option.value === schema.default);
    preset = `. Default ${chosen?.title ?? (schema.default === '' ? '""' : String(schema.default))}`;
  }
  return `${summary}${valueType(schema).nullable ? ', optional' : ''}${preset}`;
}
