import { node, icon } from './render.js';
import { accessLines, providerStatus, readable } from './providers.js';
import { renderValue } from './value-view.js';
import { isBlock } from './values.js';

export const providerHref = (name) => `#providers/${encodeURIComponent(name)}`;
export const pluginHref = (name) => `#plugins/${encodeURIComponent(name)}`;
const addHref = (plugin) => `#new-provider/${encodeURIComponent(plugin)}`;

/** The providers grouped under their plugins, with links to each provider and plugin. */
export function renderProviderList({ groups, connections, managed }) {
  const parts = groups.map((group) => {
    const section = node('section', 'provider-group');
    const heading = node('h2', 'role-section-heading provider-group-heading');
    const [plugin] = group.plugins;
    const name = group.name ?? 'Unknown plugin';
    if (group.name !== null) {
      const link = node('a', 'provider-group-link');
      link.href = pluginHref(group.name);
      if (plugin?.status === 'failed') link.append(dot('failed'));
      link.append(name);
      if (plugin?.status === 'failed') link.append(node('span', 'sr-only', ', failed to load'));
      link.append(icon('chevron'));
      heading.append(link);
    } else heading.append(node('span', 'provider-group-name', name));
    if (managed && plugin?.status === 'loaded') heading.append(addLink(group.name));
    section.append(heading);
    if (group.providers.length) section.append(providerRows(group.providers, connections));
    return section;
  });
  if (!groups.some((group) => group.providers.length))
    parts.unshift(node('p', 'role-notice', 'No providers configured.'));
  if (managed) {
    const add = node('a', 'text-button provider-add-plugin');
    add.href = '#new-plugin';
    add.append(icon('plus'), 'Add plugin');
    parts.push(add);
  }
  return parts;
}

function addLink(plugin) {
  const add = node('a', 'icon-button');
  add.href = addHref(plugin);
  add.title = 'Add provider';
  add.setAttribute('aria-label', `Add ${plugin} provider`);
  add.append(icon('plus'));
  return add;
}

function dot(attention) {
  const element = node('span', `state-dot ${attention}`);
  element.setAttribute('aria-hidden', 'true');
  return element;
}

function providerRows(providers, connections) {
  const list = node('ul', 'provider-rows');
  for (const provider of providers) {
    const { text, attention } = providerStatus(provider, connections);
    const link = node('a', 'provider-row');
    link.href = providerHref(provider.name);
    link.append(node('span', 'provider-row-name', provider.name));
    if (text) {
      const status = node('span', 'provider-row-status');
      if (attention) status.append(dot(attention));
      status.append(text);
      link.append(status);
    }
    const item = node('li');
    item.append(link);
    list.append(item);
  }
  return list;
}

/** A page's heading, focused when the page opens. */
export function pageHeader(title, ...details) {
  const header = node('header', 'role-header');
  const heading = node('h1', '', title);
  heading.tabIndex = -1;
  header.append(heading);
  const line = details.filter(Boolean);
  if (line.length) {
    const element = node('p', 'role-header-name');
    element.append(...line);
    header.append(element);
  }
  return header;
}

export function failure({ error }) {
  return node('p', 'error-text', error ? `Failed to load: ${error}` : 'Failed to load.');
}

/** The provider's heading and load error, above its connections. */
export function renderProviderTop(provider) {
  const plugin = readable(provider) && pluginLink(provider.plugin);
  const parts = [pageHeader(provider.name, plugin)];
  if (provider.status === 'failed') parts.push(failure(provider));
  return parts;
}

function pluginLink(name) {
  const element = node('span', 'provider-plugin-name');
  const link = node('a', '', name);
  link.href = pluginHref(name);
  element.append('Plugin ', link);
  return element;
}

/** The provider's configuration and access, below its connections, and deleting it. */
export function renderProviderDetails(provider, { managed, onDelete }) {
  const parts = [];
  const config = Object.entries(provider.config ?? {});
  if (config.length)
    parts.push(
      section(
        'Configuration',
        config.map(([key, value]) =>
          isBlock(value)
            ? detailRow(node('code', 'role-key', key), '', [renderValue(value)])
            : detailRow(node('code', 'role-key', key), renderValue(value)),
        ),
      ),
    );
  if (provider.capabilities)
    parts.push(section('Access', [accessList(accessLines(provider.capabilities))]));
  if (provider.capabilities?.workspace)
    parts.push(section('Provider workspace', [renderValue(provider.capabilities.workspace)]));
  if (managed) parts.push(deleteButton('Delete provider', `delete:${provider.name}`, onDelete));
  return parts;
}

function accessList(lines) {
  if (!lines.length) return node('p', 'role-empty', 'No access');
  const list = node('ul', 'access-list');
  for (const line of lines) {
    const item = node('li', line.risk ? 'caution' : '', line.text);
    if (line.risk) item.append(' (high risk)');
    list.append(item);
  }
  return list;
}

/** A plugin's page: its providers, its component and what can be done with it. */
export function renderPluginPage(group, { connections, inUse, onRemove }) {
  const [plugin] = group.plugins;
  const source = plugin && (plugin.source === 'installed' ? 'Installed' : 'Bundled');
  const parts = [pageHeader(group.name, source)];
  if (plugin?.status === 'failed') parts.push(failure(plugin));
  const providers = section(
    'Providers',
    group.providers.length
      ? [providerRows(group.providers, connections)]
      : [node('p', 'role-empty', 'No providers')],
  );
  if (plugin?.status === 'loaded') {
    const add = node('a', 'text-button provider-add');
    add.href = addHref(group.name);
    add.append(icon('plus'), 'Add provider');
    providers.append(add);
  }
  parts.push(providers);
  group.plugins.forEach((entry, index) => {
    const rows = [
      entry.url && detailRow(label('Address'), entry.url),
      entry.sha256 && detailRow(label('SHA-256'), entry.sha256),
      entry.imports &&
        detailRow(label('Can use'), entry.imports.length ? '' : 'Nothing', entry.imports.map(code)),
    ];
    if (index) {
      parts.push(section('Installed, not used', [failure(entry), ...rows]));
    } else if (rows.some(Boolean)) parts.push(section('Component', rows));
    if (entry.source === 'installed' && (index || !inUse))
      parts.push(
        deleteButton('Remove plugin', `remove:${index}`, () => onRemove(entry, `remove:${index}`)),
      );
  });
  return parts;
}

function code(text) {
  const element = node('p', 'role-field');
  element.append(node('code', '', text));
  return element;
}

function section(label, rows) {
  const element = node('section', 'role-section');
  const list = node('div', 'role-rows');
  list.append(...rows.filter(Boolean));
  element.append(node('h2', 'role-section-heading', label), list);
  return element;
}

function label(text) {
  return node('span', 'role-label', text);
}

function detailRow(name, value, details = []) {
  const element = node('div', 'role-row');
  const line = node('div', 'role-line');
  line.append(name);
  if (typeof value === 'string') line.append(node('span', 'role-value', value));
  else if (value) {
    const shown = node('span', 'role-value');
    shown.append(value);
    line.append(shown);
  }
  element.append(line);
  if (details.length) {
    const body = node('div', 'role-details');
    body.append(...details);
    element.append(body);
  }
  return element;
}

function deleteButton(label, key, onclick) {
  const button = node('button', 'text-button provider-delete', label);
  button.type = 'button';
  button.dataset.key = key;
  button.onclick = onclick;
  return button;
}
