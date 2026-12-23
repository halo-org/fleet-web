import { fieldGroup } from './parameter-groups.js';
import { node, icon, copyButton, markdown, renderConfirmation } from './render.js';
import { fieldSettings, settingsSchema } from './role-editor.js';
import { targetPath, targetValue } from './role-targets.js';
import { lookUpTools } from './role-tools.js';
import { workspaceField } from './workspaces.js';
import { parameterField } from './roles.js';
import { schemaSummary } from './schema.js';
import { maxTitleLength } from './titles.js';
import { renderValue } from './value-view.js';
import { briefValue, compactText, isBlock } from './values.js';

export function renderRoleList(container, entries) {
  const roles = entries.toSorted((a, b) => (a.title || a.name).localeCompare(b.title || b.name));
  const list = node('ul', 'role-list');
  list.setAttribute('aria-label', 'Roles');
  for (const role of roles) {
    const item = node('li');
    const link = node('a', 'role-entry');
    link.href = `#roles/${encodeURIComponent(role.name)}`;
    const heading = node('span', 'role-entry-heading');
    heading.append(node('span', 'role-entry-title', role.title || role.name));
    // The name is shown beside a title that says something else, not one that repeats it.
    if (role.title && role.title.toLowerCase() !== role.name.toLowerCase())
      heading.append(node('code', 'role-entry-name', role.name));
    if (role.hidden) heading.append(node('span', 'role-badge', 'Hidden'));
    link.append(heading);
    if (role.description) link.append(node('span', 'role-entry-description', role.description));
    item.append(link);
    list.append(item);
  }
  container.replaceChildren(
    roles.length ? list : node('p', 'role-notice', 'No roles are defined.'),
  );
}

export function renderRole(container, role, onNewAgent, loadTools) {
  const header = node('header', 'role-header');
  const title = node('h1', '', role.title || role.name);
  title.tabIndex = -1;
  const name = node('p', 'role-header-name');
  name.append(node('code', '', role.name));
  if (role.hidden) name.append(node('span', 'role-badge', 'Hidden'));
  header.append(title, name);
  if (role.description) header.append(node('p', 'role-header-description', role.description));
  if (!role.hidden) {
    const start = node('button', 'primary-button role-start', 'New agent with this role');
    start.type = 'button';
    start.onclick = onNewAgent;
    header.append(start);
  }

  const tools = Object.entries(role.tools || {});
  const toolkits = Object.entries(role.toolkits || {});
  const parameters = Object.entries(role.parameters || {});
  const compaction = role.compaction || {};
  const sections = [
    section('Model', [selectionRow(role.model.name, [], role.model.config)]),
    section(
      'Tools',
      tools.map(([alias, tool]) =>
        selectionRow(
          alias,
          [['Tool', tool.name]],
          tool.config,
          () => lookUpTools(loadTools, 'tool', tool.name),
          tool.hidden,
        ),
      ),
      'No tools',
    ),
    toolkits.length &&
      section(
        'Toolkits',
        toolkits.map(([alias, toolkit]) =>
          selectionRow(
            alias,
            [['Toolkit', toolkit.name]],
            toolkit.config,
            () => lookUpTools(loadTools, 'toolkit', toolkit.name),
            toolkit.hidden,
          ),
        ),
      ),
    role.workspace &&
      section('Workspace', [
        selectionRow(
          role.workspace.name,
          role.workspace.id ? [['ID', role.workspace.id]] : [],
          role.workspace.config,
        ),
      ]),
    parameters.length &&
      section(
        'Parameters',
        parameters.map(([name, parameter]) => parameterRow(role, name, parameter)),
      ),
    role.compaction &&
      section('Compaction', [
        compaction.threshold !== undefined &&
          row(node('span', '', 'Threshold'), String(compaction.threshold)),
        compaction.instructions !== undefined &&
          row(node('span', '', 'Instructions'), '', [prose(compaction.instructions)], false),
      ]),
    promptSection(role.system_prompt),
  ];
  container.replaceChildren(header, ...sections.filter(Boolean));
  return title;
}

export function renderRoleError(container, message, detail, retry) {
  const element = node('div', 'role-error');
  element.setAttribute('role', 'alert');
  element.append(node('p', '', message));
  if (detail) element.append(node('pre', '', detail));
  const actions = node('div', 'role-error-actions');
  if (retry) {
    const button = node('button', 'text-button', 'Retry');
    button.type = 'button';
    button.onclick = retry;
    actions.append(button);
  }
  element.append(actions);
  container.replaceChildren(element);
}

export function renderRoleEditor(container, edit, actions) {
  const form = node('form', 'role-editor');
  form.noValidate = true;
  const header = node('header', 'role-header');
  const title = node('h1', '', edit.name ? 'Edit role' : 'New role');
  title.tabIndex = -1;
  header.append(title);
  if (edit.name) {
    const name = node('p', 'role-header-name');
    name.append(node('code', '', edit.name));
    header.append(name);
  }
  form.append(header);
  if (actions.restored) {
    const notice = node('p', 'role-editor-notice', 'Unsaved changes were restored.');
    notice.append(textButton('Discard', actions.onDiscard));
    form.append(notice);
  }

  const controls = {
    name: !edit.name && input('name'),
    title: input('title'),
    description: textarea('description', 2),
    hidden: input('hidden', 'checkbox', 'parameter-toggle'),
    system_prompt: textarea('system_prompt', 12, 'role-editor-prompt'),
  };
  const settings = settingsFields(edit);
  if (controls.name) {
    controls.name.required = true;
    controls.name.autocapitalize = 'none';
    controls.name.spellcheck = false;
  }
  controls.title.maxLength = maxTitleLength;
  controls.description.maxLength = 2000;
  for (const [key, control] of Object.entries(controls)) {
    if (!control) continue;
    if (control.type === 'checkbox') control.checked = edit.fields[key];
    else control.value = edit.fields[key];
  }
  const fields = node('fieldset', 'role-editor-fields');
  const details = node('div', 'field-list');
  details.append(
    ...[
      controls.name &&
        editorField('Name', controls.name, 'Letters, digits, - and _. It cannot be changed later.'),
      editorField('Title', controls.title),
      editorField('Description', controls.description),
      editorField(
        'Hidden',
        controls.hidden,
        'Hidden roles stay usable by name but are not offered for new agents.',
      ),
    ].filter(Boolean),
  );
  const prompt = node('div', 'field-sections');
  prompt.append(editorField('System prompt', controls.system_prompt));
  fields.append(details, prompt, settings.element);
  const onInput = () => {
    for (const [key, control] of Object.entries(controls))
      if (control) edit.fields[key] = control.type === 'checkbox' ? control.checked : control.value;
    settings.keep();
    actions.onInput();
  };
  form.addEventListener('input', onInput);
  // Resetting a field and removing an entry change the role without typing.
  form.addEventListener('change', onInput);
  form.onsubmit = (event) => {
    try {
      settings.check();
    } catch (error) {
      event.preventDefault();
      return update(error.message);
    }
    actions.onSubmit(event);
  };

  const error = node('p', 'error-text');
  error.setAttribute('role', 'alert');
  const buttons = node('div', 'form-actions');
  const save = node('button', 'primary-button');
  save.type = 'submit';
  const cancel = node('a', 'text-button', 'Cancel');
  cancel.href = actions.cancel;
  cancel.onclick = actions.onCancel;
  const reload = textButton('Load current version', actions.onReload);
  const remove = edit.name && textButton('Delete role', actions.onDelete);
  if (remove) remove.classList.add('role-delete');
  buttons.append(...[save, cancel, reload, remove].filter(Boolean));
  const footer = node('div', 'form-footer');
  footer.append(error, buttons);
  form.append(fields, footer);
  container.replaceChildren(form);

  const update = (message = '') => {
    const deleting = edit.deleting || !!edit.deletion;
    fields.disabled = edit.saving || deleting || !!edit.operation;
    save.disabled = edit.conflict || deleting;
    if (remove) remove.disabled = edit.saving || edit.deleting || !!edit.operation;
    save.textContent = edit.saving
      ? 'Saving…'
      : edit.operation
        ? 'Retry save'
        : edit.name
          ? 'Save'
          : 'Create role';
    reload.hidden = !edit.conflict;
    reload.disabled = edit.saving;
    error.textContent = message;
    error.hidden = !message;
    form.setAttribute('aria-busy', String(edit.saving));
  };
  update();
  return { title, save, reload, remove, update };
}

/**
 * The role's model, tools, toolkits, workspace, parameters and compaction, each with fields.
 * **Edit as JSON** shows them as one JSON object instead, for what the fields cannot hold.
 * `edit.fields.settings` holds the JSON either way, so drafts and saving see one thing.
 */
function settingsFields(edit) {
  const element = node('div', 'role-settings');
  const content = node('div');
  const json = textarea('settings', 14, 'parameter-json');
  json.spellcheck = false;
  const whole = node('div', 'field-sections');
  whole.append(editorField('Settings', json));
  const problem = node('p', 'error-text');
  problem.setAttribute('role', 'alert');
  const toggle = textButton('', () => show(!group));
  toggle.classList.add('role-settings-toggle');
  element.append(content, problem, toggle);
  let group = null;

  const report = (message = '') => {
    problem.textContent = message;
    problem.hidden = !message;
  };
  const read = (quiet) => JSON.stringify(fieldSettings(group.read(quiet)), null, 2);
  const parse = () => {
    const value = JSON.parse(edit.fields.settings);
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new Error('They must be a JSON object.');
    return value;
  };
  /** Shows the fields or the JSON. Each is left only once the other can show what it holds. */
  function show(fields) {
    report();
    let value;
    try {
      if (group) edit.fields.settings = read();
      else if (fields) value = parse();
    } catch (error) {
      report(group ? error.message : `The settings cannot be shown as fields. ${error.message}`);
      if (content.childElementCount) return;
      fields = false;
    }
    const field = (name, definition, initial, prefix) =>
      name === 'workspace'
        ? workspaceField(prefix, initial.workspace, { role: true })
        : parameterField(name, definition, initial, prefix);
    group = fields ? fieldGroup(settingsSchema, value, 'role-settings', field) : null;
    group?.element.classList.add('field-sections');
    json.value = edit.fields.settings;
    toggle.textContent = group ? 'Edit as JSON' : 'Edit as fields';
    content.replaceChildren(group?.element || whole);
  }
  show(true);
  return {
    element,
    /** Keeps what the fields hold in the draft. Settings not yet complete keep their last state. */
    keep() {
      if (!group) edit.fields.settings = json.value;
      else
        try {
          edit.fields.settings = read(true);
        } catch {
          /* A field is still being filled in. */
        }
    },
    /** Reads the fields for saving, reporting the first that cannot be read. */
    check() {
      report();
      if (group) edit.fields.settings = read();
    },
  };
}

export function renderRoleDelete(container, edit, title, onConfirm) {
  const label = () =>
    edit.deleting ? 'Deleting…' : edit.deletion ? 'Retry delete' : 'Delete role';
  const confirmation = renderConfirmation(container, {
    title: `Delete ${title}?`,
    description: `Agents with this role stall on their next turn. To recover a stalled agent, recreate ${edit.name} and resume it.`,
    label: label(),
    onConfirm,
  });
  const update = (message = '') =>
    confirmation.update({ label: label(), busy: edit.deleting, message });
  return { dialog: confirmation.dialog, update };
}

export function textButton(label, onclick) {
  const button = node('button', 'text-button', label);
  button.type = 'button';
  button.onclick = onclick;
  return button;
}

function input(name, type = 'text', className = '') {
  const control = node('input', className);
  control.name = name;
  control.type = type;
  control.autocomplete = 'off';
  return control;
}

function textarea(name, rows, className = '') {
  const control = node('textarea', className);
  control.name = name;
  control.rows = rows;
  return control;
}

export function editorField(label, control, description) {
  const element = node('div', 'parameter-field');
  const heading = node('div', 'parameter-heading');
  const text = node('label', '', label);
  control.id = `role-${control.name}`;
  text.htmlFor = control.id;
  heading.append(text);
  element.append(heading, control);
  if (description) {
    const help = node('p', 'parameter-description', description);
    help.id = `${control.id}-description`;
    control.setAttribute('aria-describedby', help.id);
    element.append(help);
  }
  return element;
}

function section(label, rows, empty) {
  const element = node('section', 'role-section');
  const heading = node('h2', 'role-section-heading', label);
  const items = rows.filter(Boolean);
  const list = node('div', 'role-rows');
  list.append(...items);
  if (!items.length && empty) list.append(node('p', 'role-empty', empty));
  element.append(heading, list);
  return element;
}

function row(primary, secondary, details = [], collapsible = details.length > 0) {
  const element = node(collapsible ? 'details' : 'div', 'role-row');
  const line = node(collapsible ? 'summary' : 'div', 'role-line');
  const chevron = node('span', 'role-chevron');
  if (collapsible) chevron.append(icon('chevron'));
  line.append(chevron, primary);
  if (secondary)
    line.append(typeof secondary === 'string' ? node('span', 'role-value', secondary) : secondary);
  element.append(line);
  if (details.length) {
    const body = node('div', 'role-details');
    body.append(...details);
    element.append(body);
  }
  return element;
}

/**
 * A model, tool, toolkit or workspace by the one name the role knows it by. Opening it shows
 * what its provider says about it, then its other names and its configuration, each under a
 * label in one column. A tool or toolkit the role hides from the model says so beside its name.
 */
function selectionRow(name, known, config = {}, lookUp, hidden = false) {
  const settings = Object.keys(config).length;
  const about = lookUp && node('div', 'role-about');
  const list = facts(known.map(([label, value]) => [label, node('code', '', value)]));
  if (settings) addFact(list, 'Configuration', renderValue(config));
  const key = new DocumentFragment();
  key.append(node('code', 'role-key', name));
  if (hidden) key.append(node('span', 'role-badge', 'Hidden'));
  const element = row(
    key,
    settings ? `${settings} ${settings === 1 ? 'setting' : 'settings'}` : '',
    [about, list.childElementCount && list].filter(Boolean),
  );
  if (about)
    element.addEventListener('toggle', () => showTools(about, list, lookUp, name), { once: true });
  return element;
}

/** Fills in what a tool's or toolkit's provider says of it, once its row is first opened. */
async function showTools(about, list, lookUp, name) {
  about.replaceChildren(prose('Loading…'));
  const result = await lookUp().catch(() => ({ status: 'failed' }));
  const message = {
    failed: 'Could not load tools.',
    unknown: `No provider named ${result.provider}.`,
    missing: 'Not offered by its provider.',
  }[result.status];
  about.replaceChildren(...(message ? [prose(message)] : []));
  // What the provider says comes after the name it goes by, before the configuration.
  const second = list.children[1] ?? null;
  if (result.tools) addFact(list, 'Tools', toolList(result.tools), second);
  const title = result.tool?.title;
  // A title that only repeats the name in other letters adds nothing to it.
  const plain = (text) => text.toLowerCase().replaceAll(/[\s_-]/g, '');
  if (title && plain(title) !== plain(name)) addFact(list, 'Title', node('span', '', title), second);
  if (result.tool?.description) about.append(prose(result.tool.description));
  if (list.childElementCount && !list.isConnected) about.after(list);
  if (!about.childElementCount) about.remove();
}

function toolList(tools) {
  if (!tools.length) return prose('No tools');
  const list = node('ul', 'role-tool-list');
  for (const tool of tools) {
    const item = node('li');
    const name = node('span', 'role-tool-name');
    name.append(node('code', '', tool.alias));
    if (tool.alias !== tool.name) {
      const target = node('span', 'role-tool-target');
      target.append(node('span', 'sr-only', 'runs'), node('code', '', tool.name));
      name.append(target);
    }
    item.append(name);
    if (tool.summary) item.append(node('span', 'role-tool-summary', tool.summary));
    list.append(item);
  }
  return list;
}

function parameterRow(role, name, parameter) {
  const value = targetValue(role, parameter.target);
  const secondary = node('span', 'role-value');
  secondary.append(node('code', '', targetPath(parameter.target)));
  // A value too long for the row is named here and shown in full when the row is opened.
  if (value !== undefined)
    secondary.append(' = ', isBlock(value) ? compactText(briefValue(value), 48) : renderValue(value));
  const list = facts([]);
  if (parameter.title) addFact(list, 'Name', node('code', '', name));
  if (parameter.schema) {
    // A schema this cannot put in words is shown in full rather than in part.
    const accepts = schemaSummary(parameter.schema);
    if (accepts === null) addFact(list, 'Schema', renderValue(parameter.schema));
    else addFact(list, 'Accepts', node('span', '', accepts));
  }
  if (isBlock(value)) addFact(list, 'Value', renderValue(value));
  const details = [
    parameter.description && prose(parameter.description),
    list.childElementCount && list,
  ].filter(Boolean);
  return row(node('span', 'role-label', parameter.title || name), secondary, details);
}

/** Labels and their values in one column, as `[label, element]` pairs. */
function facts(pairs) {
  const list = node('dl', 'role-facts');
  for (const [label, value] of pairs) addFact(list, label, value);
  return list;
}

function addFact(list, label, value, before = null) {
  // A value laid out over lines takes the width of the row on a narrow screen.
  const item = node('div', value.matches('dl, ul, pre, div') ? 'wide' : '');
  const content = node('dd');
  content.append(value);
  item.append(node('dt', '', label), content);
  list.insertBefore(item, before);
}

function prose(text) {
  return node('p', 'role-prose', text);
}


function promptSection(prompt) {
  const element = node('section', 'role-section');
  const heading = node('div', 'role-section-heading');
  heading.append(node('h2', '', 'System prompt'));
  if (prompt) heading.append(copyButton(prompt, 'Copy system prompt'));
  if (!prompt) {
    element.append(heading, node('p', 'role-empty', 'No system prompt'));
    return element;
  }
  // A preview of what the model reads. Copying gives the prompt as written.
  const text = markdown(prompt, { literal: true });
  text.classList.add('role-prompt');
  text.setAttribute('role', 'region');
  text.setAttribute('aria-label', 'System prompt');
  element.append(heading, text);
  return element;
}
