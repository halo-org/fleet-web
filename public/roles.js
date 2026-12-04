import { request } from './api.js';
import { removeClosed } from './motion.js';
import { fieldEntries, fieldGroup } from './parameter-groups.js';
import { node, icon } from './render.js';
import { choices, fieldKind, parseLines, valueType } from './schema.js';

export class RolePicker {
  constructor(element, preferred, onChange) {
    this.element = element;
    this.preferred = preferred;
    this.onChange = onChange;
    this.roles = [];
    this.titles = new Map();
    this.forms = new Map();
    this.name = '';
  }

  get title() {
    return this.roles.find((role) => role.name === this.name)?.title || this.name;
  }

  roleTitle(name) {
    return this.titles.get(name) || name;
  }

  async load() {
    this.element.replaceChildren(node('p', 'role-notice', 'Loading roles…'));
    try {
      const { data } = await request('/roles');
      this.titles = new Map(data.map((role) => [role.name, role.title]));
      this.roles = data.filter((role) => !role.hidden && !role.error);
      this.name =
        this.roles.find((role) => role.name === this.preferred)?.name || this.roles[0]?.name || '';
      this.render();
    } catch {
      const retry = node('button', 'text-button', 'Retry');
      retry.type = 'button';
      retry.onclick = () => this.load();
      this.element.replaceChildren(node('p', 'role-notice', 'Could not load roles.'), retry);
    }
    this.onChange();
  }

  render(initial = {}) {
    if (!this.roles.length) {
      this.element.replaceChildren(node('p', 'role-notice', 'No roles available.'));
      return;
    }
    this.roleButton = node('button', 'role-selection');
    this.roleButton.type = 'button';
    this.roleButton.setAttribute('aria-haspopup', 'dialog');
    this.roleButton.onclick = () => this.openRoles();
    this.parametersElement = node('div', 'role-parameters');
    this.element.replaceChildren(this.roleButton, this.parametersElement);
    this.showSelection(initial);
  }

  openRoles() {
    const dialog = node('dialog', 'role-dialog');
    dialog.setAttribute('aria-labelledby', 'role-dialog-title');
    const header = node('div', 'role-dialog-header');
    const title = node('h2', '', 'Choose a role');
    title.id = 'role-dialog-title';
    const close = node('button', 'icon-button');
    close.type = 'button';
    close.setAttribute('aria-label', 'Close role selector');
    close.append(icon('close'));
    close.onclick = () => dialog.close();
    header.append(title, close);
    const searchLabel = node('label', 'role-search');
    const search = node('input');
    search.type = 'search';
    search.placeholder = 'Search roles…';
    search.setAttribute('aria-label', 'Search roles');
    search.autocomplete = 'off';
    search.spellcheck = false;
    searchLabel.append(icon('search'), search);
    const results = node('div', 'role-results');
    results.setAttribute('role', 'listbox');
    results.setAttribute('aria-label', 'Roles');
    const empty = node('p', 'role-notice', 'No matching roles');
    empty.setAttribute('role', 'status');
    const roles = this.roles
      .toSorted((a, b) => (a.title || a.name).localeCompare(b.title || b.name))
      .map((role) => ({
        role,
        text: [role.name, role.title, role.description].join(' ').toLowerCase(),
      }));

    const filter = () => {
      const terms = search.value.trim().toLowerCase().split(/\s+/);
      const matching = roles.filter(({ text }) => terms.every((term) => text.includes(term)));
      results.replaceChildren(
        ...matching.map(({ role }) => {
          const button = node('button', 'role-option');
          button.type = 'button';
          button.setAttribute('role', 'option');
          button.setAttribute('aria-selected', String(role.name === this.name));
          button.tabIndex = -1;
          button.append(roleText(role), icon('check'));
          button.onfocus = () => {
            for (const option of results.children) option.tabIndex = option === button ? 0 : -1;
          };
          button.onclick = () => {
            this.name = role.name;
            this.showSelection();
            this.onChange();
            dialog.close();
          };
          return button;
        }),
      );
      const current = results.querySelector('[aria-selected="true"]') || results.firstElementChild;
      if (current) current.tabIndex = 0;
      empty.hidden = matching.length !== 0;
      results.scrollTop = 0;
    };
    search.oninput = filter;
    dialog.onkeydown = (event) => {
      if (event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        dialog.close();
        return;
      }
      const options = [...results.children];
      const index = options.indexOf(document.activeElement);
      let next;
      if (event.key === 'ArrowDown') next = Math.min(index + 1, options.length - 1);
      else if (event.key === 'ArrowUp')
        next = index < 0 ? options.length - 1 : Math.max(index - 1, 0);
      else if (index >= 0 && event.key === 'Home') next = 0;
      else if (index >= 0 && event.key === 'End') next = options.length - 1;
      if (next !== undefined) {
        event.preventDefault();
        options[next]?.focus({ preventScroll: true });
        options[next]?.scrollIntoView({ block: 'nearest' });
      } else if (event.key === 'Enter' && document.activeElement === search) {
        event.preventDefault();
        results.querySelector('[tabindex="0"]')?.click();
      } else if (
        index >= 0 &&
        event.key.length === 1 &&
        event.key !== ' ' &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey
      ) {
        event.preventDefault();
        search.focus();
        search.value += event.key;
        filter();
      }
    };
    dialog.onclose = () => {
      removeClosed(dialog);
      this.roleButton.focus({ preventScroll: true });
    };
    dialog.append(header, searchLabel, empty, results);
    this.element.append(dialog);
    filter();
    dialog.showModal();
    if (matchMedia('(pointer: fine)').matches) search.focus();
    results.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }

  showSelection(initial = {}) {
    const role = this.roles.find((role) => role.name === this.name);
    const title = node('span', 'role-selection-title', role.title || role.name);
    title.append(icon('chevron'));
    this.roleButton.replaceChildren(title);
    if (role.description)
      this.roleButton.append(node('span', 'role-description', role.description));
    this.roleButton.setAttribute('aria-label', `Change role: ${role.title || role.name}`);
    if (!this.forms.has(this.name)) {
      const definitions = {
        ...Object.fromEntries(Object.keys(initial).map((name) => [name, {}])),
        ...role?.parameters,
      };
      const fields = Object.entries(definitions).map(([name, definition]) =>
        parameterField(name, definition, initial),
      );
      const element = node('div', 'parameter-fields field-list');
      element.append(...fields.map((field) => field.element));
      this.forms.set(this.name, { element, fields });
    }
    this.parametersElement.replaceChildren(this.forms.get(this.name).element);
  }

  values() {
    return Object.fromEntries(
      (this.forms.get(this.name)?.fields || [])
        .map((field) => [field.name, field.read()])
        .filter(([, value]) => value !== undefined),
    );
  }

  select(name) {
    this.preferred = name;
    if (!this.roles.some((role) => role.name === name)) {
      void this.load();
      return;
    }
    this.name = name;
    if (this.roleButton?.isConnected) this.showSelection();
    this.onChange();
  }

  restore(name, parameters) {
    if (!this.roles.some((role) => role.name === name)) {
      this.roles.push({
        name,
        parameters: Object.fromEntries(Object.keys(parameters).map((key) => [key, {}])),
      });
    }
    this.name = name;
    this.forms.delete(name);
    this.render(parameters);
    this.onChange();
  }
}

function roleText(role) {
  const text = node('span', 'role-text');
  const title = node('span', 'role-title', role.title || role.name);
  if (role.title && role.title.toLowerCase() !== role.name.toLowerCase())
    title.append(node('span', 'role-name', role.name));
  text.append(title);
  if (role.description) text.append(node('span', 'role-description', role.description));
  return text;
}

/**
 * One field of a form, with the control its schema calls for. `definition` has the `schema`
 * and may have a `title`, `description`, `default` and `required`. A field left as it was
 * reads as undefined, so only values that were given are sent.
 */
export function parameterField(name, definition, initial, prefix = 'parameter') {
  const schema = definition.schema || {};
  const { type, nullable } = valueType(schema);
  const title = definition.title || schema.title || name;
  const description = definition.description || schema.description;
  const element = node('div', 'parameter-field');
  const heading = node('div', 'parameter-heading');
  const label = node('label', '', title);
  const reset = node('button', 'parameter-reset', 'Reset');
  reset.type = 'button';
  reset.setAttribute('aria-label', `Reset ${title}`);
  // A field that must be filled says so where Reset appears once it has been.
  const required = node('span', 'parameter-required', 'Required');
  heading.append(label, definition.required ? required : '', reset);
  element.append(heading);
  const hasDefault = Object.hasOwn(definition, 'default');
  let changed = Object.hasOwn(initial, name);
  let edited = false;
  const value = changed ? initial[name] : definition.default;
  // Reset shows the default, so the control has to suit that as well as the saved value.
  const suited = fieldKind(schema, value);
  const kind =
    hasDefault && fieldKind(schema, definition.default) !== suited ? 'json' : suited;
  const composite = ['group', 'entries', 'map'].includes(kind);
  const listed = ['lines', 'entries', 'map'].includes(kind);
  const options = kind === 'choice' ? choices(schema) : null;
  const id = `${prefix}-${name}`;
  let control;
  let read;
  let set;

  if (options) {
    if (changed && !options.some((option) => equal(option.value, value)))
      options.push({ value, title: JSON.stringify(value) });
    control = node('select');
    const fallback = node(
      'option',
      '',
      hasDefault
        ? `Default: ${options.find((option) => equal(option.value, definition.default))?.title || JSON.stringify(definition.default)}`
        : 'Default',
    );
    fallback.value = '';
    control.append(fallback);
    options.forEach((option, index) => {
      const entry = node('option', '', option.title);
      entry.value = String(index);
      control.append(entry);
    });
    set = (value, explicit) => {
      const index = options.findIndex((option) => equal(option.value, value));
      control.value = explicit && index !== -1 ? String(index) : '';
    };
    read = () => (control.value === '' ? undefined : options[Number(control.value)].value);
  } else if (kind === 'toggle') {
    control = node('input', 'parameter-toggle');
    control.type = 'checkbox';
    // A switch left unset shows its default, which is off unless the schema says otherwise.
    set = (value) => {
      control.checked = (value === undefined ? schema.default : value) === true;
    };
    read = () => control.checked;
  } else if (kind === 'options') {
    const itemOptions = choices(schema.items);
    control = node('fieldset', 'parameter-options');
    control.append(node('legend', 'sr-only', title));
    const inputs = itemOptions.map((option) => {
      const label = node('label', 'parameter-option');
      const input = node('input');
      input.type = 'checkbox';
      label.append(input, node('span', '', option.title));
      control.append(label);
      return input;
    });
    set = (value) =>
      inputs.forEach((input, index) => {
        input.checked =
          Array.isArray(value) && value.some((entry) => equal(entry, itemOptions[index].value));
      });
    read = () =>
      itemOptions.filter((_, index) => inputs[index].checked).map((option) => option.value);
  } else if (kind === 'lines') {
    control = node('textarea');
    control.rows = 2;
    control.spellcheck = false;
    control.autocapitalize = 'none';
    control.placeholder = 'One to a line';
    set = (value) => {
      control.value = (value ?? []).join('\n');
    };
    read = () => parseLines(control.value, valueType(schema.items).type);
  } else if (kind === 'group') {
    control = node('fieldset', 'parameter-composite');
    let group;
    set = (value) => {
      group = fieldGroup(schema, value ?? {}, id, parameterField);
      control.replaceChildren(node('legend', 'sr-only', title), group.element);
    };
    read = (quiet) => group.read(quiet);
  } else if (composite) {
    // A list of objects, or objects by name. Both are edited as entries of fields.
    const named = kind === 'map';
    const entries = fieldEntries({
      schema: named ? schema.additionalProperties : schema.items,
      title,
      named,
      prefix: id,
      field: parameterField,
    });
    control = node('fieldset', 'parameter-composite');
    control.append(node('legend', 'sr-only', title), entries.element);
    set = (value) =>
      entries.set(named ? Object.entries(value ?? {}) : (value ?? []).map((item) => ['', item]));
    read = (quiet) => {
      const pairs = entries.read(quiet);
      return named ? Object.fromEntries(pairs) : pairs.map(([, item]) => item);
    };
  } else if (kind === 'text') {
    // Text saved with line breaks keeps them only in a field that has lines.
    const lines = [value, definition.default].some((text) => /[\n\r]/.test(String(text ?? '')));
    const multiline =
      type === 'string' && (schema.contentMediaType?.startsWith('text/') || lines);
    control = node(multiline ? 'textarea' : 'input');
    if (multiline) control.rows = 3;
    else
      control.type =
        type !== 'string'
          ? 'number'
          : schema.writeOnly
            ? 'password'
            : { email: 'email', uri: 'url', date: 'date', time: 'time' }[schema.format] || 'text';
    if (type !== 'string') {
      control.step = schema.multipleOf || (type === 'integer' ? 1 : 'any');
      if (schema.minimum !== undefined) control.min = schema.minimum;
      if (schema.maximum !== undefined) control.max = schema.maximum;
    } else {
      if (schema.minLength !== undefined) control.minLength = schema.minLength;
      if (schema.maxLength !== undefined) control.maxLength = schema.maxLength;
      if (!multiline && typeof schema.pattern === 'string') control.pattern = schema.pattern;
    }
    // A schema's own default is what an empty field gets.
    control.placeholder = ['string', 'number'].includes(typeof schema.default)
      ? String(schema.default)
      : definition.required
        ? ''
        : 'Not set';
    set = (value) => {
      control.value = value ?? '';
    };
    read = () => {
      if (nullable && control.value === '') return null;
      if (type === 'string') return control.value;
      if (!Number.isFinite(control.valueAsNumber)) throw new Error('Enter a number.');
      return control.valueAsNumber;
    };
  } else {
    control = node('textarea', 'parameter-json');
    control.rows = 3;
    control.spellcheck = false;
    control.placeholder = { array: 'JSON list', object: 'JSON object' }[type] || 'JSON';
    set = (value) => {
      control.value = value === undefined ? '' : JSON.stringify(value, null, 2);
    };
    read = () => {
      let value;
      try {
        value = JSON.parse(control.value);
      } catch {
        throw new Error('Enter valid JSON.');
      }
      if (nullable && value === null) return value;
      if (type === 'object' && (!value || typeof value !== 'object' || Array.isArray(value)))
        throw new Error('Enter a JSON object.');
      if (type === 'array' && !Array.isArray(value)) throw new Error('Enter a JSON array.');
      return value;
    };
  }

  control.id = id;
  label.htmlFor = id;
  const hint = node('span', 'parameter-hint');
  // A fieldset cannot show a browser's message, so its problem is written out.
  const problem = node('p', 'error-text parameter-problem');
  problem.setAttribute('role', 'alert');
  problem.hidden = true;
  /** Whether the field holds nothing. A group always holds its fields. */
  const blank = () => {
    if (kind === 'toggle' || kind === 'options') return !changed;
    if (kind === 'group') return false;
    return composite ? !control.querySelector('.parameter-entry') : control.value.trim() === '';
  };
  // A value that was saved and not edited is sent as it was, whatever it holds.
  const kept = () => !edited && Object.hasOwn(initial, name);
  // A required list may be emptied on purpose, but not left as it was found. A switch always
  // shows an answer, so the one it shows is what is sent.
  const missing = () =>
    !!definition.required &&
    !kept() &&
    !['group', 'toggle'].includes(kind) &&
    blank() &&
    !(listed && changed);
  /** What an empty field stands for: nothing given, or a list or object given with nothing in it. */
  const state = () => {
    if (missing()) return '';
    const sent = !changed
      ? undefined
      : kept()
        ? initial[name]
        : listed && blank()
          ? kind === 'map'
            ? {}
            : []
          : true;
    if (sent === undefined || sent === null) {
      if (options) return '';
      if (hasDefault && !changed) return 'Role default';
      // A switch shows its default, so it says that is what it is showing.
      if (kind === 'toggle' && schema.default !== undefined && !changed) return 'Default';
      return kind === 'toggle' || listed ? 'Not set' : '';
    }
    if (!listed || sent === true) return '';
    return Array.isArray(sent) ? (sent.length ? '' : 'Empty list') : Object.keys(sent).length ? '' : 'Empty';
  };
  const update = () => {
    // Reset leaves a value out, which a required one cannot be.
    reset.hidden = !changed || !!definition.required;
    required.hidden = !missing();
    hint.textContent = state();
  };
  const onInput = () => {
    edited = true;
    changed = !(options && control.value === '');
    control.setCustomValidity?.('');
    problem.hidden = true;
    update();
  };
  control.addEventListener('input', onInput);
  control.addEventListener('change', onInput);
  reset.onclick = () => {
    changed = false;
    control.setCustomValidity?.('');
    problem.hidden = true;
    set(definition.default, false);
    update();
    // A field inside a group changes its group, as typing in it would.
    element.dispatchEvent(new Event('change', { bubbles: true }));
  };
  set(value, changed);
  update();
  element.append(control);
  if (description) {
    const help = node('p', 'parameter-description', description);
    help.id = `${prefix}-description-${name}`;
    control.setAttribute('aria-describedby', help.id);
    element.append(help);
  }
  element.append(hint, problem);
  return {
    name,
    element,
    /** Whether nothing has been put in the field, so a saved secret is to be kept. */
    get empty() {
      return kind === 'group' ? !edited : blank();
    },
    /** The field's value, or undefined when it is left out. `quiet` reads without reporting. */
    read(quiet = false) {
      // A required group is read as it stands, so the fields it requires are asked for.
      if (!changed && !definition.required) return undefined;
      if (kept()) return initial[name];
      try {
        if (missing()) throw new Error('Enter a value.');
        if (control.checkValidity && !control.checkValidity())
          throw new Error(control.validationMessage);
        return read(quiet);
      } catch (error) {
        // The field at fault reports once. Those around it only add their names.
        if (!quiet && !error.reported) {
          const fieldset = control.matches('fieldset');
          control.setCustomValidity?.(error.message);
          if (fieldset) {
            problem.textContent = error.message;
            problem.hidden = false;
          } else control.reportValidity?.();
          (fieldset ? control.querySelector('input, select, textarea, button') : control)?.focus();
        }
        const message = error.placed ? error.message : `${title}: ${error.message}`;
        throw Object.assign(new Error(message), { reported: true });
      }
    },
  };
}

function equal(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}
