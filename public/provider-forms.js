import { node, icon } from './render.js';
import { parameterField } from './roles.js';
import {
  accessChanges,
  accessLines,
  applyChoices,
  bindings,
  changesGrant,
  compactGrant,
  configBody,
  grant,
  installPlugin,
  listChanges,
  listProviders,
  missingMounts,
  parseCapabilities,
  previewPlugin,
  previewProvider,
  replacements,
  saveProvider,
  upgradePlugin,
  validName,
  workspaceChoice,
} from './providers.js';

let forms = 0;

// A review moves the submit button to a write, so a second tap meant for the first step must not
// reach it.
const armDelay = 600;

export function renderProviderForm(container, options) {
  const { provider, plugins, providers, selected, message, onSaved, onCancel, onConflict } =
    options;
  const id = `provider-form-${++forms}`;
  const editing = !!provider;
  const form = node('form', 'provider-form');
  form.noValidate = true;
  const fields = node('div', 'provider-fields field-list');
  let name;
  if (!editing) {
    name = textInput(`${id}-name`);
    name.required = true;
    fields.append(field('Name', name, 'Letters, digits, - and _. It cannot be changed later.'));
  }
  let plugin;
  let available = [];
  if (editing) {
    const fixed = node('div', 'parameter-field');
    fixed.append(
      node('div', 'parameter-heading', 'Plugin'),
      node('p', 'parameter-value', provider.plugin),
    );
    fields.append(fixed);
  } else {
    available = plugins.filter((entry) => entry.status === 'loaded');
    plugin = node('select');
    plugin.id = `${id}-plugin`;
    for (const entry of available) {
      const option = node('option', '', entry.name);
      option.value = entry.name;
      plugin.append(option);
    }
    plugin.value = (available.find((entry) => entry.name === selected) ?? available[0])?.name ?? '';
    fields.append(
      available.length
        ? field('Plugin', plugin)
        : node('p', 'connection-empty', 'No plugins are loaded.'),
    );
  }
  const pluginName = () => (editing ? provider.plugin : plugin.value);
  const config = node('div', 'provider-config');
  fields.append(config);
  const review = node('div', 'provider-review');
  review.hidden = true;
  const error = errorLine(message);
  const submit = node('button', 'primary-button');
  submit.type = 'submit';
  form.append(fields, review, footer(error, submit, onCancel));
  container.replaceChildren(form);

  let schema;
  let configFields = [];
  let whole = false;
  let unreadable = false;
  const renderConfig = () => {
    schema = plugins.find((entry) => entry.name === pluginName())?.schema;
    const saved = editing ? provider.config : {};
    const properties = isObject(schema?.properties) ? schema.properties : {};
    const json = (initial) =>
      parameterField(
        'config',
        { title: 'Configuration', description: schema?.description, schema: { type: 'object' } },
        initial,
        `${id}-config`,
      );
    config.replaceChildren();
    unreadable = saved === undefined;
    whole = unreadable || !Object.keys(properties).length;
    if (unreadable) {
      config.append(
        node(
          'p',
          'parameter-description',
          'The saved configuration can’t be shown. Enter it again.',
        ),
      );
      configFields = [json({})];
    } else if (whole) {
      configFields = [json(Object.keys(saved).length ? { config: saved } : {})];
    } else {
      const definitions = Object.entries(properties).map(([key, value]) => {
        const property = isObject(value) ? value : {};
        const hint = editing && property.writeOnly && 'Leave empty to keep the saved value.';
        const description = [property.description, hint].filter(Boolean).join(' ');
        const required = Array.isArray(schema.required) && schema.required.includes(key);
        return [key, { schema: property, required, ...(description && { description }) }];
      });
      for (const key of Object.keys(saved))
        if (!Object.hasOwn(properties, key)) definitions.push([key, {}]);
      configFields = definitions.map(([key, definition]) => {
        const entry = parameterField(key, definition, saved, `${id}-config`);
        const remove = editing && definition.schema?.writeOnly === true && removeOption(entry);
        return {
          ...entry,
          // A new provider has no saved secret to keep, so its secrets are read like the rest.
          get empty() {
            return editing && entry.empty;
          },
          get removed() {
            return !!remove?.checked;
          },
        };
      });
    }
    config.append(...configFields.map((entry) => entry.element));
  };
  const readConfig = () => {
    if (!whole) return configBody(schema, configFields);
    const value = configFields[0].read();
    if (value === undefined && unreadable) {
      configFields[0].element.querySelector('textarea').focus();
      throw new Error('Enter the configuration as JSON, or {} for none.');
    }
    return value ?? {};
  };

  let reviewed = null;
  let busy = false;
  let armed = true;
  let generation = 0;
  const update = () => {
    submit.textContent = busy
      ? reviewed
        ? 'Saving…'
        : 'Checking…'
      : reviewed
        ? editing
          ? 'Save'
          : 'Create'
        : 'Review access';
    submit.disabled = busy || !armed || (!editing && !available.length);
    form.setAttribute('aria-busy', String(busy));
  };
  const invalidate = () => {
    generation++;
    reviewed = null;
    review.hidden = true;
    review.replaceChildren();
    update();
  };
  const onEdit = (event) => {
    if (event.target !== name || reviewed?.own) invalidate();
  };
  fields.addEventListener('input', onEdit);
  fields.addEventListener('change', onEdit);
  plugin?.addEventListener('change', renderConfig);
  if (editing || available.length) renderConfig();
  update();

  const showReview = (preview) => {
    const { requirements } = preview;
    const initial = requirements
      ? grant(requirements, editing ? bindings(provider.capabilities) : {})
      : editing
        ? compactGrant(provider.capabilities)
        : {};
    if (!requirements && initial.workspaces?.own) delete initial.workspaces;
    const json = node('textarea', 'parameter-json');
    json.id = `${id}-capabilities`;
    json.rows = 8;
    json.spellcheck = false;
    json.value = JSON.stringify(initial, null, 2);
    json.setAttribute('aria-label', 'Access as JSON');
    const jsonError = errorLine();
    const access = node('div', 'provider-access');
    const read = () => {
      try {
        const capabilities = parseCapabilities(json.value);
        showLine(jsonError, '');
        return capabilities;
      } catch (error) {
        showLine(jsonError, error.message);
        return null;
      }
    };
    const render = (capabilities) => {
      access.replaceChildren();
      if (!capabilities) return;
      access.append(lineList(accessLines(capabilities), choices.pending ? 'Choose workspace access below.' : 'No access.'));
      if (editing && !choices.pending)
        access.append(
          changeList(
            accessChanges(provider.capabilities, capabilities),
            choices.unchanged,
            granted,
          ),
        );
    };
    const choices = choiceFields(
      preview,
      provider,
      initial,
      providers.map((entry) => entry.name),
      `${id}-choice`,
      (patch) => {
        const capabilities = read();
        if (!capabilities) {
          if ('own' in patch) {
            raw.open = true;
            json.focus();
          }
          return;
        }
        const next = applyChoices(capabilities, patch);
        json.value = JSON.stringify(next, null, 2);
        if ('own' in patch) choices.sync(next);
        render(next);
      },
    );
    json.addEventListener('input', () => {
      const capabilities = read();
      if (capabilities) choices.sync(capabilities);
      render(capabilities);
    });
    const raw = disclosure('Edit as JSON', [json, jsonError]);
    const heading = label('Access');
    heading.tabIndex = -1;
    review.replaceChildren(
      heading,
      ...(requirements ? [] : [node('p', '', 'The plugin does not describe what it needs.')]),
      access,
      ...choices.elements,
      raw,
    );
    review.hidden = false;
    render(read());
    return {
      heading,
      own: requirements?.workspaces === 'own',
      capabilities() {
        const capabilities = parseCapabilities(json.value);
        choices.validate(capabilities, () => {
          raw.open = true;
          json.focus();
        });
        const [missing] = missingMounts(capabilities);
        if (missing !== undefined) {
          if (!choices.focus(missing)) {
            raw.open = true;
            json.focus();
          }
          throw new Error(`Choose a server directory for ${missing}.`);
        }
        return capabilities;
      },
    };
  };

  const check = async () => {
    const body = {
      plugin: pluginName(),
      config: readConfig(),
      ...(editing && { name: provider.name }),
    };
    const current = generation;
    const preview = await previewProvider(body);
    if (current !== generation || !form.isConnected) return;
    reviewed = { ...body, ...showReview(preview) };
    arm();
    reviewed.heading.focus();
  };

  const arm = () => {
    armed = false;
    setTimeout(() => {
      armed = true;
      update();
    }, armDelay);
  };

  const save = async () => {
    const capabilities = reviewed.capabilities();
    const target = editing ? provider.name : name.value.trim();
    if (capabilities.workspaces?.own?.startsWith(`${target}:`))
      throw new Error('Choose a workspace from another provider.');
    try {
      await saveProvider(
        target,
        { plugin: reviewed.plugin, config: reviewed.config, capabilities },
        provider?.version,
      );
    } catch (error) {
      if (error.status === 412 && editing) return onConflict();
      if (error.status === 412) throw new Error(`A provider named ${target} already exists.`);
      throw writeError(error);
    }
    onSaved(target);
  };

  form.onsubmit = async (event) => {
    event.preventDefault();
    if (busy || !armed) return;
    showLine(error, '');
    try {
      if (!editing) checkName(name, 'provider');
      busy = true;
      update();
      await (reviewed ? save() : check());
    } catch (failure) {
      showLine(error, failure.message);
    } finally {
      busy = false;
      if (form.isConnected) {
        update();
        if (!form.contains(document.activeElement)) submit.focus({ preventScroll: true });
      }
    }
  };
  return form;
}

export function renderPluginForm(container, options) {
  const { plugin, message, onSaved, onCancel, onConflict } = options;
  const id = `plugin-form-${++forms}`;
  const upgrading = !!plugin;
  const form = node('form', 'provider-form');
  form.noValidate = true;
  const fields = node('div', 'provider-fields field-list');
  let name;
  if (!upgrading) {
    name = textInput(`${id}-name`);
    name.required = true;
    fields.append(field('Name', name, 'Letters, digits, - and _. It cannot be changed later.'));
  }
  const url = textInput(`${id}-url`, 'url');
  url.required = true;
  url.value = plugin?.url || '';
  url.placeholder = 'https://… or oci://…';
  fields.append(field('Address', url, 'An HTTP or HTTPS URL, or an oci:// reference.'));
  const result = node('div', 'provider-review');
  result.hidden = true;
  const error = errorLine(message);
  const submit = node('button', 'primary-button');
  submit.type = 'submit';
  form.append(fields, result, footer(error, submit, onCancel));
  container.replaceChildren(form);

  let checked = null;
  let busy = false;
  let armed = true;
  let generation = 0;
  const update = () => {
    submit.textContent = busy
      ? checked
        ? upgrading
          ? 'Upgrading…'
          : 'Installing…'
        : 'Checking…'
      : checked
        ? upgrading
          ? 'Upgrade'
          : 'Install'
        : 'Check';
    submit.disabled = busy || !armed;
    form.setAttribute('aria-busy', String(busy));
  };
  const invalidate = () => {
    generation++;
    checked = null;
    result.hidden = true;
    result.replaceChildren();
    update();
  };
  fields.addEventListener('input', invalidate);
  update();

  const showResult = (preview, providers) => {
    const heading = label('SHA-256');
    heading.tabIndex = -1;
    const hash = node('p');
    hash.append(node('code', '', preview.sha256));
    const parts = [heading, hash];
    if (upgrading && preview.sha256 === plugin.sha256)
      parts.push(node('p', '', 'This is the installed component.'));
    if (upgrading && plugin.imports) {
      const { added, removed } = listChanges(plugin.imports, preview.imports);
      parts.push(
        changeList({ added, removed }, 'No change in what the code can use.', imports, codeList),
      );
    } else {
      parts.push(label('Can use'), codeList(preview.imports, 'Nothing.'));
    }
    const updates = new Map();
    (preview.providers ?? []).forEach((entry, index) => {
      const stored = providers.find((provider) => provider.name === entry.name);
      parts.push(providerChange(entry, stored, providers, updates, `${id}-provider-${index}`));
    });
    result.replaceChildren(...parts);
    result.hidden = false;
    return { heading, providers, updates };
  };

  const check = async () => {
    const address = url.value.trim();
    if (!/^(https?|oci):\/\/\S+$/i.test(address)) {
      url.focus();
      throw new Error('Enter an HTTP or HTTPS URL, or an oci:// reference.');
    }
    const current = generation;
    // Listed first, so a provider changed after its listed version fails the upgrade.
    const providers = upgrading ? await listProviders() : [];
    const preview = await previewPlugin({ url: address, ...(upgrading && { name: plugin.name }) });
    if (current !== generation || !form.isConnected) return;
    checked = { url: address, sha256: preview.sha256, ...showResult(preview, providers) };
    arm();
    checked.heading.focus();
  };

  const arm = () => {
    armed = false;
    setTimeout(() => {
      armed = true;
      update();
    }, armDelay);
  };

  const save = async () => {
    const target = upgrading ? plugin.name : name.value.trim();
    const chosen = new Map([...checked.updates].map(([provider, read]) => [provider, read()]));
    try {
      if (upgrading)
        await upgradePlugin(
          target,
          {
            url: checked.url,
            sha256: checked.sha256,
            providers: replacements(checked.providers, chosen),
          },
          plugin.version,
        );
      else await installPlugin(target, checked);
    } catch (error) {
      if (error.status === 412 && upgrading)
        return onConflict(`${error.message}\nNothing was changed.`);
      if (error.status === 412)
        throw new Error(`A plugin named ${target} already exists. Nothing was changed.`);
      if (error.status && error.status < 500)
        throw new Error(`${error.message}\nNothing was changed.`);
      throw writeError(error);
    }
    onSaved(target);
  };

  form.onsubmit = async (event) => {
    event.preventDefault();
    if (busy || !armed) return;
    showLine(error, '');
    try {
      if (!upgrading) checkName(name, 'plugin');
      busy = true;
      update();
      await (checked ? save() : check());
    } catch (failure) {
      showLine(error, failure.message);
    } finally {
      busy = false;
      if (form.isConnected) {
        update();
        if (!form.contains(document.activeElement)) submit.focus({ preventScroll: true });
      }
    }
  };
  return form;
}

function providerChange(entry, stored, providers, updates, id) {
  const section = node('section', 'provider-review');
  section.append(node('h3', 'provider-heading', entry.name));
  if (entry.error) {
    section.append(errorLine(`Fails with this version: ${entry.error}`));
    return section;
  }
  if (!entry.proposed) {
    section.append(node('p', '', 'The new version does not describe what it needs.'));
    if (stored?.capabilities?.workspaces?.own) {
      const message = `Remove ${entry.name}’s own workspace access before upgrading.`;
      section.append(errorLine(message));
      updates.set(entry.name, () => {
        throw new Error(message);
      });
    }
    return section;
  }
  section.append(
    entry.current
      ? changeList(
          accessChanges(entry.current, entry.proposed),
          'No change in what it needs.',
          needs,
        )
      : lineList(accessLines(entry.proposed), 'It needs no access.'),
  );
  if (!changesGrant(entry, stored)) return section;
  const choices = structuredClone(bindings(stored.capabilities));
  const next = () => grant(entry.proposed, choices);
  const toggle = node('label', 'parameter-option');
  const input = node('input');
  input.type = 'checkbox';
  toggle.append(input, node('span', '', 'Update this provider’s access'));
  const details = node('div', 'provider-review');
  details.hidden = true;
  const changes = node('div');
  const render = () => {
    changes.replaceChildren();
    if (!fields.pending)
      changes.append(changeList(accessChanges(stored.capabilities, next()), fields.unchanged, granted));
  };
  const fields = choiceFields(
    { requirements: entry.proposed, workspace_choices: entry.workspace_choices },
    stored,
    next(),
    providers.map((provider) => provider.name),
    id,
    (patch) => {
      Object.assign(choices.mounts, patch.mounts);
      if (patch.workspaces) choices.workspaces = patch.workspaces;
      if ('own' in patch) {
        choices.own = patch.own;
        fields.sync(next());
      }
      render();
    },
  );
  details.append(changes, ...fields.elements);
  const previous = stored.capabilities?.workspaces;
  const needsReview = previous?.own || (entry.proposed.workspaces === 'own' && choices.workspaces.length);
  input.onchange = () => {
    details.hidden = !input.checked;
    if (input.checked)
      updates.set(entry.name, () => {
        const capabilities = next();
        fields.validate(capabilities);
        const [missing] = missingMounts(capabilities);
        if (missing !== undefined) {
          fields.focus(missing);
          throw new Error(`Choose a server directory for ${missing} in ${entry.name}.`);
        }
        return capabilities;
      });
    else if (needsReview)
      updates.set(entry.name, () => {
        input.focus();
        throw new Error(`Review ${entry.name}’s own workspace before upgrading.`);
      });
    else updates.delete(entry.name);
  };
  if (needsReview) {
    section.append(node('p', '', previous?.own
      ? 'New code needs approval to use the existing workspace and its saved logins.'
      : 'This version needs its own workspace instead of the role’s. Review the change first.'));
    input.onchange();
  }
  render();
  section.append(toggle, details);
  return section;
}

/** Fields for the parts of a grant only the user chooses, kept in step with `capabilities`. */
function choiceFields(preview, stored, capabilities, names, id, onChange) {
  const { requirements = {} } = preview;
  const elements = [];
  const mounts = new Map();
  const required = Array.isArray(requirements.filesystem)
    ? requirements.filesystem.filter(isObject)
    : [];
  required.forEach((mount, index) => {
    const input = textInput(`${id}-mount-${index}`);
    input.placeholder = 'Server directory';
    input.addEventListener('input', () =>
      onChange({ mounts: { [mount.guest_path]: input.value.trim() } }),
    );
    mounts.set(mount.guest_path, input);
    elements.push(
      field(
        `Directory for ${mount.guest_path}`,
        input,
        `${mount.read_only ? 'Read-only. ' : ''}A path on the server, relative to Fleet’s config directory.`,
      ),
    );
  });
  const workspaces = [];
  if (requirements.workspaces === true) {
    const element = node('div', 'parameter-field');
    const heading = node('div', 'parameter-heading', 'Role workspace via');
    heading.id = `${id}-workspaces`;
    const options = node('fieldset', 'parameter-options');
    options.setAttribute('aria-labelledby', heading.id);
    const chosen = Array.isArray(capabilities.workspaces) ? capabilities.workspaces : [];
    for (const provider of new Set([...names, ...chosen])) {
      const option = node('label', 'parameter-option');
      const input = node('input');
      input.type = 'checkbox';
      input.value = provider;
      input.addEventListener('change', () =>
        onChange({
          workspaces: workspaces.filter((entry) => entry.checked).map((entry) => entry.value),
        }),
      );
      workspaces.push(input);
      option.append(input, node('span', '', provider));
      options.append(option);
    }
    element.append(
      heading,
      workspaces.length ? options : node('p', '', 'No providers to choose from.'),
    );
    elements.push(element);
  }
  const previous = stored?.capabilities?.workspaces?.own;
  const own = requirements.workspaces === 'own' || previous
    ? ownWorkspace(preview, previous, id, onChange)
    : null;
  if (own) elements.push(...own.elements);
  const sync = (capabilities) => {
    own?.sync(capabilities);
    const chosen = bindings(capabilities);
    for (const [guest, input] of mounts)
      input.value = Object.hasOwn(chosen.mounts, guest) ? chosen.mounts[guest] : '';
    for (const input of workspaces) input.checked = chosen.workspaces.includes(input.value);
  };
  sync(capabilities);
  return {
    elements,
    sync,
    get pending() {
      return own?.pending;
    },
    unchanged: previous ? 'Confirm workspace access again.' : 'No change to access.',
    validate(current, focusJson) {
      try {
        workspaceChoice(preview, current);
      } catch (error) {
        focusJson?.();
        throw error;
      }
      own?.validate();
    },
    focus(guest) {
      mounts.get(guest)?.focus();
      return mounts.has(guest);
    },
  };
}

function ownWorkspace(preview, previous, id, onChange) {
  const elements = [];
  const select = node('select');
  const choices = preview.workspace_choices ?? [];
  const requested = preview.requirements?.workspaces === 'own';
  if (requested) {
    select.id = `${id}-own`;
    select.append(new Option('Choose…', ''), new Option('No access', 'none'));
    for (const { own, account } of choices) select.append(new Option(`${own} · ${account}`, own));
    select.onchange = () => {
      const target = choices.find((entry) => entry.own === select.value);
      onChange({ own: target ? { own: target.own, review: target.review } : null });
    };
    elements.push(
      field(
        'This provider’s own workspace',
        select,
        'One persistent workspace across calls. Roles can’t open it. Without access, calls that need it won’t work.',
      ),
    );
    if (!choices.length)
      elements.push(node('p', '', 'No trusted workspace available. Configure and sign in to an eligible provider first.'));
  }
  if (previous)
    elements.push(node('p', '', `Current: ${previous}. Detached workspaces need separate cleanup. Charges may continue.`));
  const consent = node('label', 'parameter-option');
  const check = node('input');
  check.type = 'checkbox';
  const text = node('span');
  consent.append(check, text);
  elements.push(consent);
  return {
    elements,
    get pending() {
      return requested && !select.value;
    },
    sync(current) {
      check.checked = false;
      let target;
      try {
        target = workspaceChoice(preview, current);
      } catch {
        select.value = '';
        consent.hidden = true;
        return;
      }
      if (target) select.value = target.own;
      else if (select.value !== 'none') select.value = '';
      consent.hidden = !target && (!previous || (requested && !select.value));
      if (!target) {
        text.textContent = `Detach the workspace on ${previous} without erasing it.`;
        return;
      }
      const action = target.reuse
        ? 'Keep the existing workspace.'
        : previous ? 'Detach the old workspace and start fresh.' : 'Start a new workspace.';
      text.textContent = `${action} Trust this plugin and ${target.plugin} (${target.own}, ${target.account}) with files and saved logins. Commands can use the network and incur charges.`;
    },
    validate() {
      if (this.pending) {
        select.focus();
        throw new Error('Choose a workspace or select No access.');
      }
      if (!consent.hidden && !check.checked) {
        check.focus();
        throw new Error('Confirm the workspace change first.');
      }
    },
  };
}

/** A checkbox that disables a secret's field so saving removes the saved value. */
function removeOption({ element }) {
  const option = node('label', 'parameter-option');
  const input = node('input');
  input.type = 'checkbox';
  input.setAttribute(
    'aria-label',
    `Remove saved value of ${element.querySelector('label').textContent}`,
  );
  input.onchange = () => {
    // The field may have gained controls since it was drawn, so they are found when asked.
    for (const control of element.querySelectorAll('input, select, textarea, button'))
      if (control !== input) control.disabled = input.checked;
  };
  option.append(input, node('span', '', 'Remove saved value'));
  element.append(option);
  return input;
}

function lineList(lines, empty) {
  if (!lines.length) return node('p', '', empty);
  const list = node('ul', 'access-list');
  for (const line of lines) {
    const item = node('li', line.risk ? 'caution' : '', line.text);
    if (line.risk) item.append(' (high risk)');
    list.append(item);
  }
  return list;
}

function codeList(names, empty) {
  if (!names.length) return node('p', '', empty);
  const list = node('ul', 'access-list');
  for (const name of names) {
    const item = node('li');
    item.append(node('code', '', typeof name === 'string' ? name : name.text));
    list.append(item);
  }
  return list;
}

const granted = ['Added access', 'Removed access'];
const needs = ['Now needs', 'No longer needs'];
const imports = ['Can now use', 'Can no longer use'];

function changeList({ added, removed }, empty, [addedLabel, removedLabel], list = lineList) {
  if (!added.length && !removed.length) return node('p', '', empty);
  const element = node('div', 'provider-review');
  if (added.length) element.append(label(addedLabel), list(added));
  if (removed.length) element.append(label(removedLabel), list(removed));
  return element;
}

function label(text) {
  return node('p', 'field-label', text);
}

function disclosure(summary, children) {
  const details = node('details', 'role-row');
  const line = node('summary', 'role-line');
  const chevron = node('span', 'role-chevron');
  chevron.append(icon('chevron'));
  line.append(chevron, summary);
  const body = node('div', 'role-details');
  body.append(...children);
  details.append(line, body);
  return details;
}

/** The form's error and actions, kept in view at the end of a long form. */
function footer(error, submit, onCancel) {
  const element = node('div', 'form-footer');
  const buttons = node('div', 'form-actions');
  const cancel = node('button', 'text-button', 'Cancel');
  cancel.type = 'button';
  cancel.onclick = onCancel;
  buttons.append(submit, cancel);
  element.append(error, buttons);
  return element;
}

function errorLine(message = '') {
  const element = node('p', 'error-text');
  element.setAttribute('role', 'alert');
  showLine(element, message);
  return element;
}

function showLine(element, message) {
  element.textContent = message;
  element.hidden = !message;
}

function checkName(input, kind) {
  if (validName(input.value.trim())) return;
  input.focus();
  throw new Error(`Enter a ${kind} name of letters, digits, - and _.`);
}

function writeError(error) {
  if (error.status && error.status < 500) return error;
  return new Error(
    `${error.message} The change may still have been made. Check before trying again.`,
  );
}

function field(text, control, description) {
  const element = node('div', 'parameter-field');
  const heading = node('div', 'parameter-heading');
  const label = node('label', '', text);
  label.htmlFor = control.id;
  heading.append(label);
  element.append(heading, control);
  if (description) {
    const help = node('p', 'parameter-description', description);
    help.id = `${control.id}-description`;
    control.setAttribute('aria-describedby', help.id);
    element.append(help);
  }
  return element;
}

function textInput(id, type = 'text') {
  const control = node('input');
  control.id = id;
  control.type = type;
  control.autocomplete = 'off';
  control.autocapitalize = 'none';
  control.spellcheck = false;
  return control;
}

function isObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
