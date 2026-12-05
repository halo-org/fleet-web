import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FileEdit,
  archiveSkill,
  createFile,
  fileContent,
  fileHref,
  filePath,
  instructions,
  skillName,
  skillRoute,
  writeFiles,
} from '../public/skills.js';

const bytes = (text) => new TextEncoder().encode(text);

test('names pages by address, with a file’s whole path in one part', () => {
  const href = fileHref('pdf', 'assets/café 1.txt');
  assert.equal(href, '#skills/pdf/files/assets%2Fcaf%C3%A9%201.txt');
  assert.deepEqual(skillRoute(href), { page: 'file', name: 'pdf', path: 'assets/café 1.txt' });
  assert.deepEqual(skillRoute(`${href}/edit`), {
    page: 'edit',
    name: 'pdf',
    path: 'assets/café 1.txt',
  });
  assert.deepEqual(skillRoute('#skills'), { page: 'list' });
  assert.deepEqual(skillRoute('#skills/pdf'), { page: 'skill', name: 'pdf' });
  assert.deepEqual(skillRoute('#new-skill/pdf'), {
    page: 'edit',
    name: 'pdf',
    path: 'SKILL.md',
    create: true,
  });
  assert.equal(skillRoute('#roles'), null);
});

test('encodes each segment of a file’s path for the API', () => {
  assert.equal(filePath('pdf', 'assets/café 1.txt'), '/skills/pdf/assets/caf%C3%A9%201.txt');
  assert.equal(filePath('pdf', 'a/100%#?.md'), '/skills/pdf/a/100%25%23%3F.md');
  // A browser would send these to another file, or another skill.
  assert.throws(() => filePath('pdf', './notes.txt'), /\. or \.\./);
  assert.throws(() => filePath('pdf', '../other/SKILL.md'), /\. or \.\./);
});

test('creates no file at a path that names another', async (context) => {
  const fetch = context.mock.method(globalThis, 'fetch', async () =>
    Response.json({ name: 'pdf', version: '1', files: [{ path: 'notes.txt', size: 4 }] }),
  );
  await assert.rejects(createFile('pdf', { path: './notes.txt' }), /\. or \.\./);
  await assert.rejects(createFile('pdf', { path: 'notes.txt' }), /already exists/);
  assert.deepEqual(
    fetch.mock.calls.map((call) => call.arguments[1].method),
    ['GET'],
  );
});

test('reads instructions and the name around the frontmatter', () => {
  const text = '---\nname: "pdf"\ndescription: Reads PDFs.\n---\n\n# Use\n';
  assert.equal(instructions(text), '\n# Use\n');
  assert.equal(skillName(text), 'pdf');
  assert.equal(instructions('---\r\nname: pdf\r\n---\r\nBody'), 'Body');
  assert.equal(skillName('---\r\nname: pdf \r\n---\r\nBody'), 'pdf');
  assert.equal(skillName('---\nname: pdf # PDF files\n---\n'), 'pdf');
  assert.equal(instructions('No frontmatter\n---\n'), 'No frontmatter\n---\n');
  assert.equal(skillName('Body\nname: pdf\n'), '');
  assert.equal(skillName('---\ndescription: x\n---\nname: pdf\n'), '');
});

test('shows UTF-8 as text and recognises images among other bytes', () => {
  assert.deepEqual(fileContent(bytes('\uFEFFcafé')), { text: '\uFEFFcafé' });
  assert.deepEqual(fileContent(new Uint8Array()), { text: '' });
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff];
  assert.deepEqual(fileContent(new Uint8Array(png)), { image: 'image/png' });
  assert.deepEqual(
    fileContent(new Uint8Array([...bytes('RIFF'), 0xff, 0, 0, 0, ...bytes('WEBP')])),
    {
      image: 'image/webp',
    },
  );
  assert.deepEqual(fileContent(bytes('GIF89a\x01\x00\x01\x00')), { image: 'image/gif' });
  assert.deepEqual(fileContent(new Uint8Array([0xff, 0xfe, 0])), {});
});

test('finds a skill at the top of an archive or in its one folder', async () => {
  const entry = (path, text = '') => ({ path, size: text.length, read: async () => bytes(text) });
  const paths = async (entries) => (await archiveSkill(entries)).files.map((file) => file.path);
  const skill = '---\nname: pdf\n---\n';
  const root = await archiveSkill([entry('scripts/run.py'), entry('SKILL.md', skill)]);
  assert.equal(root.name, 'pdf');
  assert.deepEqual(
    root.files.map((file) => [file.path, new TextDecoder().decode(file.content)]),
    [
      ['SKILL.md', skill],
      ['scripts/run.py', ''],
    ],
  );
  assert.deepEqual(
    await paths([
      entry('pdf/scripts/run.py'),
      entry('pdf/SKILL.md', skill),
      entry('__MACOSX/pdf/._SKILL.md'),
    ]),
    ['SKILL.md', 'scripts/run.py'],
  );

  await assert.rejects(paths([entry('a/SKILL.md', skill), entry('b/run.py')]), /no SKILL.md/);
  await assert.rejects(paths([entry('SKILL.md', '# PDF')]), /no name/);
  await assert.rejects(
    paths([entry('SKILL.md', skill), entry('SKILL.md', skill)]),
    /more than one/,
  );
  const large = { ...entry('big.bin'), size: 10 * 1024 ** 2 + 1, read: () => assert.fail() };
  await assert.rejects(paths([entry('SKILL.md', skill), large]), /larger than 10 MiB/);
});

test('writes files in turn at the version read before each', async (context) => {
  const requests = [];
  let version = 1;
  context.mock.method(globalThis, 'fetch', async (url, { method, headers, body }) => {
    requests.push([method, url, headers['if-match'] ?? headers['if-none-match']]);
    if (method === 'GET')
      return Response.json({ name: 'pdf', version: String(version), files: [] });
    if (url.endsWith('bad.md'))
      return Response.json({ error: { code: 'invalid_request', message: 'Bad' } }, { status: 400 });
    assert.ok(body instanceof Blob || ArrayBuffer.isView(body));
    version += 1;
    return new Response(null, { status: 204 });
  });
  const files = ['SKILL.md', 'a.md', 'bad.md', 'c.md'].map((path) => ({
    path,
    content: bytes(''),
  }));

  const error = await writeFiles('pdf', files, { create: true }).catch((failure) => failure);

  assert.equal(error.message, 'Bad');
  assert.deepEqual(error.written, ['SKILL.md', 'a.md']);
  assert.deepEqual(requests, [
    ['PUT', '/api/skills/pdf/SKILL.md', '*'],
    ['GET', '/api/skills/pdf', undefined],
    ['PUT', '/api/skills/pdf/a.md', '"2"'],
    ['GET', '/api/skills/pdf', undefined],
    ['PUT', '/api/skills/pdf/bad.md', '"3"'],
  ]);
});

test('keeps edited text through a conflict and saves at the current version', async (context) => {
  const versions = [];
  context.mock.method(globalThis, 'fetch', async (url, { method, headers }) => {
    if (method === 'GET') return Response.json({ name: 'pdf', version: '9', files: [] });
    versions.push(headers['if-match']);
    return versions.length === 1
      ? Response.json({ error: { code: 'precondition_failed' } }, { status: 412 })
      : new Response(null, { status: 204 });
  });
  const edit = new FileEdit('pdf', 'SKILL.md', 'old', { version: '7' });
  edit.text = 'new';

  await assert.rejects(edit.save());
  assert.equal(edit.conflict, true);
  await edit.refresh();
  await edit.save();

  assert.deepEqual(versions, ['"7"', '"9"']);
  assert.equal(edit.text, 'new');
});

test('repeats an uncertain write as it was', async (context) => {
  const puts = [];
  let version = 1;
  context.mock.method(globalThis, 'fetch', async (url, { method, headers }) => {
    if (method === 'GET')
      return Response.json({ name: 'pdf', version: String(version), files: [] });
    puts.push([headers['idempotency-key'], headers['if-match']]);
    if (puts.length <= 3) throw new TypeError('Connection lost');
    version += 1;
    return new Response(null, { status: 204 });
  });
  context.mock.method(globalThis, 'setTimeout', (resolve) => resolve());
  const files = [{ path: 'a.md', content: bytes('a') }];

  await assert.rejects(writeFiles('pdf', files));
  version = 5;
  await writeFiles('pdf', files);

  assert.equal(puts.length, 4);
  assert.equal(new Set(puts.map((put) => put.join(' '))).size, 1);
  assert.equal(files[0].operation, null);
});
