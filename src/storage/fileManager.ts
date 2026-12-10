import { dbDelete, dbGet, dbGetByIndex, dbPut } from '../storage/db';
import { generateSecureId, sha256Hex } from '../security/crypto';
import type { FileCategory, StoredFileRecord } from '../types';

export function inferFileCategory(mimeType: string, direction: 'sent' | 'received'): FileCategory {
  if (mimeType.startsWith('image/')) return 'photo';
  if (mimeType.startsWith('video/')) return 'video';
  if (mimeType.startsWith('audio/')) return 'voice';
  if (
    mimeType === 'application/pdf' ||
    mimeType.includes('document') ||
    mimeType.includes('text/') ||
    mimeType.includes('sheet') ||
    mimeType.includes('presentation')
  ) {
    return 'document';
  }
  return direction === 'received' ? 'received' : 'sent';
}

export async function saveFileToStore(input: {
  ownerUserId: string;
  contactId?: string;
  peerName?: string;
  direction: 'sent' | 'received';
  name: string;
  mimeType: string;
  blob: Blob;
  categoryOverride?: FileCategory;
}): Promise<StoredFileRecord> {
  const buf = await input.blob.arrayBuffer();
  const sha256 = await sha256Hex(buf);
  const record: StoredFileRecord = {
    id: generateSecureId(),
    ownerUserId: input.ownerUserId,
    contactId: input.contactId,
    peerName: input.peerName,
    direction: input.direction,
    category: input.categoryOverride || inferFileCategory(input.mimeType, input.direction),
    name: input.name,
    mimeType: input.mimeType || 'application/octet-stream',
    size: input.blob.size,
    sha256,
    blob: input.blob,
    createdAt: Date.now(),
    savedToDownloads: false,
  };
  await dbPut('files', record);
  return record;
}

export async function listUserFiles(ownerUserId: string): Promise<StoredFileRecord[]> {
  const files = await dbGetByIndex<StoredFileRecord>('files', 'ownerUserId', ownerUserId);
  return files.sort((a, b) => b.createdAt - a.createdAt);
}

export async function getStoredFile(fileId: string): Promise<StoredFileRecord | undefined> {
  return dbGet<StoredFileRecord>('files', fileId);
}

export async function deleteStoredFile(fileId: string): Promise<void> {
  await dbDelete('files', fileId);
}

export async function markFileDownloaded(fileId: string): Promise<void> {
  const existing = await dbGet<StoredFileRecord>('files', fileId);
  if (!existing) return;
  await dbPut('files', { ...existing, savedToDownloads: true });
}

export function triggerBrowserDownload(record: StoredFileRecord): void {
  const url = URL.createObjectURL(record.blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = record.name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function getStorageEstimate(): Promise<{
  usedBytes: number;
  quotaBytes: number;
} | null> {
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) {
    return null;
  }
  const est = await navigator.storage.estimate();
  return {
    usedBytes: est.usage ?? 0,
    quotaBytes: est.quota ?? 0,
  };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
