const endSignature = 0x06054b50;
const zip64Locator = 0x07064b50;
const entrySignature = 0x02014b50;
const localSignature = 0x04034b50;
const names = new TextDecoder('utf-8', { fatal: true });
const crcTable = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

/**
 * The files of a zip archive from its central directory, each with its `path`, its `size` and
 * `read()` for its bytes. Entries may be stored or deflated, and are checked as they are read.
 * Encrypted and ZIP64 archives, and names that are not UTF-8, are refused.
 */
export function readZip(buffer) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = findEnd(view);
  if (end < 0) throw new Error('This file is not a zip archive.');
  const count = view.getUint16(end + 10, true);
  let offset = view.getUint32(end + 16, true);
  if (
    count === 0xffff ||
    offset === 0xffffffff ||
    (end >= 20 && view.getUint32(end - 20, true) === zip64Locator)
  )
    throw zip64();
  const files = [];
  for (let index = 0; index < count; index++) {
    if (offset + 46 > bytes.length || view.getUint32(offset, true) !== entrySignature)
      throw damaged();
    const flags = view.getUint16(offset + 8, true);
    const method = view.getUint16(offset + 10, true);
    const crc = view.getUint32(offset + 16, true);
    const compressed = view.getUint32(offset + 20, true);
    const size = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const local = view.getUint32(offset + 42, true);
    const path = decodeName(bytes.subarray(offset + 46, offset + 46 + nameLength));
    offset +=
      46 + nameLength + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
    if (path.endsWith('/')) continue;
    if (flags & 1) throw new Error('Encrypted zip archives can’t be imported.');
    if ([compressed, size, local].includes(0xffffffff)) throw zip64();
    if (method !== 0 && method !== 8)
      throw new Error(`${path} is compressed in a way that can’t be read. Use deflate or none.`);
    const read = async () => {
      if (local + 30 > bytes.length || view.getUint32(local, true) !== localSignature)
        throw damaged();
      const start =
        local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const data = bytes.subarray(start, start + compressed);
      if (data.length !== compressed) throw damaged();
      const content = method === 0 ? data : await inflate(data, size);
      if (content.length !== size || crc32(content) !== crc) throw damaged();
      return content;
    };
    files.push({ path, size, read });
  }
  return files;
}

/** Where the end of central directory record starts. Only its comment may follow it. */
function findEnd(view) {
  const last = view.byteLength - 22;
  for (let offset = last; offset >= Math.max(0, last - 0xffff); offset--)
    if (
      view.getUint32(offset, true) === endSignature &&
      offset + 22 + view.getUint16(offset + 20, true) === view.byteLength
    )
      return offset;
  return -1;
}

function decodeName(bytes) {
  try {
    return names.decode(bytes);
  } catch {
    throw new Error('The archive has a file name that is not UTF-8.');
  }
}

/** Inflates `data`, stopping as soon as it holds more than the `size` it was said to have. */
async function inflate(data, size) {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const content = new Uint8Array(size);
  let length = 0;
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      if (length + chunk.value.length > size) throw damaged();
      content.set(chunk.value, length);
      length += chunk.value.length;
    }
  } catch {
    await reader.cancel().catch(() => {});
    throw damaged();
  }
  return content.subarray(0, length);
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function zip64() {
  return new Error('ZIP64 archives can’t be imported.');
}

function damaged() {
  return new Error('This zip archive is damaged.');
}
