import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc32, deflateRawSync } from 'node:zlib';
import { readZip } from '../public/zip.js';

/** A zip archive of `entries`, each `[path, text, { deflate, flags }]`. */
function zip(entries) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [path, text, { deflate = false, flags = 0 } = {}] of entries) {
    const name = Buffer.from(path);
    const content = Buffer.from(text);
    const data = deflate ? deflateRawSync(content) : content;
    const header = (signature, size) => {
      const buffer = Buffer.alloc(size);
      buffer.writeUInt32LE(signature, 0);
      return buffer;
    };
    const local = header(0x04034b50, 30);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(content.length, 22);
    local.writeUInt16LE(name.length, 26);
    const entry = header(0x02014b50, 46);
    entry.writeUInt16LE(flags, 8);
    entry.writeUInt16LE(deflate ? 8 : 0, 10);
    entry.writeUInt32LE(crc32(content), 16);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(content.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    locals.push(local, name, data);
    central.push(entry, name);
    offset += local.length + name.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const text = (files) =>
  Promise.all(files.map(async ({ path, read }) => [path, Buffer.from(await read()).toString()]));

test('reads stored and deflated files, skipping folders', async () => {
  const archive = zip([
    ['pdf/', ''],
    ['pdf/SKILL.md', '---\nname: pdf\n---\n'],
    ['pdf/scripts/extract.py', 'print("hi")\n'.repeat(50), { deflate: true }],
  ]);

  assert.deepEqual(await text(readZip(archive)), [
    ['pdf/SKILL.md', '---\nname: pdf\n---\n'],
    ['pdf/scripts/extract.py', 'print("hi")\n'.repeat(50)],
  ]);
});

test('refuses encrypted, ZIP64 and non-UTF-8 archives before reading them', () => {
  assert.throws(() => readZip(zip([['SKILL.md', 'x', { flags: 1 }]])), /Encrypted/);

  const large = zip([['SKILL.md', 'x']]);
  large.writeUInt16LE(0xffff, large.length - 12);
  assert.throws(() => readZip(large), /ZIP64/);

  const latin = zip([['cafe.md', 'x']]);
  latin[latin.lastIndexOf('cafe') + 3] = 0xe9;
  assert.throws(() => readZip(latin), /not UTF-8/);

  assert.throws(() => readZip(Buffer.from('not a zip')), /not a zip archive/);
});

test('finds the directory past a comment that looks like its end', async () => {
  const archive = zip([['SKILL.md', 'x']]);
  const comment = Buffer.from(archive.subarray(-22));
  archive.writeUInt16LE(comment.length, archive.length - 2);
  const [file] = readZip(Buffer.concat([archive, comment]));
  assert.equal(Buffer.from(await file.read()).toString(), 'x');
});

test('refuses changed or overlong contents when they are read', async () => {
  const changed = zip([['SKILL.md', 'text']]);
  changed[30 + 'SKILL.md'.length] = 'T'.charCodeAt(0);
  await assert.rejects(readZip(changed)[0].read(), /damaged/);

  const longer = zip([['SKILL.md', 'text '.repeat(100), { deflate: true }]]);
  longer.writeUInt32LE(10, longer.length - 22 - 46 - 'SKILL.md'.length + 24);
  await assert.rejects(readZip(longer)[0].read(), /damaged/);
});
