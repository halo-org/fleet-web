import { request } from './api.js';
import { icon, renderConfirmation } from './render.js';
import { attemptText, offersPaste, signInChoices, startAuthorization } from './sign-in.js';
import {
  deleteProvider,
  keepInput,
  latest,
  listPlugins,
  pluginInUse,
  readable,
  removePlugin,
} from './providers.js';
import { renderPluginForm, renderProviderForm } from './provider-forms.js';

const button = document.createElement('button');
button.type = 'button';
button.className = 'sidebar-row';
button.append(icon('plug'), 'Providers');
document.getElementById('roles-link').after(button);

const dialog = document.createElement('dialog');
dialog.setAttribute('aria-labelledby', 'connections-title');
dialog.innerHTML = `
  <div class="dialog-content">
    <div class="dialog-heading">
      <h2 id="connections-title">Providers</h2>
      <button class="icon-button" aria-label="Close providers"></button>
    </div>
    <div class="provider-list">
      <div class="connection-cards"></div>
      <div class="connection-actions" hidden>
        <button type="button" class="text-button" data-key="add-provider">Add provider</button>
      </div>
      <details class="plugin-section" hidden>
        <summary class="section-heading">
          <span class="heading-label"><span class="section-chevron"></span>Plugins</span>
        </summary>
        <div class="plugin-cards"></div>
        <div class="connection-actions">
          <button type="button" class="text-button" data-key="add-plugin">Add plugin</button>
        </div>
      </details>
      <p class="error-text" role="alert" hidden></p>
    </div>
    <div class="provider-panel" hidden></div>
  </div>`;
document.body.append(dialog);
dialog.querySelector('.icon-button').append(icon('close'));
dialog.querySelector('.icon-button').onclick = () => dialog.close();
dialog.addEventListener('click', (event) => {
  if (event.target === dialog) dialog.close();
});

const cards = dialog.querySelector('.connection-cards');
const errorText = dialog.querySelector('[role="alert"]');
const title = dialog.querySelector('#connections-title');
const list = dialog.querySelector('.provider-list');
const panel = dialog.querySelector('.provider-panel');
const addProvider = dialog.querySelector('[data-key="add-provider"]');
const plugins = dialog.querySelector('.plugin-section');
const pluginCards = dialog.querySelector('.plugin-cards');
const attempts = new Map();
const submitting = new Set();
let state = { providers: [], plugins: null };
let warned = false;
const refresh = latest(loadLists, showLists);
title.tabIndex = -1;
plugins.querySelector('.section-chevron').append(icon('chevron'));
addProvider.onclick = () => openProvider();
dialog.querySelector('[data-key="add-plugin"]').onclick = () => openPlugin();
dialog.addEventListener('cancel', (event) => {
  if (panel.hidden) return;
  event.preventDefault();
  showList(panel.dataset.opener);
});
dialog.addEventListener('close', () => {
  if (!dialog.open) showList();
});

/** A key naming a list control by the connection it belongs to, which survives a redraw. */
function controlKey(kind, ...parts) {
  return [kind, ...parts.map(encodeURIComponent)].join(':');
}

function element(tag, className, text) {
  const item = document.createElement(tag);
  item.className = className;
  if (text) item.textContent = text;
  return item;
}

function showError(error) {
  errorText.textContent = error?.message || '';
  errorText.hidden = !error;
  warned = false;
}

/** The control on screen with the key of `control`, which a redraw may have replaced. */
function onScreen(control) {
  return control.isConnected
    ? control
    : list.querySelector(`[data-key="${CSS.escape(control.dataset.key)}"]`);
}

/** Clears sent text from its field on screen, unless the user has changed it since. */
function clearSent(input, value) {
  const field = onScreen(input);
  if (field?.value === value) field.value = '';
}

/** Lets a list form be sent again, through its button on screen. */
function release(button) {
  submitting.delete(button.dataset.key);
  const current = onScreen(button);
  if (current) current.disabled = false;
}

/** Opens the dialog on the list, without a form or text left from when it was last open. */
function showDialog() {
  showList();
  for (const input of cards.querySelectorAll('input')) input.value = '';
  dialog.showModal();
}

button.onclick = async () => {
  if (!cards.childElementCount) cards.append(element('p', 'connection-empty', 'Loading…'));
  showDialog();
  showError(null);
  try {
    await refresh();
  } catch (error) {
    cards.querySelector(':scope > .connection-empty')?.remove();
    showError(error);
  }
};

function loadLists() {
  return Promise.all([
    request('/providers'),
    request('/connections'),
    listPlugins().catch((error) => error),
  ]);
}

function showLists([{ data: providers }, { data: connections }, pluginList]) {
  const failed = pluginList instanceof Error;
  state = { providers, plugins: failed ? null : pluginList };
  const managed = !!state.plugins;
  const keyed = () => list.querySelectorAll('[data-key]');
  const restore = keepInput(keyed(), document.activeElement);
  cards.replaceChildren(
    ...providers.map((provider) => {
      const card = element('section', 'provider-card');
      const heading = element('h3', 'provider-heading', provider.name);
      if (readable(provider)) heading.append(element('span', 'provider-plugin', provider.plugin));
      card.append(heading);
      if (provider.status === 'failed') card.append(failure(provider));
      const items = connections.filter((connection) => connection.provider === provider.name);
      card.append(...items.map(render));
      if (!items.length && provider.status !== 'failed')
        card.append(element('p', 'connection-empty', 'No sign-in required.'));
      if (managed) card.append(providerActions(provider));
      return card;
    }),
  );
  if (!providers.length) cards.append(element('p', 'connection-empty', 'No providers configured.'));
  addProvider.parentElement.hidden = !managed;
  plugins.hidden = !managed;
  if (managed) pluginCards.replaceChildren(...pluginList.map((plugin) => renderPlugin(plugin)));
  restore(keyed());
  if (failed) {
    showError(new Error(`Could not load plugins. ${pluginList.message}`));
    warned = true;
  } else if (warned) showError(null);
}

function failure({ error }) {
  return element('p', 'error-text', error ? `Failed to load: ${error}` : 'Failed to load.');
}

function actionButton(label, key, onclick) {
  const action = element('button', 'text-button', label);
  action.type = 'button';
  action.dataset.key = key;
  action.onclick = onclick;
  return action;
}

function providerActions(provider) {
  const actions = element('div', 'connection-actions');
  if (readable(provider))
    actions.append(actionButton('Edit', `edit:${provider.name}`, () => openProvider(provider)));
  actions.append(actionButton('Delete', `delete:${provider.name}`, () => confirmDelete(provider)));
  return actions;
}

function renderPlugin(plugin) {
  const card = element('section', 'connection-card');
  const heading = element('div', 'connection-heading');
  const installed = plugin.source === 'installed';
  heading.append(
    element('h4', '', plugin.name),
    element(
      'p',
      'connection-account',
      [installed ? 'Installed' : 'Bundled', installed && plugin.sha256?.slice(0, 12)]
        .filter(Boolean)
        .join(' · '),
    ),
  );
  card.append(heading);
  if (plugin.status === 'failed') card.append(failure(plugin));
  if (installed) {
    const actions = element('div', 'connection-actions');
    const shadowed = state.plugins.some(
      (entry) => entry.source === 'bundled' && entry.name === plugin.name,
    );
    if (!shadowed)
      actions.append(actionButton('Upgrade', `upgrade:${plugin.name}`, () => openPlugin(plugin)));
    if (shadowed || !pluginInUse(plugin.name, state.providers))
      actions.append(actionButton('Remove', `remove:${plugin.name}`, () => confirmRemove(plugin)));
    card.append(actions);
  }
  return card;
}

function focusKey(key) {
  const target = key && dialog.querySelector(`[data-key="${CSS.escape(key)}"]`);
  if (target?.getClientRects().length) target.focus();
  else if (!addProvider.parentElement.hidden) addProvider.focus();
  else title.focus();
}

function showList(key) {
  const opened = !panel.hidden;
  panel.hidden = true;
  panel.replaceChildren();
  list.hidden = false;
  title.textContent = 'Providers';
  if (opened && dialog.open) focusKey(key);
}

function showPanel(heading, opener, render) {
  showError(null);
  list.hidden = true;
  panel.hidden = false;
  panel.dataset.opener = opener;
  title.textContent = heading;
  render(panel);
  dialog.scrollTop = 0;
  const field = panel.querySelector('input, select, textarea');
  if (field && matchMedia('(pointer: fine)').matches) field.focus();
  else title.focus();
}

async function changed(key, message) {
  showList();
  const focused = document.activeElement;
  try {
    await refresh();
    if (message) showError(new Error(message));
  } catch (error) {
    showError(error);
  }
  const active = document.activeElement;
  const moved =
    active !== document.body &&
    active !== focused &&
    (active.dataset.key === undefined || active.dataset.key !== focused.dataset?.key);
  if (!moved) focusKey(key);
}

/** Runs a form's completion only while that form is open, and otherwise just updates the list. */
function current(form, action) {
  return (...args) => (form.isConnected ? action(...args) : refresh().catch(() => {}));
}

function openProvider(provider, message) {
  const opener = provider ? `edit:${provider.name}` : 'add-provider';
  let form;
  showPanel(provider ? `Edit ${provider.name}` : 'Add provider', opener, (container) => {
    form = renderProviderForm(container, {
      provider,
      plugins: state.plugins,
      providers: state.providers,
      message,
      onCancel: () => showList(opener),
      onSaved: (name) => current(form, changed)(`edit:${name}`),
      onConflict: () => reloadProvider(form, provider.name),
    });
  });
}

/** Reloads after a conflict, and acts only if `form` is still open once the lists are newest. */
async function reloadProvider(form, name) {
  try {
    await refresh();
  } catch (error) {
    if (!form.isConnected) return;
    showList(`edit:${name}`);
    showError(error);
    return;
  }
  if (!form.isConnected) return;
  const provider = state.providers.find((entry) => entry.name === name);
  if (!state.plugins) showList(`edit:${name}`);
  else if (provider && readable(provider))
    openProvider(
      provider,
      'This provider changed elsewhere and was reloaded. Review it and save again.',
    );
  else if (provider) {
    showList(`delete:${name}`);
    showError(new Error(`${name} changed elsewhere and can’t be read.`));
  } else {
    showList('add-provider');
    showError(new Error(`${name} was deleted elsewhere.`));
  }
}

function openPlugin(plugin, message) {
  const opener = plugin ? `upgrade:${plugin.name}` : 'add-plugin';
  let form;
  showPanel(plugin ? `Upgrade ${plugin.name}` : 'Add plugin', opener, (container) => {
    form = renderPluginForm(container, {
      plugin,
      message,
      onCancel: () => showList(opener),
      onSaved: (name) => current(form, changed)(`upgrade:${name}`),
      onConflict: (conflict) => reloadPlugin(form, plugin.name, conflict),
    });
  });
}

async function reloadPlugin(form, name, message) {
  try {
    await refresh();
  } catch (error) {
    if (!form.isConnected) return;
    showList(`upgrade:${name}`);
    showError(error);
    return;
  }
  if (!form.isConnected) return;
  const plugin = state.plugins?.find((entry) => entry.name === name);
  if (plugin?.source === 'installed') openPlugin(plugin, message);
  else if (state.plugins) {
    showList('add-plugin');
    showError(new Error(`${name} was removed elsewhere.`));
  } else {
    showList(`upgrade:${name}`);
    showError(new Error(message));
  }
}

function confirm(key, { title, description, label, busyLabel, action, after, conflict }) {
  let next = key;
  const confirmation = renderConfirmation(dialog, {
    title,
    description,
    label,
    onConfirm: async () => {
      confirmation.update({ label: busyLabel, busy: true });
      try {
        await action();
        next = after;
        confirmation.dialog.close();
        await changed(next);
      } catch (error) {
        if (error.status !== 412) {
          confirmation.update({ label, message: error.message });
          return;
        }
        confirmation.dialog.close();
        await changed(key, conflict);
      }
    },
  });
  confirmation.dialog.onclose = () => {
    confirmation.dialog.remove();
    focusKey(next);
  };
}

function confirmDelete(provider) {
  confirm(`delete:${provider.name}`, {
    title: `Delete ${provider.name}?`,
    description:
      'Its saved sign-ins are deleted too. Roles that use it stop working until it is recreated.',
    label: 'Delete provider',
    busyLabel: 'Deleting…',
    action: () => deleteProvider(provider.name, provider.version),
    after: 'add-provider',
    conflict: `${provider.name} changed elsewhere. Check it before deleting it.`,
  });
}

function confirmRemove(plugin) {
  confirm(`remove:${plugin.name}`, {
    title: `Remove ${plugin.name}?`,
    description: 'Providers can no longer be created from it.',
    label: 'Remove plugin',
    busyLabel: 'Removing…',
    action: () => removePlugin(plugin.name, plugin.version),
    after: 'add-plugin',
    conflict: `${plugin.name} changed elsewhere. Check it before removing it.`,
  });
}

function render(connection) {
  const card = element('section', 'connection-card');
  const heading = element('div', 'connection-heading');
  heading.append(
    element('h4', '', connection.title),
    element(
      'p',
      'connection-account',
      connection.connected ? connection.email || 'Connected' : 'Not connected',
    ),
  );
  card.append(heading);
  if (connection.description) card.append(element('p', '', connection.description));

  if (connection.connected) {
    const actions = element('div', 'connection-actions');
    if (connection.manage_url?.startsWith('https://')) {
      const manage = element('a', 'text-button', 'Manage connection');
      manage.href = connection.manage_url;
      manage.target = '_blank';
      manage.rel = 'noopener noreferrer';
      manage.dataset.key = controlKey('manage', connection.id);
      actions.append(manage);
    }
    const signOut = element('button', 'text-button', 'Sign out');
    signOut.type = 'button';
    signOut.dataset.key = controlKey('sign-out', connection.id);
    signOut.onclick = async () => {
      signOut.disabled = true;
      showError(null);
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
          );
      } catch (error) {
        signOut.disabled = false;
        showError(error);
      }
    };
    actions.append(signOut);
    card.append(actions);
  }
  const attempt = attempts.get(connection.id);
  const { note, methods } = signInChoices(connection);
  if (note) card.append(element('p', '', note));
  for (const method of methods) {
    if (method.kind === 'oauth') {
      const starting = attempt?.method === method.name && !attempt.url;
      const signIn = element('button', 'primary-button', starting ? 'Connecting…' : method.title);
      signIn.disabled = Boolean(attempt);
      signIn.dataset.key = controlKey('sign-in', connection.id, method.name);
      signIn.onclick = () => authorize(connection, method, signIn);
      card.append(signIn);
    } else if (method.kind === 'api_key') {
      const form = element('form', 'connection-key');
      const key = element('input', '');
      key.type = 'password';
      key.placeholder = 'API key';
      key.autocomplete = 'off';
      key.required = true;
      key.setAttribute('aria-label', `${connection.title} API key`);
      key.dataset.key = controlKey('api-key', connection.id, method.name);
      const save = element('button', 'primary-button', method.title);
      save.type = 'submit';
      save.dataset.key = controlKey('save-key', connection.id, method.name);
      save.disabled = submitting.has(save.dataset.key);
      form.append(key, save);
      form.onsubmit = async (event) => {
        event.preventDefault();
        const value = key.value;
        submitting.add(save.dataset.key);
        save.disabled = true;
        showError(null);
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
          showError(error);
        }
      };
      card.append(form);
    }
  }
  if (attempt?.url && connection.methods.some((entry) => entry.name === attempt.method)) {
    card.append(element('p', '', attemptText(attempt)));
    const link = element('a', 'text-button', 'Open sign-in page');
    link.id = `sign-in-${attempt.id}`;
    link.dataset.key = controlKey('sign-in-page', connection.id, attempt.id);
    link.href = attempt.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    card.append(link);
    if (offersPaste(attempt)) {
      card.append(
        element(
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
  const form = element('form', 'connection-key');
  const address = element('input', '');
  address.type = 'url';
  address.placeholder = 'Sign-in page address';
  address.autocomplete = 'off';
  address.required = true;
  address.setAttribute('aria-label', `${connection.title} sign-in address`);
  address.dataset.key = controlKey('sign-in-address', connection.id, attempt.id);
  const finish = element('button', 'primary-button', 'Finish sign-in');
  finish.type = 'submit';
  finish.dataset.key = controlKey('finish-sign-in', connection.id, attempt.id);
  finish.disabled = submitting.has(finish.dataset.key);
  form.append(address, finish);
  form.onsubmit = async (event) => {
    event.preventDefault();
    const value = address.value;
    submitting.add(finish.dataset.key);
    finish.disabled = true;
    showError(null);
    try {
      await request(
        `/connections/${encodeURIComponent(connection.id)}/authorizations/${encodeURIComponent(attempt.id)}/callback`,
        { method: 'POST', body: { url: value } },
      );
      clearSent(address, value);
    } catch (error) {
      showError(error);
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
  showError(null);
  try {
    if (method.resource) await refresh();
    Object.assign(attempt, await startAuthorization(connection, method));
    await refresh();
    if (method.resource && !dialog.contains(document.activeElement))
      document.getElementById(`sign-in-${attempt.id}`)?.focus();
    await poll(connection, attempt);
  } catch (error) {
    if (attempts.get(connection.id) === attempt) showError(error);
  } finally {
    if (attempt.id) localStorage.removeItem(`fleet-oauth:${attempt.id}`);
    if (attempts.get(connection.id) === attempt) attempts.delete(connection.id);
    signIn.disabled = false;
    signIn.textContent = method.title;
    await refresh().catch(showError);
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
    if (data.status === 'complete') {
      if (!dialog.open) showDialog();
      return;
    }
  }
  throw new Error('Sign-in expired. Please try again.');
}
