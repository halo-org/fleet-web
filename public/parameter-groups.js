import { icon, node } from './render.js';

const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

/**
 * Fields for an object's named properties. `field` builds each one, as it builds the fields of
 * the form they are in. Saved values the schema does not name keep a field, so saving does not
 * drop them.
 */
export function fieldGroup(schema, value, prefix, field) {
  const element = node('div', 'parameter-group');
  const required = Array.isArray(schema.required) ? schema.required : [];
  // What must be filled comes first.
  const definitions = Object.entries(schema.properties)
    .map(([key, property]) => [
      key,
      { schema: isObject(property) ? property : {}, required: required.includes(key) },
    ])
    .sort(([, a], [, b]) => b.required - a.required);
  for (const key of Object.keys(value))
    if (!Object.hasOwn(schema.properties, key)) definitions.push([key, {}]);
  const fields = definitions.map(([key, definition]) => field(key, definition, value, prefix));
  element.append(...fields.map((entry) => entry.element));
  return {
    element,
    read: (quiet) =>
      Object.fromEntries(
        fields
          .map((entry) => [entry.name, entry.read(quiet)])
          .filter(([, read]) => read !== undefined),
      ),
  };
}

/**
 * A list of objects, each with its own group of fields, a remove button and, when `named`, a
 * name. Adding or removing one is reported as input, like typing in a field.
 */
export function fieldEntries({ schema, title, named, prefix, field }) {
  const element = node('div', 'parameter-entries');
  const list = node('div', 'parameter-entry-list');
  const add = node('button', 'text-button parameter-add');
  add.type = 'button';
  add.append(icon('plus'), 'Add');
  add.setAttribute('aria-label', `Add to ${title}`);
  element.append(list, add);
  let entries = [];
  let created = 0;
  const changed = () => element.dispatchEvent(new Event('input', { bubbles: true }));
  const number = (entry, index) => {
    const label = `${title} ${index + 1}`;
    entry.legend.textContent = label;
    if (entry.label) entry.label.textContent = label;
    entry.remove.setAttribute('aria-label', `Remove ${label}`);
  };

  const append = (name, value) => {
    const id = `${prefix}-${++created}`;
    const box = node('fieldset', 'parameter-entry');
    const legend = node('legend', 'sr-only');
    const head = node('div', 'parameter-entry-head');
    const remove = node('button', 'icon-button');
    remove.type = 'button';
    remove.append(icon('close'));
    const entry = { box, legend, remove };
    if (named) {
      entry.input = node('input');
      entry.input.id = `${id}-key`;
      entry.input.value = name;
      entry.input.placeholder = 'Name';
      entry.input.autocomplete = 'off';
      entry.input.autocapitalize = 'none';
      entry.input.spellcheck = false;
      entry.input.setAttribute('aria-label', `${title} name`);
      head.append(entry.input);
    } else {
      entry.label = node('span', 'parameter-entry-label');
      entry.label.setAttribute('aria-hidden', 'true');
      head.append(entry.label);
    }
    head.append(remove);
    const group = fieldGroup(schema, value, id, field);
    entry.read = group.read;
    box.append(legend, head, group.element);
    remove.onclick = () => {
      const index = entries.indexOf(entry);
      entries = entries.filter((other) => other !== entry);
      box.remove();
      entries.slice(index).forEach((other, offset) => number(other, index + offset));
      // Focus stays in the list: on the next entry's button, or on Add after the last.
      (entries[index]?.remove || add).focus();
      changed();
    };
    entries.push(entry);
    list.append(box);
    number(entry, entries.length - 1);
    return entry;
  };

  add.onclick = () => {
    const entry = append('', {});
    entry.box.querySelector('input, select, textarea')?.focus();
    changed();
  };

  return {
    element,
    /** Replaces the entries with `[name, value]` pairs. */
    set(pairs) {
      entries = [];
      list.replaceChildren();
      for (const [name, value] of pairs) append(name, value);
    },
    /** The entries as `[name, value]` pairs. Names must be given and differ. */
    read(quiet) {
      const names = new Set();
      for (const entry of entries) entry.input?.setCustomValidity('');
      return entries.map((entry, index) => {
        const name = entry.input?.value.trim();
        if (named && (!name || names.has(name))) {
          const message = name ? 'This name is used twice.' : 'Enter a name.';
          if (!quiet) {
            entry.input.setCustomValidity(message);
            entry.input.reportValidity();
            entry.input.focus();
          }
          throw Object.assign(new Error(message), { reported: true });
        }
        names.add(name);
        try {
          return [name, entry.read(quiet)];
        } catch (error) {
          // The field at fault has reported it. The entry says which one it is in.
          error.message = `${title} ${named ? name : index + 1}: ${error.message}`;
          error.placed = true;
          throw error;
        }
      });
    },
  };
}
