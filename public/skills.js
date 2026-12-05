import { request, prepareWrite, write } from './api.js';
import { validName } from './providers.js';

export const skillHref = (name) => `#skills/${encodeURIComponent(name)}`;
export const fileHref = (name, path) => `${skillHref(name)}/files/${encodeURIComponent(path)}`;

const routes = [
  [/^#skills$/, () => ({ page: 'list' })],
  [/^#skills\/([^/]+)$/, (name) => ({ page: 'skill', name })],
  [/^#skills\/([^/]+)\/files\/([^/]+)$/, (name, path) => ({ page: 'file', name, path })],
  [/^#skills\/([^/]+)\/files\/([^/]+)\/edit$/, (name, path) => ({ page: 'edit', name, path })],
  [/^#new-skill$/, () => ({ page: 'new' })],
  [/^#new-skill\/([^/]+)$/, (name) => ({ page: 'edit', name, path: 'SKILL.md', create: true })],
];

/** The skills page a location hash names, or null for other pages. */
export function skillRoute(hash) {
  for (const [pattern, page] of routes) {
    const match = pattern.exec(hash);
    if (match) return page(...match.slice(1).map(decode));
  }
  return null;
}

function decode(part) {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

/** Whether Fleet takes `name` as a skill's name. */
export const skillNamed = (name) => validName(name) && name.length <= 64;

/**
 * An address in Fleet's API of percent-encoded segments. Browsers resolve `.` and `..` segments
 * to another address, so they are refused rather than sent.
 */
function apiPath(...segments) {
  if (segments.some((segment) => segment === '.' || segment === '..'))
    throw new Error('Names and paths can’t have . or .. between slashes.');
  return `/${segments.map(encodeURIComponent).join('/')}`;
}

export const skillPath = (name) => apiPath('skills', name);
export const filePath = (name, path) => apiPath('skills', name, ...path.split('/'));

const frontmatter = /^---\r?\n((?:[^\n]*\n)*?)---\r?(?:\n|$)/;

/** What `SKILL.md` says after its frontmatter. */
export function instructions(text) {
  return text.replace(frontmatter, '');
}

/** The `name` in the frontmatter of `SKILL.md`, from its line alone. Fleet checks the rest. */
export function skillName(text) {
  const yaml = frontmatter.exec(text)?.[1];
  const line = yaml && /^name:[ \t]*(.*?)(?:[ \t]+#.*)?\s*$/m.exec(yaml);
  return line ? line[1].replace(/^(['"])(.*)\1$/, '$2') : '';
}

export function skillTemplate(name) {
  return `---\nname: ${name}\ndescription: \n---\n\n`;
}

/**
 * A file as the type of image it is, or as text when it is UTF-8. A small image can also be
 * UTF-8, so images are recognised first.
 */
export function fileContent(bytes) {
  const image = imageType(bytes);
  if (image) return { image };
  try {
    return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) };
  } catch {
    return {};
  }
}

function imageType(bytes) {
  const starts = (...prefix) => prefix.every((byte, index) => bytes[index] === byte);
  const ascii = (text, at = 0) =>
    [...text].every((char, index) => bytes[at + index] === char.charCodeAt(0));
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (ascii('GIF87a') || ascii('GIF89a')) return 'image/gif';
  if (ascii('RIFF') && ascii('WEBP', 8)) return 'image/webp';
  return '';
}

export function fileSize(bytes) {
  const [unit, size] =
    bytes < 1000
      ? ['byte', bytes]
      : bytes < 1000 ** 2
        ? ['kilobyte', bytes / 1000]
        : ['megabyte', bytes / 1000 ** 2];
  return new Intl.NumberFormat(undefined, {
    style: 'unit',
    unit,
    unitDisplay: unit === 'byte' ? 'long' : 'short',
    maximumFractionDigits: 1,
  }).format(size);
}

/**
 * The skill in a zip archive's entries, its name and its files with their `content`, `SKILL.md`
 * first. Its files are at the top level or in a single folder. macOS's `__MACOSX` folder holds
 * only metadata, so it is left out. Fleet's limits are checked before anything is extracted.
 */
export async function archiveSkill(entries) {
  let files = entries.filter((file) => !file.path.startsWith('__MACOSX/'));
  const folder = `${files[0]?.path.split('/')[0]}/`;
  if (
    !files.some((file) => file.path === 'SKILL.md') &&
    files.every((file) => file.path.startsWith(folder))
  )
    files = files.map((file) => ({ ...file, path: file.path.slice(folder.length) }));
  const skill = files.find((file) => file.path === 'SKILL.md');
  if (!skill)
    throw new Error('The archive has no SKILL.md at its top level or in a single folder.');
  const twice = files.find(
    (file, index) => files.findIndex((other) => other.path === file.path) < index,
  );
  if (twice) throw new Error(`The archive has more than one ${twice.path}.`);
  if (files.length > 256) throw new Error('A skill can have at most 256 files.');
  const large = files.find((file) => file.size > 10 * 1024 ** 2);
  if (large) throw new Error(`${large.path} is larger than 10 MiB, the most a skill file can be.`);
  if (files.reduce((total, file) => total + file.size, 0) > 40 * 1024 ** 2)
    throw new Error('The files add up to more than 40 MiB, the most a skill can hold.');
  const ordered = [skill, ...files.filter((file) => file !== skill)];
  const contents = [];
  for (const file of ordered) contents.push({ path: file.path, content: await file.read() });
  const name = skillName(new TextDecoder().decode(contents[0].content));
  if (!name) throw new Error('SKILL.md has no name in its frontmatter.');
  return { name, files: contents };
}

/** Lists skills, or returns null when Fleet has none to list. */
export async function listSkills(signal) {
  try {
    return (await request('/skills', { signal })).data;
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
}

export async function readSkill(name, signal = AbortSignal.timeout(15_000)) {
  return (await request(skillPath(name), { signal })).data;
}

/** A file's bytes and the version of the skill they were read at. */
export async function readFile(name, path, signal) {
  const { data, etag } = await request(filePath(name, path), { signal, bytes: true });
  return { bytes: data, version: etag?.replaceAll('"', '') };
}

/**
 * Writes files to a skill in turn, reading its version before each, since a write does not say
 * the new one. With `create`, the first is the `SKILL.md` of a new skill. A failure leaves the
 * files before it written, and lists their paths in the error's `written`. A write whose result
 * is uncertain stays in its file's `operation`, so writing the files again repeats it as it was.
 */
export async function writeFiles(name, files, { create = false, onProgress = () => {} } = {}) {
  const written = [];
  try {
    for (const file of files) {
      onProgress(written.length);
      file.operation ??= prepareWrite(filePath(name, file.path), file.content, {
        method: 'PUT',
        ...(create && !written.length
          ? { create: true }
          : { version: (await readSkill(name)).version }),
      });
      await send(file);
      written.push(file.path);
    }
  } catch (error) {
    error.written = written;
    throw error;
  }
}

/** Adds an empty file at `file.path`, unless the skill has one there. */
export async function createFile(name, file) {
  if (!file.operation) {
    const path = filePath(name, file.path);
    const skill = await readSkill(name);
    if (skill.files.some((entry) => entry.path === file.path))
      throw new Error(`${file.path} already exists in this skill.`);
    file.operation = prepareWrite(path, new Blob([]), { method: 'PUT', version: skill.version });
  }
  await send(file);
}

async function send(file) {
  try {
    await write(file.operation);
    file.operation = null;
  } catch (error) {
    if (error.status && error.status < 500) file.operation = null;
    throw error;
  }
}

/**
 * A file being edited as text, saved at the version it was read at, or with `create` as the
 * `SKILL.md` of a new skill. An uncertain save keeps its request to retry it as it was.
 */
export class FileEdit {
  operation = null;
  conflict = false;
  saving = false;

  constructor(name, path, text, { version, create = false }) {
    this.name = name;
    this.path = path;
    this.text = text;
    this.version = version;
    this.create = create;
  }

  async save() {
    this.operation ??= prepareWrite(
      filePath(this.name, this.path),
      new Blob([this.text]),
      this.create ? { method: 'PUT', create: true } : { method: 'PUT', version: this.version },
    );
    try {
      await write(this.operation);
      this.operation = null;
    } catch (error) {
      if (error.status && error.status < 500) {
        this.operation = null;
        this.conflict = error.status === 412 && !this.create;
      }
      throw error;
    }
  }

  /** Moves to the skill's current version, keeping the text. */
  async refresh() {
    this.version = (await readSkill(this.name)).version;
    this.conflict = false;
  }
}
