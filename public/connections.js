import { request } from './api.js';
import { enter, removeClosed } from './motion.js';
import { showNativeSignIn } from './native-sign-in.js';
import { node, renderConfirmation } from './render.js';
import { renderRoleError } from './role-view.js';
import { attemptText, offersPaste, signInChoices, startAuthorization } from './sign-in.js';
import {
  deleteProvider,
  keepInput,
  latest,
  listPlugins,
  pluginInUse,
  providerGroups,
  readable,
  removePlugin,
} from './providers.js';
import { renderPluginForm, renderProviderForm } from './provider-forms.js';
import {
  pageHeader,
  pluginHref,
  providerHref,
  renderPluginPage,
  renderProviderDetails,
  renderProviderList,
  renderProviderTop,
} from './provider-view.js';

const attempts = new Map();
const submitting = new Set();
const refresh = latest(loadLists, showLists);
let lists = null;
let page = null;
let previous = null;
let notice = '';
const failures = new Map();

const titles = {
  list: () => 'Providers',
  provider: ({ name }) => name,
  edit: ({ name }) => `Edit ${name}`,
  new: () => 'Add provider',
  plugin: ({ name }) => name,
  upgrade: ({ name }) => `Upgrade ${name}`,
  install: () => 'Add plugin',
};

/**
 * Opens the providers page `route` in `container`, drawing it from the last lists while newer
 * ones load. `onChange` is called when the page's title or header links change.
 */
export function openProviders(container, route, onChange) {
  // The page this history entry was opened from, kept for when it is returned to.
  if (history.state?.providersFrom === undefined)
    history.replaceState({ ...history.state, providersFrom: previous }, '');
  const current = {
    route,
    container,
    onChange,
    hash: location.hash,
    from: history.state.providersFrom,
    previous,
    title: titles[route.page](route),
    back: route.page !== 'list',
    edit: '',
    upgrade: '',
    alert: node('p', 'error-text provider-alert'),
  };
  current.alert.setAttribute('role', 'alert');
  showLine(current.alert, notice || (route.page === 'provider' && failures.get(route.name)) || '');
  if (route.page === 'provider') failures.delete(route.name);
  notice = '';
  page = current;
  container.signature = null;
  container.replaceChildren();
  setTimeout(() => {
    if (page === current && !container.childElementCount)
      container.append(node('p', 'role-notice', 'Loading…'));
  }, 500);
  if (lists && found(route)) draw(current);
  load(current);
  return current;
}

/** Leaves the open page, discarding its form and cancelling its confirmation. */
export function closeProviders() {
  previous = page?.hash ?? null;
  page?.stopSignIn?.();
  page?.confirmation?.dialog.close();
  page?.container.replaceChildren();
  page = null;
}

async function load(current) {
  try {
    await refresh();
  } catch (error) {
    if (page !== current) return;
    if (current.form) return;
    if (current.drawn) showLine(current.alert, error.message);
    else
      renderRoleError(current.container, 'Could not load providers.', error.message, () => {
        current.container.replaceChildren(node('p', 'role-notice', 'Loading…'));
        load(current);
      });
  }
}

function loadLists() {
  return Promise.all([
    request('/providers'),
    request('/connections'),
    listPlugins().catch((error) => error),
  ]);
}

function showLists([{ data: providers }, { data: connections }, pluginList]) {
  const failed = pluginList instanceof Error;
  lists = {
    providers,
    connections,
    plugins: failed ? null : pluginList,
    warning: failed ? `Could not load plugins. ${pluginList.message}` : '',
  };
  if (page) draw(page);
}

function found({ page: kind, name }) {
  if (['provider', 'edit'].includes(kind))
    return lists.providers.some((provider) => provider.name === name);
  if (kind === 'plugin')
    return providerGroups(lists.providers, lists.plugins ?? []).some(
      (group) => group.name === name,
    );
  if (kind === 'upgrade') return !!lists.plugins?.some((plugin) => plugin.name === name);
  return true;
}

function draw(current) {
  if (current.form) {
    // A form drawn from earlier lists can't be sent once Fleet says it can't manage plugins.
    if (lists.plugins || lists.warning) return;
    current.form.inert = true;
    showLine(current.alert, 'This Fleet can’t change plugins or providers.');
    return;
  }
  const { route, container } = current;
  const first = !current.drawn;
  current.drawn = true;
  const managed = !!lists.plugins;
  const groups = providerGroups(lists.providers, lists.plugins ?? []);
  const provider = lists.providers.find((entry) => entry.name === route.name);
  const group = groups.find((entry) => entry.name === route.name);
  if (route.page === 'list') {
    if (lists.warning) {
      showLine(current.alert, lists.warning);
      current.warned = true;
    } else if (current.warned) {
      showLine(current.alert, '');
      current.warned = false;
    }
    redraw(container, JSON.stringify([lists.providers, lists.connections, lists.plugins]), () => [
      current.alert,
      ...renderProviderList({ groups, connections: lists.connections, managed }),
    ]);
  } else if (route.page === 'provider') {
    if (!provider) return missing(current, 'This provider could not be found.');
    drawProvider(current, provider, managed);
    current.edit = managed && readable(provider) ? `${providerHref(provider.name)}/edit` : '';
  } else if (route.page === 'plugin') {
    if (!group) return missing(current, 'This plugin could not be found.');
    const [plugin] = group.plugins;
    const names = group.providers.map((entry) => entry.name);
    const connections = lists.connections.filter((entry) => names.includes(entry.provider));
    redraw(container, JSON.stringify([group, connections, managed]), () => {
      const [header, ...rest] = renderPluginPage(group, {
        connections,
        inUse: pluginInUse(group.name, lists.providers),
        onRemove: (entry, key) => confirmRemove(current, entry, key),
      });
      return [header, current.alert, ...rest];
    });
    current.upgrade =
      managed && plugin?.source === 'installed' ? `${pluginHref(group.name)}/upgrade` : '';
  } else if (!managed) {
    return missing(current, 'This Fleet can’t change plugins or providers.');
  } else if (route.page === 'edit') {
    if (!provider || !readable(provider)) return missing(current, 'This provider can’t be edited.');
    showProviderForm(current, provider);
  } else if (route.page === 'new') {
    const plugin = route.plugin && lists.plugins.find((entry) => entry.name === route.plugin);
    if (route.plugin && plugin?.status !== 'loaded')
      return missing(current, `${route.plugin} isn’t loaded, so it can’t have new providers.`);
    showProviderForm(current);
  } else if (route.page === 'upgrade') {
    if (group?.plugins[0]?.source !== 'installed')
      return missing(current, 'Only installed plugins can be upgraded.');
    showPluginForm(current, group.plugins[0]);
  } else showPluginForm(current);
  current.onChange();
  if (first) {
    enter(container);
    focusPage(current);
  }
}

/** Replaces `container`'s content when its data changed, keeping focus on the same control. */
function redraw(container, signature, build) {
  if (container.signature === signature) return;
  container.signature = signature;
  const active = container.contains(document.activeElement) && document.activeElement;
  const key = active && (active.dataset.key || active.getAttribute('href'));
  container.replaceChildren(...build());
  if (key) controlFor(container, key)?.focus({ preventScroll: true });
}

function controlFor(container, key) {
  return [...container.querySelectorAll('[data-key], a[href]')].find(
    (control) => (control.dataset.key || control.getAttribute('href')) === key,
  );
}

function missing(current, message) {
  current.stopSignIn?.();
  current.regions = null;
  current.edit = '';
  current.upgrade = '';
  current.container.signature = null;
  current.container.replaceChildren(node('p', 'role-notice', message));
  current.onChange();
}

/** Puts focus on the page unless the user has moved it, as Roles does. */
function focusPage(current) {
  const active = document.activeElement;
  if (active && active !== document.body && active.getClientRects().length) return;
  const { container, route, previous } = current;
  const field = current.form && container.querySelector('input, select, textarea');
  const target =
    route.page === 'list'
      ? previous && controlFor(container, previous)
      : field && matchMedia('(pointer: fine)').matches
        ? field
        : container.querySelector('h1');
  target?.focus({ preventScroll: true });
  if (route.page === 'list') target?.scrollIntoView({ block: 'nearest' });
}

/**
 * Leaves for `hash`. Going back when the page came from there keeps the history as if the page
 * had not been opened.
 */
function leave(hash, message = '') {
  notice = message;
  if (page?.from === hash) history.back();
  else location.replace(hash);
}

function drawProvider(current, provider, managed) {
  if (!current.regions) {
    current.regions = {
      top: node('div', 'provider-region'),
      native: node('section', 'role-section'),
      cards: node('section', 'role-section provider-connections'),
      details: node('div', 'provider-region'),
    };
    current.regions.cards.append(node('h2', 'role-section-heading', 'Sign-in'));
    const { top, native, cards, details } = current.regions;
    current.container.replaceChildren(top, current.alert, native, cards, details);
  }
  const { top, native, cards, details } = current.regions;
  const available =
    provider.status === 'loaded' &&
    provider.native_sign_in === true &&
    provider.version &&
    typeof provider.capabilities?.environment === 'string';
  if (!available || native.version !== provider.version) {
    current.stopSignIn?.();
    native.hidden = !available;
    native.version = available ? provider.version : null;
    native.replaceChildren();
    if (available) current.stopSignIn = showNativeSignIn(native, provider);
  }
  const signature = JSON.stringify([provider, managed]);
  redraw(top, signature, () => renderProviderTop(provider));
  drawCards(
    cards,
    lists.connections.filter((connection) => connection.provider === provider.name),
  );
  redraw(details, signature, () =>
    renderProviderDetails(provider, { managed, onDelete: () => confirmDelete(current, provider) }),
  );
}

/** Updates the connection cards, replacing only those whose connection or sign-in changed. */
function drawCards(section, connections) {
  section.hidden = !connections.length;
  const old = new Map(
    [...section.querySelectorAll(':scope > .connection-card')].map((card) => [
      card.dataset.id,
      card,
    ]),
  );
  const keyed = () => section.querySelectorAll('[data-key]');
  const restore = keepInput(keyed(), document.activeElement);
  const keep = new Set();
  let position = section.firstElementChild.nextElementSibling;
  for (const connection of connections) {
    const attempt = attempts.get(connection.id);
    const signature = JSON.stringify([connection, attempt]);
    let card = old.get(connection.id);
    if (card?.signature !== signature) {
      const next = render(connection);
      next.dataset.id = connection.id;
      next.signature = signature;
      if (card === position) position = next;
      card?.replaceWith(next);
      card = next;
    }
    keep.add(card);
    if (card !== position) section.insertBefore(card, position);
    position = card.nextElementSibling;
  }
  for (const card of old.values()) if (!keep.has(card)) card.remove();
  restore(keyed());
}

/** A key naming a card's control by its connection, which survives a redraw. */
function controlKey(kind, ...parts) {
  return [kind, ...parts.map(encodeURIComponent)].join(':');
}

/** The control on screen with the key of `control`, which a redraw may have replaced. */
function onScreen(control) {
  return control.isConnected
    ? control
    : page?.container.querySelector(`[data-key="${CSS.escape(control.dataset.key)}"]`);
}

/** Clears sent text from its field on screen, unless the user has changed it since. */
function clearSent(input, value) {
  const field = onScreen(input);
  if (field?.value === value) field.value = '';
}

/** Lets a card's form be sent again, through its button on screen. */
function release(button) {
  submitting.delete(button.dataset.key);
  const current = onScreen(button);
  if (current) current.disabled = false;
}

/**
 * Shows an error on the open page. A provider's error shows only on its page, and is kept for
 * when the page opens next if it is not open.
 */
function showError(error, provider) {
  if (provider && (page?.route.page !== 'provider' || page.route.name !== provider)) {
    if (error) failures.set(provider, error.message);
    else failures.delete(provider);
  } else if (page) showLine(page.alert, error?.message || '');
}

function showLine(line, message) {
  line.textContent = message;
  line.hidden = !message;
}

function formPage(current, title) {
  const container = node('div');
  current.container.signature = null;
  current.container.replaceChildren(pageHeader(title), current.alert, container);
  return container;
}

/** Whether `form` is the one on screen, so its results may act on the page. */
function showing(form) {
  return !!form && page?.form === form;
}

function showProviderForm(current, provider, message) {
  const opener = provider
    ? providerHref(provider.name)
    : current.route.plugin
      ? pluginHref(current.route.plugin)
      : '#providers';
  let form;
  form = renderProviderForm(formPage(current, current.title), {
    provider,
    plugins: lists.plugins,
    providers: lists.providers,
    selected: current.route.plugin,
    message,
    onCancel: () => leave(opener),
    onSaved: (name) => {
      if (!showing(form)) refresh().catch(() => {});
      else if (provider) leave(opener);
      else location.replace(providerHref(name));
    },
    onConflict: () => reloadProvider(current, form, provider.name),
  });
  current.form = form;
}

/** Reloads after a conflict, and acts only if `form` is still open once the lists are newest. */
async function reloadProvider(current, form, name) {
  try {
    await refresh();
  } catch (error) {
    if (showing(form)) leave(providerHref(name), error.message);
    return;
  }
  if (!showing(form)) return;
  const provider = lists.providers.find((entry) => entry.name === name);
  if (!lists.plugins) leave(providerHref(name));
  else if (provider && readable(provider)) {
    showProviderForm(
      current,
      provider,
      'This provider changed elsewhere and was reloaded. Review it and save again.',
    );
    focusPage(current);
  } else if (provider) leave(providerHref(name), `${name} changed elsewhere and can’t be read.`);
  else leave('#providers', `${name} was deleted elsewhere.`);
}

function showPluginForm(current, plugin, message) {
  const opener = plugin ? pluginHref(plugin.name) : '#providers';
  let form;
  form = renderPluginForm(formPage(current, current.title), {
    plugin,
    message,
    onCancel: () => leave(opener),
    onSaved: (name) => {
      if (!showing(form)) refresh().catch(() => {});
      else if (plugin) leave(opener);
      else location.replace(pluginHref(name));
    },
    onConflict: (conflict) => reloadPlugin(current, form, plugin.name, conflict),
  });
  current.form = form;
}

async function reloadPlugin(current, form, name, message) {
  try {
    await refresh();
  } catch (error) {
    if (showing(form)) leave(pluginHref(name), error.message);
    return;
  }
  if (!showing(form)) return;
  const plugin = lists.plugins?.find((entry) => entry.name === name);
  if (plugin?.source === 'installed') {
    showPluginForm(current, plugin, message);
    focusPage(current);
  } else if (lists.plugins) leave('#providers', `${name} was removed elsewhere.`);
  else leave(pluginHref(name), message);
}

function confirm(current, key, { title, description, label, busyLabel, action, conflict }) {
  const confirmation = renderConfirmation(document.body, {
    title,
    description,
    label,
    onConfirm: async () => {
      confirmation.update({ label: busyLabel, busy: true });
      try {
        await action();
      } catch (error) {
        if (error.status !== 412) {
          confirmation.update({ label, message: error.message });
          return;
        }
        confirmation.dialog.close();
        const failed = await refresh().then(
          () => '',
          (failure) => ` Could not load the current version. ${failure.message}`,
        );
        if (page === current) showLine(current.alert, conflict + failed);
        return;
      }
      confirmation.dialog.close();
      if (page === current) leave('#providers');
    },
  });
  current.confirmation = confirmation;
  confirmation.dialog.onclose = () => {
    removeClosed(confirmation.dialog);
    if (page === current) controlFor(current.container, key)?.focus();
  };
}

function confirmDelete(current, provider) {
  confirm(current, `delete:${provider.name}`, {
    title: `Delete ${provider.name}?`,
    description:
      'Its saved sign-ins are deleted too. Roles that use it stop working until it is recreated.',
    label: 'Delete provider',
    busyLabel: 'Deleting…',
    action: () => deleteProvider(provider.name, provider.version),
    conflict: `${provider.name} changed elsewhere. Check it before deleting it.`,
  });
}

function confirmRemove(current, plugin, key) {
  confirm(current, key, {
    title: `Remove ${plugin.name}?`,
    description: 'Providers can no longer be created from it.',
    label: 'Remove plugin',
    busyLabel: 'Removing…',
    action: () => removePlugin(plugin.name, plugin.version),
    conflict: `${plugin.name} changed elsewhere. Check it before removing it.`,
  });
}

function render(connection) {
  const card = node('section', 'connection-card');
  const heading = node('div', 'connection-heading');
  heading.append(
    node('h4', '', connection.title),
    node(
      'p',
      'connection-account',
      connection.connected ? connection.email || 'Connected' : 'Not connected',
    ),
  );
  card.append(heading);
  if (connection.description) card.append(node('p', '', connection.description));

  if (connection.connected) {
    const actions = node('div', 'connection-actions');
    if (connection.manage_url?.startsWith('https://')) {
      const manage = node('a', 'text-button', 'Manage connection');
      manage.href = connection.manage_url;
      manage.target = '_blank';
      manage.rel = 'noopener noreferrer';
      manage.dataset.key = controlKey('manage', connection.id);
      actions.append(manage);
    }
    const signOut = node('button', 'text-button', 'Sign out');
    signOut.type = 'button';
    signOut.dataset.key = controlKey('sign-out', connection.id);
    signOut.onclick = async () => {
      signOut.disabled = true;
      showError(null, connection.provider);
      try {
        const { data } = await request(
          `/connections/${encodeURIComponent(connection.id)}/credential`,
          { method: 'DELETE' },
        );
        attempts.delete(connection.id);
        await refresh();
        if (!data.revocation_confirmed)
          showError(
            new Error(
              'Signed out locally. Remote revocation could not be confirmed. You can disconnect the app in your provider’s settings.',
            ),
            connection.provider,
          );
      } catch (error) {
        signOut.disabled = false;
        showError(error, connection.provider);
      }
    };
    actions.append(signOut);
    card.append(actions);
  }
  const attempt = attempts.get(connection.id);
  const { note, methods } = signInChoices(connection);
  if (note) card.append(node('p', '', note));
  // Sign-in methods are equal choices, so they share a row and none stands out.
  const choices = node('div', 'connection-methods');
  for (const method of methods) {
    if (method.kind === 'oauth') {
      const starting = attempt?.method === method.name && !attempt.url;
      const signIn = node('button', 'outline-button', starting ? 'Connecting…' : method.title);
      signIn.type = 'button';
      signIn.disabled = Boolean(attempt);
      signIn.dataset.key = controlKey('sign-in', connection.id, method.name);
      signIn.onclick = () => authorize(connection, method, signIn);
      choices.append(signIn);
      if (!choices.isConnected) card.append(choices);
    } else if (method.kind === 'api_key') {
      const form = node('form', 'connection-key');
      const key = node('input', '');
      key.type = 'password';
      key.placeholder = method.title;
      key.autocomplete = 'off';
      key.required = true;
      key.setAttribute('aria-label', `${connection.title} API key`);
      key.dataset.key = controlKey('api-key', connection.id, method.name);
      // The field is named for the key, so the button says only what it does with it.
      const save = node('button', 'outline-button', 'Save');
      save.setAttribute('aria-label', `Save ${method.title}`);
      save.type = 'submit';
      save.dataset.key = controlKey('save-key', connection.id, method.name);
      save.disabled = submitting.has(save.dataset.key);
      form.append(key, save);
      form.onsubmit = async (event) => {
        event.preventDefault();
        const value = key.value;
        submitting.add(save.dataset.key);
        save.disabled = true;
        showError(null, connection.provider);
        try {
          await request(`/connections/${encodeURIComponent(connection.id)}/credential`, {
            method: 'PUT',
            body: { method: method.name, key: value },
          });
          submitting.delete(save.dataset.key);
          clearSent(key, value);
          await refresh();
        } catch (error) {
          release(save);
          showError(error, connection.provider);
        }
      };
      card.append(form);
    }
  }
  if (attempt?.url && connection.methods.some((entry) => entry.name === attempt.method)) {
    card.append(node('p', '', attemptText(attempt)));
    const link = node('a', 'text-button', 'Open sign-in page');
    link.id = `sign-in-${attempt.id}`;
    link.dataset.key = controlKey('sign-in-page', connection.id, attempt.id);
    link.href = attempt.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    card.append(link);
    if (offersPaste(attempt)) {
      card.append(
        node(
          'p',
          '',
          'If the sign-in page can’t reach Fleet, paste the address it finished on here.',
        ),
      );
      card.append(paste(connection, attempt));
    }
  }
  return card;
}

function paste(connection, attempt) {
  const form = node('form', 'connection-key');
  const address = node('input', '');
  address.type = 'url';
  address.placeholder = 'Sign-in page address';
  address.autocomplete = 'off';
  address.required = true;
  address.setAttribute('aria-label', `${connection.title} sign-in address`);
  address.dataset.key = controlKey('sign-in-address', connection.id, attempt.id);
  const finish = node('button', 'outline-button', 'Finish sign-in');
  finish.type = 'submit';
  finish.dataset.key = controlKey('finish-sign-in', connection.id, attempt.id);
  finish.disabled = submitting.has(finish.dataset.key);
  form.append(address, finish);
  form.onsubmit = async (event) => {
    event.preventDefault();
    const value = address.value;
    submitting.add(finish.dataset.key);
    finish.disabled = true;
    showError(null, connection.provider);
    try {
      await request(
        `/connections/${encodeURIComponent(connection.id)}/authorizations/${encodeURIComponent(attempt.id)}/callback`,
        { method: 'POST', body: { url: value } },
      );
      clearSent(address, value);
    } catch (error) {
      showError(error, connection.provider);
    } finally {
      release(finish);
    }
  };
  return form;
}

async function authorize(connection, method, signIn) {
  const attempt = { method: method.name };
  attempts.set(connection.id, attempt);
  signIn.disabled = true;
  if (method.resource) signIn.textContent = 'Connecting…';
  showError(null, connection.provider);
  try {
    if (method.resource) await refresh();
    Object.assign(attempt, await startAuthorization(connection, method));
    await refresh();
    const active = document.activeElement;
    const moved = active !== document.body && active?.dataset.key !== signIn.dataset.key;
    if (method.resource && !moved) document.getElementById(`sign-in-${attempt.id}`)?.focus();
    await poll(connection, attempt);
  } catch (error) {
    if (attempts.get(connection.id) === attempt) showError(error, connection.provider);
  } finally {
    if (attempt.id) localStorage.removeItem(`fleet-oauth:${attempt.id}`);
    if (attempts.get(connection.id) === attempt) attempts.delete(connection.id);
    signIn.disabled = false;
    signIn.textContent = method.title;
    await refresh().catch((error) => showError(error, connection.provider));
  }
}

async function poll(connection, attempt) {
  const deadline = Date.now() + 11 * 60_000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    if (attempts.get(connection.id) !== attempt) return;
    const { data } = await request(
      `/connections/${encodeURIComponent(connection.id)}/authorizations/${attempt.id}`,
      {
        signal: AbortSignal.timeout(40_000),
      },
    );
    if (data.status === 'failed')
      throw new Error(data.error || 'Sign-in failed. Please try again.');
    if (data.status === 'complete') return;
  }
  throw new Error('Sign-in expired. Please try again.');
}
