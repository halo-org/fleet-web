import { request } from './api.js';
import { signInChoices } from './sign-in.js';

const flags = {
  blobs: 'Read and create attachments',
  workers: 'Keep private workers between calls',
  credentials: 'Read saved sign-ins for this provider',
  agents: 'Create agents, message them and read their history',
  tool_calls: 'Read and cancel the agent’s other tool calls',
};

export const validName = (name) => /^[\w-]+$/.test(name);

/** Whether Fleet could read a provider's stored record. Otherwise it has no plugin or access. */
export const readable = (provider) => provider.plugin !== undefined;

/** Whether a readable provider uses the plugin. */
export function pluginInUse(name, providers) {
  return providers.some((provider) => readable(provider) && provider.plugin === name);
}

const routes = [
  [/^#providers$/, () => ({ page: 'list' })],
  [/^#providers\/([^/]+)$/, (name) => ({ page: 'provider', name })],
  [/^#providers\/([^/]+)\/edit$/, (name) => ({ page: 'edit', name })],
  [/^#new-provider(?:\/([^/]+))?$/, (plugin) => ({ page: 'new', plugin })],
  [/^#plugins\/([^/]+)$/, (name) => ({ page: 'plugin', name })],
  [/^#plugins\/([^/]+)\/upgrade$/, (name) => ({ page: 'upgrade', name })],
  [/^#new-plugin$/, () => ({ page: 'install' })],
];

/** The providers page a location hash names, or null for other pages. */
export function providerRoute(hash) {
  for (const [pattern, page] of routes) {
    const match = pattern.exec(hash);
    if (!match) continue;
    try {
      return page(match[1] && decodeURIComponent(match[1]));
    } catch {
      return page(match[1]);
    }
  }
  return null;
}

/**
 * Providers grouped by the plugin they use, each group with the plugin's entries in `plugins`.
 * Groups with providers come first, then unused plugins, each by name. A bundled plugin shadowing
 * an installed one of the same name comes first in its group. Providers Fleet could not read have
 * no plugin and form the last group, named null.
 */
export function providerGroups(providers, plugins = []) {
  const groups = new Map();
  const group = (name) => {
    if (!groups.has(name)) groups.set(name, { name, plugins: [], providers: [] });
    return groups.get(name);
  };
  for (const plugin of plugins) group(plugin.name).plugins.push(plugin);
  for (const provider of providers)
    group(readable(provider) ? provider.plugin : null).providers.push(provider);
  const byName = (a, b) => a.name.localeCompare(b.name);
  const all = [...groups.values()];
  for (const entry of all) {
    entry.providers.sort(byName);
    entry.plugins.sort(
      (a, b) => (a.source === 'bundled' ? 0 : 1) - (b.source === 'bundled' ? 0 : 1),
    );
  }
  const named = all.filter((entry) => entry.name !== null);
  return [
    ...named.filter((entry) => entry.providers.length).sort(byName),
    ...named.filter((entry) => !entry.providers.length).sort(byName),
    ...all.filter((entry) => entry.name === null),
  ];
}

/**
 * A short line on a provider's state, and what kind of attention it needs: `failed` when it did not
 * load, `sign-in` when a connection can be signed in or asked for more access, and otherwise none.
 */
export function providerStatus(provider, connections) {
  if (provider.status === 'failed') return { text: 'Failed to load', attention: 'failed' };
  const own = connections.filter((connection) => connection.provider === provider.name);
  const named = (connection, text) => (own.length > 1 ? `${connection.title}: ${text}` : text);
  for (const connection of own) {
    if (connection.connected && connection.requested_scopes?.length)
      return { text: named(connection, 'Asks for more access'), attention: 'sign-in' };
    if (!connection.connected && signInChoices(connection).methods.length)
      return { text: named(connection, 'Not signed in'), attention: 'sign-in' };
  }
  const connected = own.filter((connection) => connection.connected);
  if (connected.length > 1) return { text: `${connected.length} connected` };
  if (connected.length)
    return { text: connected[0].email ? `Signed in as ${connected[0].email}` : 'Connected' };
  if (own.length) return { text: named(own[0], 'Not connected') };
  return { text: '' };
}

/** Plain phrases for a provider's capabilities or a plugin's requirements, one per grant. */
export function accessLines(capabilities = {}) {
  return Object.entries(capabilities).flatMap(([key, value]) =>
    value === false || value === null || (Array.isArray(value) && !value.length)
      ? []
      : access(key, value),
  );
}

function access(key, value) {
  if (Object.hasOwn(flags, key) && value === true) return [{ text: flags[key] }];
  if (Array.isArray(value)) {
    if (key === 'http' && value.every((origin) => typeof origin === 'string'))
      return value.map((origin) => ({ text: `Send requests to ${origin}` }));
    if (key === 'filesystem' && value.every(isObject)) return value.map(mount);
    if (key === 'process' && value.every(isObject)) return value.map(command);
    if (key === 'workspaces' && value.every((name) => typeof name === 'string'))
      return value.map((name) => ({ text: `Use the role’s workspace via ${name}` }));
  }
  if (key === 'process' && value === true)
    return [{ text: 'Run any program on the server', risk: true }];
  if (key === 'workspaces' && value === true) return [{ text: 'Use the role’s workspace' }];
  if (key === 'workspaces' && value === 'own')
    return [{ text: 'Run any command in this provider’s own workspace', risk: true }];
  if (key === 'workspaces' && isObject(value) && typeof value.own === 'string')
    return [{ text: `Run any command in this provider’s own workspace on ${value.own}`, risk: true }];
  if (key === 'roles' && value === true) return [{ text: 'Read and write roles', risk: true }];
  if (key === 'roles' && value === 'read') return [{ text: 'Read roles' }];
  // Agents follow the skills they load, so writing one changes what those agents do.
  if (key === 'skills' && value === true) return [{ text: 'Read and write skills', risk: true }];
  if (key === 'skills' && value === 'read') return [{ text: 'Read skills' }];
  if (key === 'registry' && value === true)
    return [{ text: 'Manage plugins and providers, with full control of Fleet', risk: true }];
  if (key === 'registry' && value === 'read') return [{ text: 'View plugins and providers' }];
  return [{ text: `${key}: ${JSON.stringify(value)}` }];
}

function mount({ host_path, guest_path, read_only }) {
  return {
    text: `Mount ${host_path || 'a directory'}${read_only ? ' read-only' : ''} at ${guest_path}`,
  };
}

function command(entry) {
  const { program, args = [], cwd, env = [], inherit_env } = entry;
  const words = [program, ...(Array.isArray(args) ? args : [])];
  if (
    !Array.isArray(args) ||
    !Array.isArray(env) ||
    !words.every((word) => typeof word === 'string')
  )
    return { text: `process: ${JSON.stringify(entry)}` };
  const details = [
    cwd && `in ${quote(String(cwd))}`,
    env.length && `setting ${env.join(', ')}`,
    inherit_env && 'with Fleet’s environment',
  ].filter(Boolean);
  return {
    text: `Run: ${words.map(quote).join(' ')}${details.length ? ` (${details.join(', ')})` : ''}`,
  };
}

function quote(word) {
  return /^[\w@%+=:./-]+$/.test(word) ? word : JSON.stringify(word);
}

/** The lines that differ between two grants, by their wording. */
export function accessChanges(before, after) {
  const from = accessLines(before);
  const to = accessLines(after);
  const { added, removed } = listChanges(
    from.map((line) => line.text),
    to.map((line) => line.text),
  );
  return {
    added: to.filter((line) => added.includes(line.text)),
    removed: from.filter((line) => removed.includes(line.text)),
  };
}

export function listChanges(before = [], after = []) {
  return {
    added: after.filter((entry) => !before.includes(entry)),
    removed: before.filter((entry) => !after.includes(entry)),
  };
}

/** The parts of a grant only the user chooses: host directories and workspace providers. */
export function bindings(capabilities = {}) {
  return {
    mounts: Object.fromEntries(
      (Array.isArray(capabilities.filesystem) ? capabilities.filesystem : [])
        .filter((entry) => isObject(entry) && entry.host_path)
        .map((entry) => [entry.guest_path, entry.host_path]),
    ),
    workspaces: Array.isArray(capabilities.workspaces) ? capabilities.workspaces : [],
  };
}

/** Capabilities filling in a plugin's requirements with the user's choices, without empty grants. */
export function grant(requirements = {}, { mounts = {}, workspaces = [], own } = {}) {
  const capabilities = applyChoices(requirements, { mounts });
  delete capabilities.workspaces;
  if (requirements.workspaces === true && workspaces.length) capabilities.workspaces = [...workspaces];
  if (requirements.workspaces === 'own' && own) capabilities.workspaces = own;
  return compactGrant(capabilities);
}

export function compactGrant(capabilities = {}) {
  return Object.fromEntries(
    Object.entries(capabilities).filter(
      ([, value]) => value !== false && value !== null && !emptyList(value),
    ),
  );
}

/** Sets chosen host directories by guest path and, when given, the workspace providers. */
export function applyChoices(capabilities, { mounts = {}, workspaces, own } = {}) {
  const result = { ...capabilities };
  if (Array.isArray(capabilities.filesystem))
    result.filesystem = capabilities.filesystem.map((entry) => {
      if (!isObject(entry) || !Object.hasOwn(mounts, entry.guest_path)) return entry;
      const { host_path, ...rest } = entry;
      return mounts[entry.guest_path] ? { host_path: mounts[entry.guest_path], ...rest } : rest;
    });
  if (workspaces) result.workspaces = [...workspaces];
  if (own === null) delete result.workspaces;
  else if (own) result.workspaces = own;
  return result;
}

/** Only the exact target reviewed by Fleet, never a role namespace or a plugin suggestion. */
export function workspaceChoice(review, capabilities) {
  const value = capabilities.workspaces;
  if (value === undefined) return null;
  if (review.requirements?.workspaces !== 'own') {
    if (Array.isArray(value) && value.every((name) => typeof name === 'string')) return null;
  } else if (isObject(value) && Object.keys(value).length === 2) {
    const match = review.workspace_choices?.find(
      (entry) => entry.own === value.own && entry.review === value.review,
    );
    if (match) return match;
  }
  throw new Error('Choose workspace access from this review or remove it from the JSON.');
}

/** Guest paths of mounts that have no host directory yet. */
export function missingMounts(capabilities) {
  return (Array.isArray(capabilities.filesystem) ? capabilities.filesystem : [])
    .filter((entry) => isObject(entry) && !entry.host_path)
    .map((entry) => entry.guest_path);
}

/** Whether two grants allow the same access, ignoring empty grants and key order. */
export function sameGrant(a, b) {
  return canonical(compactGrant(a)) === canonical(compactGrant(b));
}

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (!isObject(value)) return JSON.stringify(value);
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
}

/**
 * Whether a plugin upgrade's requirements would change what a stored provider is granted, so its
 * access can be updated with the upgrade.
 */
export function changesGrant(entry, stored) {
  if (!stored || !readable(stored) || entry.error || !entry.proposed) return false;
  const choices = bindings(stored.capabilities);
  if (entry.proposed.workspaces === 'own') return true;
  const unchosen = entry.proposed.workspaces === true && !choices.workspaces.length;
  return unchosen || !sameGrant(stored.capabilities, grant(entry.proposed, choices));
}

/**
 * The `providers` of a plugin upgrade: new access for each chosen provider, at the version it was
 * listed with. Fleet keeps their config.
 */
export function replacements(providers, chosen) {
  return Object.fromEntries(
    providers
      .filter((provider) => chosen.has(provider.name))
      .map(({ name, version }) => [name, { version, capabilities: chosen.get(name) }]),
  );
}

function writeOnly(schema) {
  return Object.entries(isObject(schema?.properties) ? schema.properties : {})
    .filter(([, property]) => property?.writeOnly === true)
    .map(([key]) => key);
}

/**
 * A provider config from its fields, leaving out unset fields and empty secrets so Fleet keeps
 * the saved secrets. A secret marked for removal is sent as null, which removes it.
 */
export function configBody(schema, fields) {
  const secrets = writeOnly(schema);
  return Object.fromEntries(
    fields
      .map((field) => {
        if (!secrets.includes(field.name)) return [field.name, field.read()];
        if (field.removed) return [field.name, null];
        return [field.name, field.empty ? undefined : field.read()];
      })
      .filter(([, value]) => value !== undefined),
  );
}

/** Parses the capabilities JSON field. */
export function parseCapabilities(text) {
  let value;
  try {
    value = JSON.parse(text || '{}');
  } catch (error) {
    throw new Error(`Access is not valid JSON. ${error.message}`);
  }
  if (!isObject(value)) throw new Error('Access must be a JSON object.');
  return value;
}

/**
 * Runs `load` and passes its result to `apply`, ignoring results overtaken by a later run. Callers
 * of overlapping runs all settle when the latest run does, so each continues with the newest result.
 */
export function latest(load, apply) {
  let newest;
  let pending = null;
  return () => {
    const run = {};
    newest = run;
    pending ??= deferred();
    const done = pending;
    load().then(
      (result) => {
        if (run !== newest) return;
        pending = null;
        try {
          done.resolve(apply(result));
        } catch (error) {
          done.reject(error);
        }
      },
      (error) => {
        if (run !== newest) return;
        pending = null;
        done.reject(error);
      },
    );
    return done.promise;
  };
}

/**
 * Notes the text in keyed fields and which keyed control has focus, with its caret, and returns a
 * function that puts them back on the redrawn controls with the same keys. Keys that are gone are
 * dropped.
 */
export function keepInput(controls, active) {
  const values = new Map();
  let focus = null;
  for (const control of controls) {
    const { key } = control.dataset;
    if (control.localName === 'input' && control.value) values.set(key, control.value);
    if (control === active)
      focus = {
        key,
        start: control.selectionStart,
        end: control.selectionEnd,
        direction: control.selectionDirection,
      };
  }
  return (redrawn) => {
    for (const control of redrawn) {
      const { key } = control.dataset;
      if (values.has(key)) control.value = values.get(key);
      if (key !== focus?.key || control === active) continue;
      control.focus({ preventScroll: true });
      if (typeof focus.start === 'number')
        control.setSelectionRange(focus.start, focus.end, focus.direction);
    }
  };
}

function deferred() {
  const done = {};
  done.promise = new Promise((resolve, reject) => Object.assign(done, { resolve, reject }));
  return done;
}

/** Lists plugins, or returns null when Fleet cannot manage them. */
export async function listPlugins() {
  try {
    return (await request('/plugins')).data;
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
}

export async function listProviders() {
  return (await request('/providers')).data;
}

export async function previewProvider(provider) {
  return (await request('/provider-previews', { method: 'POST', body: provider })).data;
}

export function saveProvider(name, { plugin, config, capabilities }, version) {
  return request(`/providers/${encodeURIComponent(name)}`, {
    method: 'PUT',
    body: { plugin, config, capabilities },
    ...(version ? { version } : { create: true }),
  });
}

export function deleteProvider(name, version) {
  return request(`/providers/${encodeURIComponent(name)}`, { method: 'DELETE', version });
}

export async function previewPlugin(plugin) {
  return (await request('/plugin-previews', { method: 'POST', body: plugin })).data;
}

export function installPlugin(name, { url, sha256 }) {
  return request(`/plugins/${encodeURIComponent(name)}`, {
    method: 'PUT',
    body: { url, sha256 },
    create: true,
  });
}

export function upgradePlugin(name, { url, sha256, providers = {} }, version) {
  return request(`/plugins/${encodeURIComponent(name)}`, {
    method: 'PUT',
    body: { url, sha256, ...(Object.keys(providers).length && { providers }) },
    version,
  });
}

export function removePlugin(name, version) {
  return request(`/plugins/${encodeURIComponent(name)}`, { method: 'DELETE', version });
}

function isObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function emptyList(value) {
  return Array.isArray(value) && !value.length;
}
