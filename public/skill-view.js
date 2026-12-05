import { prepareWrite, write } from './api.js';
import { enter, removeClosed } from './motion.js';
import { pageHeader } from './provider-view.js';
import { icon, markdown, node, renderConfirmation } from './render.js';
import { editorField, renderRoleError, textButton } from './role-view.js';
import {
  FileEdit,
  archiveSkill,
  createFile,
  fileContent,
  fileHref,
  filePath,
  fileSize,
  instructions,
  listSkills,
  readFile,
  readSkill,
  skillHref,
  skillNamed,
  skillPath,
  skillTemplate,
  writeFiles,
} from './skills.js';
import { readZip } from './zip.js';

let page = null;
let previous = null;

const titles = {
  list: () => 'Skills',
  skill: ({ name }) => name,
  file: ({ path }) => path,
  edit: ({ path, create }) => (create ? 'New skill' : `Edit ${path}`),
  new: () => 'New skill',
};

/**
 * Opens the skills page `route` in `container`. `onChange` is called when the page's title or
 * header links change.
 */
export function openSkills(container, route, onChange) {
  // The page this history entry was opened from, kept for when it is returned to.
  if (history.state?.skillsFrom === undefined)
    history.replaceState({ ...history.state, skillsFrom: previous }, '');
  const inSkill = ['file', 'edit'].includes(route.page) && !route.create;
  const current = {
    route,
    container,
    onChange,
    hash: location.hash,
    from: history.state.skillsFrom,
    previous,
    controller: new AbortController(),
    title: titles[route.page](route),
    back:
      route.page === 'list'
        ? null
        : inSkill
          ? { href: skillHref(route.name), label: route.name }
          : { href: '#skills', label: 'Skills' },
    add: false,
    edit: '',
    urls: [],
    alert: node('p', 'error-text skill-alert'),
  };
  current.alert.setAttribute('role', 'alert');
  showLine(current.alert, '');
  page = current;
  container.replaceChildren();
  setTimeout(() => {
    if (page === current && !container.childElementCount)
      container.append(node('p', 'role-notice', 'Loading…'));
  }, 500);
  void show(current);
  return current;
}

/** Leaves the open page, discarding its form and cancelling its confirmation. */
export function closeSkills() {
  previous = page?.hash ?? null;
  page?.controller.abort();
  page?.confirmation?.dialog.close();
  page?.container.replaceChildren();
  for (const url of page?.urls ?? []) URL.revokeObjectURL(url);
  page = null;
}

/** Loads what the page shows and draws it, with `message` in its alert. */
async function show(current, message = '') {
  const { route, container } = current;
  const { signal } = current.controller;
  const loadError = {
    list: 'Could not load skills.',
    skill: 'Could not load this skill.',
  }[route.page];
  let parts;
  current.add = false;
  current.edit = '';
  try {
    if (route.page === 'list') parts = listPage(current, await listSkills(signal));
    else if (route.page === 'skill') {
      const [skill, file] = await Promise.all([
        readSkill(route.name, signal),
        readFile(route.name, 'SKILL.md', signal),
      ]);
      parts = skillPage(current, skill, fileContent(file.bytes).text ?? '');
    } else if (route.page === 'file')
      parts = filePage(current, await readFile(route.name, route.path, signal));
    else if (route.create) parts = editPage(current, skillTemplate(route.name), { create: true });
    else if (route.page === 'edit') {
      const { bytes, version } = await readFile(route.name, route.path, signal);
      const { text } = fileContent(bytes);
      parts =
        text === undefined
          ? [node('p', 'role-notice', 'This file isn’t text, so it can’t be edited here.')]
          : editPage(current, text, { version });
    } else parts = namePage(current);
  } catch (error) {
    if (page !== current) return;
    current.add = false;
    current.edit = '';
    if (error.status === 404)
      parts = [
        node(
          'p',
          'role-notice',
          route.page === 'skill'
            ? 'This skill could not be found.'
            : 'This file could not be found.',
        ),
      ];
    else {
      const retry = () => {
        container.replaceChildren(node('p', 'role-notice', 'Loading…'));
        void show(current, message);
      };
      renderRoleError(container, loadError || 'Could not load this file.', error.message, retry);
      // What was done before the page failed to load still needs saying.
      showLine(current.alert, message);
      container.prepend(current.alert);
      current.onChange();
      return;
    }
  }
  if (page !== current) return;
  showLine(current.alert, message);
  // A redrawn page keeps focus on the control with the same key, or the form it opened.
  const active = document.activeElement;
  const key = container.contains(active) && active.closest('[data-key]')?.dataset.key;
  container.replaceChildren(...parts);
  if (key) container.querySelector(`[data-key="${key}"]`)?.focus({ preventScroll: true });
  current.onChange();
  if (current.drawn) return;
  current.drawn = true;
  enter(container);
  focusPage(current);
}

/** Puts focus on the page unless the user has moved it, as Roles does. */
function focusPage({ container, previous }) {
  const active = document.activeElement;
  if (active && active !== document.body && active.getClientRects().length) return;
  const link = [...container.querySelectorAll('a.role-entry')].find(
    (entry) => entry.getAttribute('href') === previous,
  );
  const field = container.querySelector('form :is(input, textarea)');
  const target =
    link ||
    (field && matchMedia('(pointer: fine)').matches ? field : container.querySelector('h1'));
  target?.focus({ preventScroll: true });
  if (link) link.scrollIntoView({ block: 'nearest' });
}

/**
 * Leaves for `hash`. Going back when the page came from there keeps the history as if the page
 * had not been opened.
 */
function leave(hash) {
  if (page?.from === hash) history.back();
  else location.replace(hash);
}

function showLine(line, message) {
  line.textContent = message;
  line.hidden = !message;
}

function listPage(current, skills) {
  if (!skills) return [node('p', 'role-notice', 'This Fleet doesn’t store skills.')];
  current.add = true;
  const list = node('ul', 'role-list');
  list.setAttribute('aria-label', 'Skills');
  for (const skill of skills.toSorted((a, b) => a.name.localeCompare(b.name))) {
    const link = node('a', 'role-entry');
    link.href = skillHref(skill.name);
    link.append(
      node('span', 'role-entry-title', skill.name),
      node('span', 'role-entry-description', skill.description),
    );
    const item = node('li');
    item.append(link);
    list.append(item);
  }
  return [
    skills.length ? list : node('p', 'role-notice', 'No skills yet.'),
    current.alert,
    importControl(current),
  ];
}

function importControl(current) {
  const element = node('div', 'skill-actions');
  const input = fileInput();
  input.accept = '.zip,application/zip';
  const button = textButton('', () => {
    if (button.ariaDisabled !== 'true') input.click();
  });
  button.dataset.key = 'import';
  button.append(icon('plus'), 'Import from zip');
  const status = node('p', 'role-notice');
  status.setAttribute('role', 'status');
  showLine(status, '');
  input.onchange = () => {
    const [file] = input.files;
    input.value = '';
    if (file) void importArchive(current, file, button, status);
  };
  element.append(input, button, status);
  return element;
}

/** Creates a skill from a zip archive, `SKILL.md` first, then its other files in turn. */
async function importArchive(current, file, button, status) {
  // The button stays focusable while busy, so focus is not lost.
  button.ariaDisabled = 'true';
  showLine(current.alert, '');
  let skill;
  try {
    skill = await archiveSkill(readZip(await file.arrayBuffer()));
    await writeFiles(skill.name, skill.files, {
      create: true,
      onProgress: (count) =>
        showLine(status, `Importing ${skill.name}: ${count + 1} of ${skill.files.length} files…`),
    });
  } catch (error) {
    button.ariaDisabled = 'false';
    showLine(status, '');
    if (page !== current) return;
    const written = error.written ?? [];
    const failed = skill?.files[written.length];
    const reason = failed?.operation
      ? `Could not confirm that ${failed.path} was imported.`
      : written.length
        ? `Could not import ${failed.path}. ${error.message}`
        : error.status === 412
          ? `A skill named ${skill.name} already exists.`
          : error.message;
    if (written.length)
      void show(current, `Imported ${written.join(', ')} to ${skill.name}. ${reason}`);
    else showLine(current.alert, reason);
    return;
  }
  if (page === current) location.hash = skillHref(skill.name);
}

function skillPage(current, skill, text) {
  current.version = skill.version;
  current.edit = `${fileHref(skill.name, 'SKILL.md')}/edit`;
  const header = pageHeader(skill.name);
  header.append(node('p', 'role-header-description', skill.description));
  const body = instructions(text);
  // A preview of what an agent reads, with tags shown as written, as in a system prompt.
  const prose = body.trim()
    ? markdown(body, { literal: true })
    : node('p', 'role-empty', 'No instructions');
  prose.classList.add('role-prompt');

  const files = skill.files.filter((file) => file.path !== 'SKILL.md');
  const list = node('ul', 'role-list skill-files');
  list.setAttribute('aria-label', 'Files');
  for (const file of files) {
    const link = node('a', 'role-entry');
    link.href = fileHref(skill.name, file.path);
    const heading = node('span', 'role-entry-heading');
    heading.append(
      node('code', 'role-entry-title', file.path),
      node('span', 'skill-size', fileSize(file.size)),
    );
    link.append(heading);
    const item = node('li');
    item.append(link);
    list.append(item);
  }
  const empty = node('div', 'role-rows');
  empty.append(node('p', 'role-empty', 'No other files'));
  const adding = node('div');
  showAddActions(current, adding);
  return [
    header,
    current.alert,
    section('Instructions', prose),
    section('Files', files.length ? list : empty, adding),
    deleteButton('Delete skill', () => confirmDelete(current)),
  ];
}

function section(label, ...content) {
  const element = node('section', 'role-section');
  element.append(node('h2', 'role-section-heading', label), ...content);
  return element;
}

function showAddActions(current, area) {
  const input = fileInput();
  input.multiple = true;
  input.onchange = () => {
    const files = [...input.files];
    input.value = '';
    if (files.length) showForm(area, uploadForm(current, area, files));
  };
  const upload = textButton('', () => input.click());
  upload.dataset.key = 'upload';
  upload.append(icon('arrow-up'), 'Upload files');
  const create = textButton('', () => showForm(area, newFileForm(current, area)));
  create.dataset.key = 'new-file';
  create.append(icon('plus'), 'New file');
  const actions = node('div', 'skill-actions');
  actions.append(input, upload, create);
  area.replaceChildren(actions);
}

function showForm(area, form) {
  area.replaceChildren(form);
  form.querySelector('input')?.focus();
}

/**
 * Each chosen file with the path it is uploaded to, its name unless changed. Files leave the
 * form as they are uploaded. An upload whose result is uncertain is repeated as it was, unless
 * its path changes.
 */
function uploadForm(current, area, files) {
  const { name } = current.route;
  const rows = files.map((file, index) => {
    const input = pathInput(`skill-upload-${index}`);
    input.value = file.name;
    const field = editorField(file.name, input, fileSize(file.size));
    return { input, field, upload: { path: file.name, content: file, operation: null } };
  });
  const upload = async (report) => {
    const pending = rows.filter((row) => row.field.isConnected);
    const blank = pending.find((row) => !row.input.value.trim());
    if (blank) {
      blank.input.focus();
      throw new Error('Enter a path for each file.');
    }
    for (const { input, upload } of pending)
      if (upload.path !== input.value.trim())
        Object.assign(upload, { path: input.value.trim(), operation: null });
    const uploads = pending.map((row) => row.upload);
    try {
      await writeFiles(name, uploads, {
        onProgress: (count) => report(`Uploading ${count + 1} of ${pending.length}…`),
      });
    } catch (error) {
      const { written } = error;
      for (const row of pending.slice(0, written.length)) row.field.remove();
      if (written.length) form.changed = true;
      const failed = uploads[written.length];
      const reason = failed.operation
        ? `Could not confirm that ${failed.path} was uploaded. Upload again to retry it.`
        : written.length
          ? `Could not upload ${failed.path}. ${error.message}`
          : error.message;
      throw new Error(written.length ? `Uploaded ${written.join(', ')}. ${reason}` : reason);
    }
    if (page === current) await show(current);
  };
  const form = addForm(
    current,
    area,
    'upload',
    rows.map((row) => row.field),
    upload,
  );
  return form;
}

/** A path for an empty file, which then opens in its editor. */
function newFileForm(current, area) {
  const { name } = current.route;
  const input = pathInput('skill-new-file');
  input.placeholder = 'references/notes.md';
  const file = { path: '', operation: null };
  return addForm(current, area, 'new-file', [editorField('Path', input)], async () => {
    const path = input.value.trim();
    if (!path) throw new Error('Enter a path.');
    if (file.path !== path) Object.assign(file, { path, operation: null });
    try {
      await createFile(name, file);
    } catch (error) {
      if (!file.operation) throw error;
      throw new Error(`Could not confirm that ${path} was created. Create it again to retry.`);
    }
    if (page === current) location.hash = `${fileHref(name, path)}/edit`;
  });
}

/**
 * A form of `fields` that runs `action` once at a time, showing its progress and error. It has
 * the key of the button that opened it, which takes focus when the form closes.
 */
function addForm(current, area, key, fields, action) {
  const form = node('form', 'skill-form');
  form.noValidate = true;
  form.dataset.key = key;
  const list = node('fieldset', 'field-list');
  list.append(...fields);
  const error = node('p', 'error-text');
  error.setAttribute('role', 'alert');
  const status = node('p', 'role-notice');
  status.setAttribute('role', 'status');
  const submit = node('button', 'primary-button', key === 'upload' ? 'Upload' : 'Create');
  submit.type = 'submit';
  // Files uploaded before a failure are listed once the form closes.
  const cancel = textButton('Cancel', () => {
    if (busy) return;
    if (form.changed) return void show(current);
    showAddActions(current, area);
    area.querySelector(`[data-key="${key}"]`).focus();
  });
  const buttons = node('div', 'form-actions');
  buttons.append(submit, cancel);
  form.append(list, error, status, buttons);
  showLine(error, '');
  showLine(status, '');
  let busy = false;
  // The buttons stay focusable while busy, so focus is not lost.
  const setBusy = (value) => {
    busy = list.disabled = value;
    submit.ariaDisabled = cancel.ariaDisabled = String(value);
    form.setAttribute('aria-busy', String(value));
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    showLine(error, '');
    try {
      await action((message) => showLine(status, message));
    } catch (failure) {
      showLine(error, failure.message);
    } finally {
      setBusy(false);
      showLine(status, '');
    }
  };
  return form;
}

function fileInput() {
  const input = node('input');
  input.type = 'file';
  input.hidden = true;
  return input;
}

function pathInput(name) {
  const input = node('input');
  input.name = name;
  input.type = 'text';
  input.autocomplete = 'off';
  input.autocapitalize = 'none';
  input.spellcheck = false;
  return input;
}

function filePage(current, { bytes, version }) {
  const { name, path } = current.route;
  current.version = version;
  const { text, image } = fileContent(bytes);
  if (text !== undefined) current.edit = `${fileHref(name, path)}/edit`;
  let content;
  if (text) content = node('pre', 'skill-text', text);
  else if (image) {
    const url = URL.createObjectURL(new Blob([bytes], { type: image }));
    current.urls.push(url);
    content = node('img', 'skill-image');
    content.src = url;
    content.alt = path;
  } else
    content = node(
      'p',
      'role-notice',
      text === '' ? 'This file is empty.' : 'This file isn’t text or an image, so it isn’t shown.',
    );
  const parts = [pageHeader(path, fileSize(bytes.length)), current.alert, content];
  if (path !== 'SKILL.md')
    parts.push(deleteButton('Delete file', () => confirmDelete(current, path)));
  return parts;
}

/** Asks for the new skill's name, then opens its `SKILL.md`. */
function namePage(current) {
  const form = node('form', 'role-editor');
  form.noValidate = true;
  const input = pathInput('skill-name');
  const fields = node('fieldset', 'field-list');
  fields.append(
    editorField('Name', input, 'Up to 64 letters, digits, - and _. It cannot be changed later.'),
  );
  const { footer, error } = editorFooter('Continue', '#skills');
  form.append(pageHeader('New skill'), fields, footer);
  let checking = false;
  form.onsubmit = async (event) => {
    event.preventDefault();
    const name = input.value.trim();
    if (checking) return;
    if (!skillNamed(name))
      return showLine(error, 'Skill names have up to 64 ASCII letters, digits, - and _.');
    checking = true;
    showLine(error, '');
    let message = `A skill named ${name} already exists.`;
    try {
      await readSkill(name);
    } catch (failure) {
      message =
        failure.code === 'skill_not_found'
          ? ''
          : failure.status === 404
            ? 'This Fleet doesn’t store skills.'
            : failure.message;
    } finally {
      checking = false;
    }
    // A name changed while it was checked is checked again when sent.
    if (page !== current || input.value.trim() !== name) return;
    if (message) showLine(error, message);
    else location.hash = `#new-skill/${encodeURIComponent(name)}`;
  };
  return [form];
}

function editorFooter(label, cancelHref) {
  const footer = node('div', 'form-footer');
  const error = node('p', 'error-text');
  error.setAttribute('role', 'alert');
  showLine(error, '');
  const save = node('button', 'primary-button', label);
  save.type = 'submit';
  const cancel = node('a', 'text-button', 'Cancel');
  cancel.href = cancelHref;
  cancel.onclick = (event) => {
    event.preventDefault();
    leave(cancelHref);
  };
  const buttons = node('div', 'form-actions');
  buttons.append(save, cancel);
  footer.append(error, buttons);
  return { footer, error, save, buttons };
}

/** A file's text in one field, saved against the version it was read at. */
function editPage(current, text, { version, create = false }) {
  const { name, path } = current.route;
  const edit = new FileEdit(name, path, text, { version, create });
  const done = create
    ? skillHref(name)
    : path === 'SKILL.md'
      ? skillHref(name)
      : fileHref(name, path);
  const form = node('form', 'role-editor');
  form.noValidate = true;
  const field = node('textarea', 'skill-text');
  field.name = 'skill-text';
  field.rows = 16;
  field.spellcheck = false;
  field.autocapitalize = 'none';
  field.value = text;
  field.oninput = () => {
    edit.text = field.value;
  };
  // The page's title names the file being edited, so only a new skill's file is labelled again.
  const entry = create
    ? editorField(
        path,
        field,
        'Its frontmatter names the skill and describes what it does and when to use it.',
      )
    : node('div', 'parameter-field');
  if (!create) {
    field.setAttribute('aria-label', path);
    entry.append(field);
  }
  const fields = node('fieldset', 'role-editor-fields');
  const sections = node('div', 'field-sections');
  sections.append(entry);
  fields.append(sections);
  const { footer, error, save, buttons } = editorFooter('', create ? '#skills' : done);
  const reload = textButton('Load current version', () => refresh(current, edit, update));
  buttons.append(reload);
  form.append(pageHeader(current.title, node('code', '', name)), fields, footer);

  const update = (message = '') => {
    fields.disabled = edit.saving || !!edit.operation;
    save.disabled = edit.conflict;
    save.textContent = edit.saving
      ? 'Saving…'
      : edit.operation
        ? 'Retry save'
        : create
          ? 'Create skill'
          : 'Save';
    reload.hidden = !edit.conflict;
    reload.disabled = edit.saving;
    showLine(error, message);
    form.setAttribute('aria-busy', String(edit.saving));
    if (!document.activeElement || document.activeElement === document.body)
      (edit.conflict ? reload : save).focus({ preventScroll: true });
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (edit.saving || edit.conflict) return;
    edit.saving = true;
    update();
    let message = '';
    try {
      await edit.save();
      if (page !== current) return;
      if (create) location.replace(done);
      else leave(done);
      return;
    } catch (failure) {
      if (failure.status === 412 && edit.conflict) {
        edit.saving = false;
        await refresh(current, edit, update);
        return;
      }
      message =
        failure.status === 412
          ? `A skill named ${name} already exists.`
          : edit.operation
            ? 'Could not confirm the save. Your changes are kept. Retry to confirm it.'
            : failure.message;
    } finally {
      edit.saving = false;
    }
    if (page === current) update(message);
  };
  update();
  return [form];
}

/** After a conflict, saves against the skill's current version, keeping the text. */
async function refresh(current, edit, update) {
  edit.saving = true;
  update();
  let message;
  try {
    await edit.refresh();
    message =
      'This skill changed while you were editing. Your changes are kept. Save again to replace the file, or cancel to keep the current version.';
  } catch (error) {
    message =
      error.status === 404
        ? 'This skill was deleted while you were editing.'
        : 'Could not load the current skill. Your changes are kept. Load it before saving again.';
  } finally {
    edit.saving = false;
  }
  if (page === current) update(message);
}

function deleteButton(label, onclick) {
  const button = textButton(label, onclick);
  button.classList.add('skill-delete');
  button.dataset.key = 'delete';
  return button;
}

/** Confirms deleting the file at `path`, or the whole skill without one. */
function confirmDelete(current, path) {
  const { name } = current.route;
  const opener = document.activeElement;
  const label = path ? 'Delete file' : 'Delete skill';
  let operation = null;
  const confirmation = renderConfirmation(document.body, {
    title: `Delete ${path || name}?`,
    description: path
      ? `It is removed from ${name}.`
      : 'Its files are deleted too, and agents can no longer load it.',
    label,
    onConfirm: async () => {
      confirmation.update({ label: 'Deleting…', busy: true });
      operation ??= prepareWrite(path ? filePath(name, path) : skillPath(name), undefined, {
        method: 'DELETE',
        version: current.version,
      });
      try {
        await write(operation);
      } catch (error) {
        // On an uncertain result, keep the exact key and precondition.
        if (error.status && error.status < 500) operation = null;
        if (error.status === 412) {
          confirmation.dialog.close();
          if (page === current)
            void show(
              current,
              `This skill changed since it was loaded. Check ${path ? 'the file' : 'it'} before deleting it.`,
            );
          return;
        }
        confirmation.update({
          label: operation ? 'Retry delete' : label,
          message: operation
            ? 'Could not confirm the deletion. Retry to confirm it.'
            : error.message,
        });
        return;
      }
      confirmation.dialog.close();
      if (page === current) leave(path ? skillHref(name) : '#skills');
    },
  });
  current.confirmation = confirmation;
  confirmation.dialog.onclose = () => {
    removeClosed(confirmation.dialog);
    if (current.confirmation === confirmation) current.confirmation = null;
    if (page === current && opener?.isConnected) opener.focus();
  };
}
