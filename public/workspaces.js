import { request } from './api.js';
import { fieldGroup } from './parameter-groups.js';
import { node } from './render.js';
import { parameterField } from './roles.js';
import { workspaceSchema } from './role-editor.js';

export async function listWorkspaces() {
  try {
    return (await request('/workspaces')).data;
  } catch (error) {
    if (error.status === 404) return [];
    throw error;
  }
}

/** Keep each destination's fields separate, including edits that are not valid yet. */
export function workspaceField(prefix, initial, { role = false, onChange } = {}) {
  const element = node('div', 'parameter-group');
  const field = node('div', 'parameter-field');
  const heading = node('div', 'parameter-heading');
  const label = node('label', '', role ? 'Workspace' : 'Provider workspace');
  const select = node('select');
  select.id = `${prefix}-workspace`;
  label.htmlFor = select.id;
  heading.append(label);
  const help = node('p', 'parameter-description');
  help.id = `${select.id}-help`;
  select.setAttribute('aria-describedby', help.id);
  field.append(heading, select, help);
  const details = node('div', 'parameter-group');
  element.append(field, details);
  const options = new Map();
  const drafts = new Map();
  let saved = initial;
  let active;
  let loading = true;
  const option = (text, value) => {
    const item = node('option', '', text);
    item.value = value;
    select.append(item);
  };
  option('Loading…', '');
  select.disabled = true;
  function show() {
    const key = select.value;
    const workspace = options.get(key);
    active = drafts.get(key);
    if (key && !active) {
      const schema = workspaceSchema(workspace, role);
      const value = (saved?.name === key || (key === 'other' && !options.has(saved?.name)))
        ? { ...saved } : {};
      if (workspace) delete value.name;
      const group = fieldGroup(schema, value, select.id, parameterField);
      active = {
        element: group.element,
        read: (quiet) => ({ ...(workspace && { name: key }), ...group.read(quiet) }),
      };
      drafts.set(key, active);
    }
    help.textContent = workspace?.extensions?.['fleet.description'] ||
      (role ? 'Where the role’s tools work.' : 'Choose a concrete workspace, not a resolver.');
    details.replaceChildren(...(active ? [active.element] : []));
  }
  function sync(value) {
    saved = value;
    drafts.clear();
    select.value = value ? (options.has(value.name) ? value.name : 'other') : '';
    show();
  }
  function read(quiet) {
    if (loading && (role || saved)) return saved;
    if (!active && !role) {
      if (!quiet) select.focus();
      throw new Error('Choose a provider workspace.');
    }
    return active?.read(quiet);
  }
  select.oninput = select.onchange = show;
  if (onChange) {
    const update = () => {
      try {
        onChange(read(true));
      } catch {
        onChange(null);
      }
    };
    element.addEventListener('input', update);
    element.addEventListener('change', update);
  }
  void listWorkspaces().catch((error) => {
    element.append(node('p', 'error-text', `Could not list workspaces. ${error.message}`));
    return [];
  }).then((workspaces) => {
    loading = false;
    select.disabled = false;
    select.replaceChildren();
    option(role ? 'None' : 'Choose a workspace', '');
    for (const workspace of workspaces) {
      options.set(workspace.name, workspace);
      option(workspace.name, workspace.name);
    }
    option('Other…', 'other');
    sync(saved);
  });
  return { name: 'workspace', element, read, sync };
}
