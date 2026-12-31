import { ApiError, newId, request, requireSignIn } from './api.js';

const imageTypes = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
export const maxImageBytes = 10 * 1024 * 1024;
const mediaTypes = ['audio/wav', 'audio/mpeg', 'audio/mp4', 'video/mp4'];
export const maxTotalBytes = 40 * 1024 * 1024;
const chunkBytes = 1024 * 1024;

// Browsers and file managers don't always agree on audio MIME types.
function fileType(file) {
  switch (file.type) {
    case 'audio/vnd.wave':
    case 'audio/wave':
    case 'audio/x-wav':
      return 'audio/wav';
    case 'audio/mpeg':
    case 'video/mp4':
      return /\.m4a$/i.test(file.name) ? 'audio/mp4' : file.type;
    case 'audio/mp3':
      return 'audio/mpeg';
    case 'audio/m4a':
    case 'audio/x-m4a':
      return 'audio/mp4';
    case '':
    case 'application/octet-stream': {
      const ext = file.name?.split('.').pop().toLowerCase();
      return { wav: 'audio/wav', mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'video/mp4' }[ext];
    }
    default:
      return file.type;
  }
}

export function attachmentKind(block) {
  if (block.type === 'image') return 'image';
  if (block.type !== 'attachment') return null;
  if (imageTypes.includes(block.media_type)) return 'image';
  return mediaTypes.includes(block.media_type) ? block.media_type.split('/')[0] : null;
}

export function isAttachment(block) {
  return !!attachmentKind(block) && isBlobId(block.blob_id);
}

export function attachmentTitle(files) {
  if (!files.length) return 'Message';
  const kind = attachmentKind(files[0]);
  return kind && files.every((file) => attachmentKind(file) === kind)
    ? kind[0].toUpperCase() + kind.slice(1)
    : 'Attachments';
}

export function attachmentBlock({ blob_id, media_type, name }) {
  if (!media_type || imageTypes.includes(media_type)) return { type: 'image', blob_id };
  return { type: 'attachment', blob_id, media_type, ...(name && { name }) };
}

export function isBlobId(id) {
  return (
    typeof id === 'string' &&
    /^(?:0|[1-9]\d{0,38})$/.test(id) &&
    BigInt(id) < 1n << 128n
  );
}

export function blobReference(uri) {
  const prefix = 'fleet://blob/';
  const id = uri.startsWith(prefix) && uri.slice(prefix.length);
  return isBlobId(id) ? id : null;
}

export function blobUrl(id) {
  if (!isBlobId(id)) throw new Error('Invalid attachment reference.');
  return `/api/blobs/${id}`;
}

async function checkedFetch(path, options) {
  const response = await fetch(`/api${path}`, options);
  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    requireSignIn(problem);
    throw new ApiError(
      problem?.error?.message || `Upload failed (${response.status}).`,
      response.status,
    );
  }
  return response;
}

function offset(response, size) {
  const value = response.headers.get('upload-offset');
  const number = Number(value);
  if (!value || !/^\d+$/.test(value) || !Number.isSafeInteger(number) || number > size)
    throw new Error('The server returned an invalid upload offset.');
  return number;
}

/** Retain the instance when retrying: its ID identifies the same resumable upload. */
export class AttachmentUpload {
  constructor(file, id = newId()) {
    this.mediaType = fileType(file);
    if (imageTypes.includes(this.mediaType)) {
      if (!file.size || file.size > maxImageBytes)
        throw new Error('Images must be between 1 byte and 10 MiB.');
    } else if (mediaTypes.includes(this.mediaType)) {
      if (!file.size || file.size > maxTotalBytes)
        throw new Error('Audio and video must be between 1 byte and 40 MiB.');
    } else throw new Error('Attach a PNG, JPEG, GIF, WebP, WAV, MP3, M4A or MP4 file.');
    const name = file.name?.split(/[\\/]/).pop();
    this.name = name && !/\p{Cc}/u.test(name) && new TextEncoder().encode(name).length <= 1024
      ? name
      : undefined;
    this.file = file;
    this.id = id;
  }

  async run({ signal, onProgress = () => {} } = {}) {
    const path = `/uploads/${this.id}`;
    for (let attempt = 0; ; attempt++) {
      try {
        const transferSignal = () =>
          signal
            ? AbortSignal.any([signal, AbortSignal.timeout(30_000)])
            : AbortSignal.timeout(30_000);
        await request('/uploads', {
          method: 'POST',
          signal: transferSignal(),
          body: { id: this.id, media_type: this.mediaType, size: this.file.size },
        });
        let accepted = offset(
          await checkedFetch(path, { method: 'HEAD', signal: transferSignal() }),
          this.file.size,
        );
        onProgress(accepted / this.file.size);
        while (accepted < this.file.size) {
          const end = Math.min(accepted + chunkBytes, this.file.size);
          const response = await checkedFetch(path, {
            method: 'PATCH',
            signal: transferSignal(),
            headers: {
              'content-type': 'application/offset+octet-stream',
              'upload-offset': String(accepted),
            },
            body: this.file.slice(accepted, end),
          });
          if (offset(response, this.file.size) !== end)
            throw new Error('The server did not accept the complete chunk.');
          accepted = end;
          onProgress(accepted / this.file.size);
        }
        const { data } = await request(`${path}/complete`, {
          method: 'POST',
          body: {},
          signal: transferSignal(),
        });
        blobUrl(data.blob_id);
        return attachmentBlock({ blob_id: data.blob_id, media_type: this.mediaType, name: this.name });
      } catch (error) {
        if (
          signal?.aborted ||
          attempt === 2 ||
          (error instanceof ApiError && error.status < 500 && error.status !== 409)
        )
          throw error;
        // HEAD on the next attempt resolves ambiguous PATCH acknowledgements.
      }
    }
  }

  async cancel() {
    await request(`/uploads/${this.id}`, { method: 'DELETE', signal: AbortSignal.timeout(10_000) });
  }
}
