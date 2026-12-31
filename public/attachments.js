import { AttachmentUpload, attachmentBlock, attachmentKind, blobUrl, isBlobId, maxTotalBytes } from './uploads.js';
import { node, icon, mediaPlayer, showImage } from './render.js';

/** Draft-local attachments. Only durable references are persisted; never binary payloads. */
export class Attachments {
  drafts = new Map();
  queue = [];
  active = 0;
  tiles = new WeakMap();

  constructor(container, key, changed, notify, retained) {
    this.container = container;
    this.key = key;
    this.changed = changed;
    this.notify = notify;
    this.retained = retained;
    try {
      for (const [key, files] of Object.entries(
        JSON.parse(localStorage.getItem('fleet.images')) || {},
      )) {
        if (!Array.isArray(files)) continue;
        this.drafts.set(
          key,
          files
            .filter((file) => file && attachmentKind(file) && isBlobId(file.blob_id))
            .map((item) => ({ ...item, status: 'ready' })),
        );
      }
    } catch {
      /* Storage may be unavailable. */
    }
  }

  entries(key = this.key()) {
    return this.drafts.get(key) || [];
  }
  content(key = this.key()) {
    return this.entries(key)
      .filter((item) => item.status === 'ready')
      .map(attachmentBlock);
  }
  pending() {
    return this.entries().some((item) => item.status !== 'ready');
  }

  add(picked) {
    const key = this.key();
    const files = this.entries(key);
    for (const file of picked) {
      if (files.length >= 20) {
        this.notify('You can attach up to 20 files.');
        break;
      }
      try {
        if (
          files.reduce((total, item) => total + (item.size || 0), file.size) >
          maxTotalBytes
        )
          throw new Error('Attachments can total up to 40 MiB per message.');
        const upload = new AttachmentUpload(file);
        const item = {
          type: 'attachment',
          media_type: upload.mediaType,
          name: upload.name,
          size: file.size,
          upload,
          preview: URL.createObjectURL(file),
          status: 'queued',
          progress: 0,
        };
        files.push(item);
        this.queue.push({ key, item });
      } catch (error) {
        this.notify(error.message);
      }
    }
    this.drafts.set(key, files);
    this.update();
    this.pump();
  }

  pump() {
    while (this.active < 2 && this.queue.length) {
      const { key, item } = this.queue.shift();
      if (!this.entries(key).includes(item) || item.status !== 'queued') continue;
      this.active++;
      item.status = 'uploading';
      item.controller = new AbortController();
      this.update();
      void item.upload
        .run({
          signal: item.controller.signal,
          onProgress: (progress) => {
            item.progress = progress;
            this.update();
          },
        })
        .then((content) => {
          if (!this.entries(key).includes(item)) return;
          Object.assign(item, content, { status: 'ready' });
        })
        .catch((error) => {
          if (!this.entries(key).includes(item)) return;
          item.status = 'failed';
          item.error = error.message;
        })
        .finally(() => {
          this.active--;
          this.update();
          this.pump();
        });
    }
  }

  restore(key, content) {
    this.release(key);
    this.drafts.set(
      key,
      content.map((item) => ({ ...attachmentBlock(item), status: 'ready' })),
    );
    this.update();
  }

  /** A message edit has its own temporary key, separate from the agent's draft. */
  finishEdit(edit, keepUploads) {
    for (const item of this.entries(edit)) {
      if (keepUploads && item.status === 'ready') {
        if (item.preview) URL.revokeObjectURL(item.preview);
      } else this.discard(item);
    }
    this.drafts.delete(edit);
    this.render();
  }

  /** Drops a draft's files, for an agent that no longer exists. Other drafts stay as stored. */
  forget(key) {
    try {
      const saved = JSON.parse(localStorage.getItem('fleet.images')) || {};
      if (Object.hasOwn(saved, key)) {
        delete saved[key];
        localStorage.setItem('fleet.images', JSON.stringify(saved));
      }
    } catch {
      /* Storage may be unavailable. */
    }
    if (!this.drafts.has(key)) return;
    this.release(key);
    this.drafts.delete(key);
    this.render();
    this.changed();
  }

  release(key) {
    for (const item of this.entries(key)) this.discard(item);
  }

  discard(item) {
    item.controller?.abort();
    if (item.preview) URL.revokeObjectURL(item.preview);
    if (item.upload && !this.retained(item.blob_id)) void item.upload.cancel().catch(() => {});
  }

  clear(key, content) {
    const ids = new Set(content.map((item) => item.blob_id));
    for (const file of this.entries(key)) {
      if (ids.has(file.blob_id) && file.preview) URL.revokeObjectURL(file.preview);
    }
    this.drafts.set(
      key,
      this.entries(key).filter((item) => !ids.has(item.blob_id)),
    );
    this.update();
  }

  remove(key, item) {
    this.discard(item);
    this.drafts.set(
      key,
      this.entries(key).filter((other) => other !== item),
    );
    this.update();
  }

  update() {
    try {
      const saved = Object.fromEntries(
        [...this.drafts]
          .filter(([key]) => typeof key === 'string')
          .map(([key, files]) => [
            key,
            files
              .filter((item) => item.status === 'ready')
              .map((file) => ({ ...attachmentBlock(file), name: file.name, size: file.size })),
          ])
          .filter(([, files]) => files.length),
      );
      localStorage.setItem('fleet.images', JSON.stringify(saved));
    } catch {
      /* Storage may be unavailable. */
    }
    this.render();
    this.changed();
  }

  render() {
    const key = this.key();
    const files = this.entries(key);
    let position = this.container.firstElementChild;
    for (const item of files) {
      let tile = this.tiles.get(item);
      if (!tile) {
        tile = node('div', 'attachment-tile');
        const kind = attachmentKind(item);
        const source = item.preview || blobUrl(item.blob_id);
        const label = item.name || `Attached ${kind}`;
        if (kind === 'image') {
          tile.preview = node('button', 'attachment-image');
          tile.preview.type = 'button';
          const thumbnail = node('img');
          thumbnail.alt = label;
          thumbnail.src = source;
          tile.preview.append(thumbnail);
          tile.preview.onclick = () => showImage(thumbnail);
        } else {
          tile.classList.add('playable');
          tile.preview = mediaPlayer(kind, source, label);
        }
        tile.status = node('span', 'attachment-status');
        tile.retry = node('button', 'attachment-retry', 'Retry');
        tile.retry.type = 'button';
        tile.retry.onclick = () => {
          item.status = 'queued';
          this.queue.push({ key, item });
          this.update();
          this.pump();
        };
        const remove = node('button', 'icon-button');
        remove.type = 'button';
        remove.setAttribute('aria-label', `Remove ${label}`);
        remove.append(icon('close'));
        remove.onclick = () => this.remove(key, item);
        tile.append(tile.preview, tile.status, tile.retry, remove);
        this.tiles.set(item, tile);
      }
      const status =
        item.status === 'ready'
          ? item.name || `Attached ${attachmentKind(item)}`
          : item.status === 'failed'
            ? item.error
            : `Uploading ${Math.round(item.progress * 100)}%`;
      if (tile.status.textContent !== status) {
        tile.status.textContent = status;
        if (item.status === 'ready') tile.status.title = status;
        else tile.status.removeAttribute('title');
      }
      tile.retry.hidden = item.status !== 'failed';
      if (tile !== position) this.container.insertBefore(tile, position);
      position = tile.nextElementSibling;
    }
    while (position) {
      const next = position.nextElementSibling;
      position.remove();
      position = next;
    }
    this.container.hidden = files.length === 0;
  }
}
