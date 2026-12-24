import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import env from '../config/env';
import { badRequest } from './errors';

export interface StoredFile {
  storageKey: string;
  sizeBytes: number;
}

/**
 * Storage abstraction. The local driver stores files outside the public web root and
 * serves them only through authorised API routes. Swap this implementation for an
 * S3-compatible driver in production without touching feature code.
 */
export interface StorageDriver {
  save(buffer: Buffer, options: { folder: string; originalName: string; mimeType: string }): Promise<StoredFile>;
  read(storageKey: string): Promise<Buffer>;
  remove(storageKey: string): Promise<void>;
  absolutePath(storageKey: string): string;
}

const MIME_EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'application/pdf': '.pdf',
};

export const IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const DOCUMENT_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

export const extensionForMime = (mimeType: string): string | null => MIME_EXTENSIONS[mimeType] ?? null;

export function safeStorageKey(storageKey: string): string {
  const normalized = storageKey.replace(/\\/g, '/');
  if (normalized.includes('..') || path.isAbsolute(normalized)) throw badRequest('Invalid storage key');
  return normalized;
}

class LocalStorageDriver implements StorageDriver {
  private root = env.STORAGE_DIR;

  absolutePath(storageKey: string): string {
    const key = safeStorageKey(storageKey);
    const full = path.resolve(this.root, key);
    if (!full.startsWith(path.resolve(this.root) + path.sep)) throw badRequest('Invalid storage key');
    return full;
  }

  async save(buffer: Buffer, options: { folder: string; originalName: string; mimeType: string }): Promise<StoredFile> {
    const ext = extensionForMime(options.mimeType);
    if (!ext) throw badRequest('Unsupported file type');
    const now = new Date();
    const folder = options.folder.toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'other';
    const storageKey = `${folder}/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${crypto.randomUUID()}${ext}`;
    const full = this.absolutePath(storageKey);
    await fs.promises.mkdir(path.dirname(full), { recursive: true });
    await fs.promises.writeFile(full, buffer, { mode: 0o600 });
    return { storageKey, sizeBytes: buffer.length };
  }

  async read(storageKey: string): Promise<Buffer> {
    return fs.promises.readFile(this.absolutePath(storageKey));
  }

  async remove(storageKey: string): Promise<void> {
    await fs.promises.rm(this.absolutePath(storageKey), { force: true });
  }
}

export const storage: StorageDriver = new LocalStorageDriver();

export function sanitizeFileName(name: string): string {
  return path.basename(name).replace(/[^\w.\-() ]+/g, '_').slice(0, 180) || 'file';
}
