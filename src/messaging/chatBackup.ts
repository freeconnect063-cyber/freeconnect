import JSZip from 'jszip';
import { jsPDF } from 'jspdf';
import { listContacts } from '../contacts/contactStore';
import { generateSalt, generateSecureId, sha256Hex } from '../security/crypto';
import { dbDelete, dbGetByIndex, dbPut } from '../storage/db';
import { formatBytes, getStoredFile, inferFileCategory } from '../storage/fileManager';
import type {
  ChatMessage,
  ContactRecord,
  StoredFileRecord,
  UserAccount,
} from '../types';
import { listAllUserMessages } from './messageStore';

export type ExportScope = 'all' | 'single' | 'selected';
export type ExportFormat = 'txt' | 'pdf' | 'json' | 'zip';

export interface ExportOptions {
  scope: ExportScope;
  selectedPeerUserIds: string[];
  startDate?: string; // YYYY-MM-DD
  endDate?: string; // YYYY-MM-DD
  format: ExportFormat;
  encryptBackup: boolean;
  passphrase?: string;
}

export interface ExportSummary {
  contactCount: number;
  messageCount: number;
  attachmentCount: number;
  estimatedBytes: number;
  contacts: ContactRecord[];
  messages: ChatMessage[];
}

export interface ExportResult {
  fileName: string;
  fileSize: number;
  contactCount: number;
  messageCount: number;
  attachmentCount: number;
  encrypted: boolean;
  format: ExportFormat;
}

interface ExportedAttachmentMeta {
  fileId: string;
  zipEntryPath?: string;
  fileName: string;
  mimeType: string;
  size: number;
  sha256: string;
  direction: 'sent' | 'received';
}

interface BackupPayloadV1 {
  app: 'FreeConnect';
  version: 1;
  exportedAt: number;
  owner: {
    id: string;
    fullName: string;
    username: string;
  };
  dateRange?: {
    startDate?: string;
    endDate?: string;
  };
  contacts: Array<{
    peerUserId: string;
    fullName: string;
    username: string;
    preferredTransport: ContactRecord['preferredTransport'];
    isEmergencyContact: boolean;
    pairedAt: number;
    lastConnectedAt: number;
  }>;
  messages: Array<{
    id: string;
    peerUserId: string;
    senderUserId: string;
    kind: ChatMessage['kind'];
    text?: string;
    fileId?: string;
    fileName?: string;
    fileMime?: string;
    fileSize?: number;
    durationSec?: number;
    encrypted: boolean;
    transport?: ChatMessage['transport'];
    status: ChatMessage['status'];
    createdAt: number;
    deliveredAt?: number;
    readAt?: number;
  }>;
  attachments: ExportedAttachmentMeta[];
}

interface EncryptedEnvelopeV1 {
  app: 'FreeConnect';
  encrypted: true;
  format: 'freeconnect-encrypted-backup-v1';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
}

export interface InspectedImportBackup {
  sourceName: string;
  sourceType: 'json' | 'zip';
  wasEncrypted: boolean;
  needsPassphrase: boolean;
  rawEnvelope?: EncryptedEnvelopeV1;
  rawZip?: JSZip;
  payload?: BackupPayloadV1;
  attachmentBlobs: Map<string, { blob: Blob; meta: ExportedAttachmentMeta }>;
  existingOverlapCount: number;
  newMessageCount: number;
  matchingConversationCount: number;
  rejectedUnsafeFiles: string[];
}

const BACKUP_KDF_ITERATIONS = 120000;
const BLOCKED_EXTENSIONS = new Set([
  'exe',
  'bat',
  'cmd',
  'sh',
  'bash',
  'ps1',
  'vbs',
  'js',
  'mjs',
  'cjs',
  'jsx',
  'ts',
  'tsx',
  'html',
  'htm',
  'svg',
  'msi',
  'dll',
  'scr',
  'com',
  'pif',
  'jar',
  'apk',
]);

function bufferToBase64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64ToUint8Array(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function sanitizeFileName(name: string): string {
  const base = name.split(/[/\\]/).pop() || 'attachment';
  return base.replace(/[\x00-\x1f<>:"|?*]/g, '_').slice(0, 180) || 'attachment';
}

function isSafeAttachmentNameAndMime(fileName: string, mimeType: string): boolean {
  const ext = fileName.split('.').pop()?.toLowerCase() || '';
  if (BLOCKED_EXTENSIONS.has(ext)) return false;
  const lowerMime = mimeType.toLowerCase();
  if (
    lowerMime.includes('javascript') ||
    lowerMime.includes('ecmascript') ||
    lowerMime.includes('text/html') ||
    lowerMime.includes('image/svg+xml') ||
    lowerMime.includes('x-msdownload') ||
    lowerMime.includes('x-sh')
  ) {
    return false;
  }
  return true;
}

async function derivePassphraseAesKey(
  passphrase: string,
  saltBase64: string
): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );
  const saltBytes = base64ToUint8Array(saltBase64);
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltBytes.buffer as ArrayBuffer,
      iterations: BACKUP_KDF_ITERATIONS,
      hash: 'SHA-256',
    },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function encryptBackupBytes(
  data: ArrayBuffer,
  passphrase: string
): Promise<EncryptedEnvelopeV1> {
  const salt = generateSalt(16);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const key = await derivePassphraseAesKey(passphrase, salt);
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    key,
    data
  );
  return {
    app: 'FreeConnect',
    encrypted: true,
    format: 'freeconnect-encrypted-backup-v1',
    kdf: 'PBKDF2-SHA256',
    iterations: BACKUP_KDF_ITERATIONS,
    salt,
    iv: bufferToBase64(iv),
    ciphertext: bufferToBase64(encrypted),
  };
}

async function decryptBackupBytes(
  envelope: EncryptedEnvelopeV1,
  passphrase: string
): Promise<ArrayBuffer> {
  const key = await derivePassphraseAesKey(passphrase, envelope.salt);
  const iv = base64ToUint8Array(envelope.iv);
  const ciphertext = base64ToUint8Array(envelope.ciphertext);
  return crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    key,
    ciphertext.buffer as ArrayBuffer
  );
}

export async function buildExportSummary(
  account: UserAccount,
  options: Pick<ExportOptions, 'scope' | 'selectedPeerUserIds' | 'startDate' | 'endDate'>
): Promise<ExportSummary> {
  const [allContacts, allMessages] = await Promise.all([
    listContacts(account.id),
    listAllUserMessages(account.id),
  ]);

  let targetPeerIds: Set<string>;
  if (options.scope === 'all') {
    targetPeerIds = new Set(allContacts.map((c) => c.peerUserId));
    for (const m of allMessages) {
      targetPeerIds.add(m.peerUserId);
    }
  } else {
    targetPeerIds = new Set(options.selectedPeerUserIds);
  }

  const startMs = options.startDate
    ? new Date(`${options.startDate}T00:00:00`).getTime()
    : null;
  const endMs = options.endDate
    ? new Date(`${options.endDate}T23:59:59.999`).getTime()
    : null;

  const filteredMessages = allMessages
    .filter((m) => {
      if (m.ownerUserId !== account.id) return false;
      if (!targetPeerIds.has(m.peerUserId)) return false;
      if (startMs !== null && m.createdAt < startMs) return false;
      if (endMs !== null && m.createdAt > endMs) return false;
      return true;
    })
    .sort((a, b) => a.createdAt - b.createdAt);

  const activePeerSet = new Set(filteredMessages.map((m) => m.peerUserId));
  const filteredContacts = allContacts.filter(
    (c) => targetPeerIds.has(c.peerUserId) && (options.scope !== 'all' || activePeerSet.has(c.peerUserId) || allContacts.length > 0)
  );

  let attachmentCount = 0;
  let estimatedBytes = 0;
  const seenFileIds = new Set<string>();

  for (const m of filteredMessages) {
    estimatedBytes += (m.text?.length || 0) + 220;
    if (m.fileId && !seenFileIds.has(m.fileId)) {
      seenFileIds.add(m.fileId);
      attachmentCount += 1;
      estimatedBytes += m.fileSize || 0;
    }
  }

  return {
    contactCount: filteredContacts.length,
    messageCount: filteredMessages.length,
    attachmentCount,
    estimatedBytes,
    contacts: filteredContacts,
    messages: filteredMessages,
  };
}

function formatDateHeading(ts: number): string {
  return new Date(ts).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  });
}

function formatMessageTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function describeMessageContent(m: ChatMessage): string {
  if (m.kind === 'text') return m.text || '';
  if (m.kind === 'voice') {
    const dur = m.durationSec !== undefined ? `${m.durationSec}s` : 'audio';
    return `[Voice Message: ${m.fileName || 'voice.webm'} (${dur})]`;
  }
  const sizeStr = m.fileSize !== undefined ? ` (${formatBytes(m.fileSize)})` : '';
  return `[Attachment (${m.kind}): ${m.fileName || 'file'}${sizeStr}]`;
}

function generateTxtContent(
  account: UserAccount,
  summary: ExportSummary,
  options: ExportOptions
): string {
  const lines: string[] = [
    '============================================================',
    'FREECONNECT — CHAT HISTORY EXPORT',
    `Account: ${account.fullName} (@${account.username})`,
    `Exported At: ${new Date().toLocaleString()}`,
    `Total Contacts: ${summary.contacts.length} | Total Messages: ${summary.messages.length}`,
  ];
  if (options.startDate || options.endDate) {
    lines.push(`Date Filter: ${options.startDate || 'Beginning'} to ${options.endDate || 'Now'}`);
  }
  lines.push('============================================================', '');

  const contactByPeer = new Map(summary.contacts.map((c) => [c.peerUserId, c]));
  const grouped = new Map<string, ChatMessage[]>();
  for (const m of summary.messages) {
    const list = grouped.get(m.peerUserId) || [];
    list.push(m);
    grouped.set(m.peerUserId, list);
  }

  for (const [peerUserId, msgs] of grouped.entries()) {
    const contact = contactByPeer.get(peerUserId);
    const contactLabel = contact
      ? `${contact.fullName} (@${contact.username})`
      : `Peer (${peerUserId})`;

    lines.push(`--- Conversation with ${contactLabel} ---`);
    let lastDay = '';
    for (const m of msgs) {
      const day = formatDateHeading(m.createdAt);
      if (day !== lastDay) {
        lines.push(`\n[Date: ${day}]`);
        lastDay = day;
      }
      const isMine = m.senderUserId === account.id;
      const directionLabel = isMine ? `Sent (${account.fullName})` : `Received (${contact?.fullName || 'Peer'})`;
      const statusPart = m.status ? ` [Status: ${m.status}]` : '';
      lines.push(`[${formatMessageTime(m.createdAt)}] ${directionLabel}${statusPart}: ${describeMessageContent(m)}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

function generatePdfBlob(
  account: UserAccount,
  summary: ExportSummary,
  options: ExportOptions
): Blob {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 44;
  const maxWidth = pageW - margin * 2;
  let y = 52;

  const ensureSpace = (needed: number) => {
    if (y + needed > pageH - 48) {
      doc.addPage();
      y = 52;
    }
  };

  // Royal Blue Header Banner
  doc.setFillColor(10, 25, 61);
  doc.rect(0, 0, pageW, 88, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text('FREECONNECT — CHAT HISTORY', margin, 36);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(165, 243, 252);
  doc.text(
    `Owner: ${account.fullName} (@${account.username})  |  Exported: ${new Date().toLocaleString()}`,
    margin,
    56
  );
  const rangeLabel =
    options.startDate || options.endDate
      ? `Date Range: ${options.startDate || 'Start'} to ${options.endDate || 'Present'}  |  `
      : '';
  doc.text(
    `${rangeLabel}Contacts: ${summary.contacts.length}  |  Messages: ${summary.messages.length}`,
    margin,
    72
  );

  y = 112;
  const contactByPeer = new Map(summary.contacts.map((c) => [c.peerUserId, c]));
  const grouped = new Map<string, ChatMessage[]>();
  for (const m of summary.messages) {
    const list = grouped.get(m.peerUserId) || [];
    list.push(m);
    grouped.set(m.peerUserId, list);
  }

  for (const [peerUserId, msgs] of grouped.entries()) {
    const contact = contactByPeer.get(peerUserId);
    const contactTitle = contact
      ? `${contact.fullName} (@${contact.username})`
      : `Peer (${peerUserId})`;

    ensureSpace(44);
    doc.setFillColor(239, 246, 255);
    doc.rect(margin, y - 14, maxWidth, 24, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(29, 78, 216);
    doc.text(contactTitle, margin + 8, y + 2);
    y += 24;

    let lastDay = '';
    for (const m of msgs) {
      const day = formatDateHeading(m.createdAt);
      if (day !== lastDay) {
        ensureSpace(24);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9);
        doc.setTextColor(100, 116, 139);
        doc.text(`— ${day} —`, margin, y);
        y += 16;
        lastDay = day;
      }

      const isMine = m.senderUserId === account.id;
      const senderLabel = isMine ? `Sent (${account.fullName})` : `Received (${contact?.fullName || 'Peer'})`;
      const headerLine = `[${formatMessageTime(m.createdAt)}] ${senderLabel} · Status: ${m.status}`;
      const bodyText = describeMessageContent(m) || ' ';
      const wrapped = doc.splitTextToSize(bodyText, maxWidth - 12) as string[];

      ensureSpace(18 + wrapped.length * 13);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(isMine ? 29 : 15, isMine ? 78 : 23, isMine ? 216 : 42);
      doc.text(headerLine, margin + 4, y);
      y += 12;

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      doc.setTextColor(30, 41, 59);
      for (const line of wrapped) {
        ensureSpace(14);
        doc.text(line, margin + 8, y);
        y += 13;
      }
      y += 6;
    }
    y += 10;
  }

  return doc.output('blob');
}

function downloadBlobLocally(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function executeChatExport(
  account: UserAccount,
  options: ExportOptions,
  onProgress: (percent: number, phase: string) => void
): Promise<ExportResult> {
  onProgress(10, 'Preparing messages...');
  const summary = await buildExportSummary(account, options);
  if (summary.messageCount === 0) {
    throw new Error('No messages match the selected contacts and date range.');
  }

  const stamp = new Date().toISOString().slice(0, 10);
  const baseName = `freeconnect-chat-export-${account.username}-${stamp}`;

  if (options.format === 'txt') {
    onProgress(65, 'Formatting TXT document...');
    const txt = generateTxtContent(account, summary, options);
    const blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
    const fileName = `${baseName}.txt`;
    onProgress(100, 'Saving locally...');
    downloadBlobLocally(blob, fileName);
    return {
      fileName,
      fileSize: blob.size,
      contactCount: summary.contactCount,
      messageCount: summary.messageCount,
      attachmentCount: summary.attachmentCount,
      encrypted: false,
      format: 'txt',
    };
  }

  if (options.format === 'pdf') {
    onProgress(65, 'Rendering PDF document...');
    const blob = generatePdfBlob(account, summary, options);
    const fileName = `${baseName}.pdf`;
    onProgress(100, 'Saving locally...');
    downloadBlobLocally(blob, fileName);
    return {
      fileName,
      fileSize: blob.size,
      contactCount: summary.contactCount,
      messageCount: summary.messageCount,
      attachmentCount: summary.attachmentCount,
      encrypted: false,
      format: 'pdf',
    };
  }

  // Gather safe sanitized metadata for JSON & ZIP
  onProgress(35, 'Packaging structured metadata...');
  const attachmentsMeta: ExportedAttachmentMeta[] = [];
  const storedFiles = new Map<string, StoredFileRecord>();

  for (const m of summary.messages) {
    if (m.fileId && !storedFiles.has(m.fileId)) {
      const rec = await getStoredFile(m.fileId);
      if (rec && rec.ownerUserId === account.id) {
        storedFiles.set(m.fileId, rec);
        const safeName = sanitizeFileName(rec.name);
        attachmentsMeta.push({
          fileId: rec.id,
          zipEntryPath: options.format === 'zip' ? `attachments/${rec.id}_${safeName}` : undefined,
          fileName: safeName,
          mimeType: rec.mimeType,
          size: rec.size,
          sha256: rec.sha256,
          direction: rec.direction,
        });
      }
    }
  }

  const payload: BackupPayloadV1 = {
    app: 'FreeConnect',
    version: 1,
    exportedAt: Date.now(),
    owner: {
      id: account.id,
      fullName: account.fullName,
      username: account.username,
    },
    dateRange:
      options.startDate || options.endDate
        ? { startDate: options.startDate, endDate: options.endDate }
        : undefined,
    contacts: summary.contacts.map((c) => ({
      peerUserId: c.peerUserId,
      fullName: c.fullName,
      username: c.username,
      preferredTransport: c.preferredTransport,
      isEmergencyContact: c.isEmergencyContact,
      pairedAt: c.pairedAt,
      lastConnectedAt: c.lastConnectedAt,
    })),
    messages: summary.messages.map((m) => ({
      id: m.id,
      peerUserId: m.peerUserId,
      senderUserId: m.senderUserId,
      kind: m.kind,
      text: m.text,
      fileId: m.fileId,
      fileName: m.fileName,
      fileMime: m.fileMime,
      fileSize: m.fileSize,
      durationSec: m.durationSec,
      encrypted: m.encrypted,
      transport: m.transport,
      status: m.status,
      createdAt: m.createdAt,
      deliveredAt: m.deliveredAt,
      readAt: m.readAt,
    })),
    attachments: attachmentsMeta,
  };

  if (options.format === 'json') {
    let outText = JSON.stringify(payload, null, 2);
    if (options.encryptBackup) {
      if (!options.passphrase || options.passphrase.length < 6) {
        throw new Error('Backup encryption passphrase must be at least 6 characters.');
      }
      onProgress(70, 'Encrypting backup...');
      const buf = new TextEncoder().encode(outText).buffer as ArrayBuffer;
      const env = await encryptBackupBytes(buf, options.passphrase);
      outText = JSON.stringify(env, null, 2);
    } else {
      onProgress(75, 'Finalizing JSON...');
    }
    const blob = new Blob([outText], { type: 'application/json;charset=utf-8' });
    const fileName = `${baseName}${options.encryptBackup ? '.encrypted' : ''}.json`;
    onProgress(100, 'Saving locally...');
    downloadBlobLocally(blob, fileName);
    return {
      fileName,
      fileSize: blob.size,
      contactCount: summary.contactCount,
      messageCount: summary.messageCount,
      attachmentCount: attachmentsMeta.length,
      encrypted: options.encryptBackup,
      format: 'json',
    };
  }

  // ZIP export
  const zip = new JSZip();
  if (options.encryptBackup) {
    if (!options.passphrase || options.passphrase.length < 6) {
      throw new Error('Backup encryption passphrase must be at least 6 characters.');
    }
    onProgress(55, 'Encrypting chat archive...');
    const jsonBytes = new TextEncoder().encode(JSON.stringify(payload)).buffer as ArrayBuffer;
    const env = await encryptBackupBytes(jsonBytes, options.passphrase);
    zip.file('backup.encrypted.json', JSON.stringify(env, null, 2));

    let idx = 0;
    for (const meta of attachmentsMeta) {
      const rec = storedFiles.get(meta.fileId);
      if (rec && meta.zipEntryPath) {
        const raw = await rec.blob.arrayBuffer();
        const encFile = await encryptBackupBytes(raw, options.passphrase);
        zip.file(`${meta.zipEntryPath}.enc.json`, JSON.stringify(encFile));
      }
      idx += 1;
      onProgress(55 + Math.round((idx / Math.max(1, attachmentsMeta.length)) * 30), 'Encrypting attachments...');
    }
  } else {
    zip.file('backup.json', JSON.stringify(payload, null, 2));
    zip.file('history.txt', generateTxtContent(account, summary, options));
    let idx = 0;
    for (const meta of attachmentsMeta) {
      const rec = storedFiles.get(meta.fileId);
      if (rec && meta.zipEntryPath) {
        zip.file(meta.zipEntryPath, rec.blob);
      }
      idx += 1;
      onProgress(45 + Math.round((idx / Math.max(1, attachmentsMeta.length)) * 40), 'Packaging attachments...');
    }
  }

  onProgress(90, 'Compressing ZIP archive...');
  const zipBlob = await zip.generateAsync({ type: 'blob' });
  const fileName = `${baseName}${options.encryptBackup ? '.encrypted' : ''}.zip`;
  onProgress(100, 'Saving locally...');
  downloadBlobLocally(zipBlob, fileName);

  return {
    fileName,
    fileSize: zipBlob.size,
    contactCount: summary.contactCount,
    messageCount: summary.messageCount,
    attachmentCount: attachmentsMeta.length,
    encrypted: options.encryptBackup,
    format: 'zip',
  };
}

function validateBackupPayload(raw: unknown): BackupPayloadV1 {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid backup structure.');
  }
  const obj = raw as Record<string, unknown>;
  if (obj.app !== 'FreeConnect' || obj.version !== 1) {
    throw new Error('Unsupported or unrecognized FreeConnect backup file.');
  }
  if (!Array.isArray(obj.contacts) || !Array.isArray(obj.messages)) {
    throw new Error('Backup is missing required contacts or messages arrays.');
  }
  return raw as BackupPayloadV1;
}

export async function inspectBackupFile(
  account: UserAccount,
  file: File,
  passphrase?: string
): Promise<InspectedImportBackup> {
  if (file.size > 150 * 1024 * 1024) {
    throw new Error('Backup file exceeds 150 MB safety limit.');
  }

  const lowerName = file.name.toLowerCase();
  const isZip = lowerName.endsWith('.zip') || file.type === 'application/zip';
  const isJson = lowerName.endsWith('.json') || file.type === 'application/json';
  if (!isZip && !isJson) {
    throw new Error('Only FreeConnect .json or .zip backup files are supported.');
  }

  const attachmentBlobs = new Map<string, { blob: Blob; meta: ExportedAttachmentMeta }>();
  const rejectedUnsafeFiles: string[] = [];
  let payload: BackupPayloadV1 | undefined;
  let wasEncrypted = false;
  let rawEnvelope: EncryptedEnvelopeV1 | undefined;
  let rawZip: JSZip | undefined;

  if (isJson) {
    const text = await file.text();
    const parsed = JSON.parse(text) as Record<string, unknown>;
    if (parsed.encrypted === true && parsed.format === 'freeconnect-encrypted-backup-v1') {
      wasEncrypted = true;
      rawEnvelope = parsed as unknown as EncryptedEnvelopeV1;
      if (!passphrase) {
        return {
          sourceName: file.name,
          sourceType: 'json',
          wasEncrypted: true,
          needsPassphrase: true,
          rawEnvelope,
          attachmentBlobs,
          existingOverlapCount: 0,
          newMessageCount: 0,
          matchingConversationCount: 0,
          rejectedUnsafeFiles,
        };
      }
      const decryptedBuf = await decryptBackupBytes(rawEnvelope, passphrase);
      payload = validateBackupPayload(JSON.parse(new TextDecoder().decode(decryptedBuf)));
    } else {
      payload = validateBackupPayload(parsed);
    }
  } else {
    rawZip = await JSZip.loadAsync(file);
    const encEntry = rawZip.file('backup.encrypted.json');
    const plainEntry = rawZip.file('backup.json');

    if (encEntry) {
      wasEncrypted = true;
      const env = JSON.parse(await encEntry.async('string')) as EncryptedEnvelopeV1;
      if (!passphrase) {
        return {
          sourceName: file.name,
          sourceType: 'zip',
          wasEncrypted: true,
          needsPassphrase: true,
          rawZip,
          attachmentBlobs,
          existingOverlapCount: 0,
          newMessageCount: 0,
          matchingConversationCount: 0,
          rejectedUnsafeFiles,
        };
      }
      const decryptedBuf = await decryptBackupBytes(env, passphrase);
      payload = validateBackupPayload(JSON.parse(new TextDecoder().decode(decryptedBuf)));

      for (const meta of payload.attachments || []) {
        if (!meta.zipEntryPath) continue;
        if (meta.zipEntryPath.includes('..') || !meta.zipEntryPath.startsWith('attachments/')) {
          rejectedUnsafeFiles.push(meta.fileName);
          continue;
        }
        const safeName = sanitizeFileName(meta.fileName);
        if (!isSafeAttachmentNameAndMime(safeName, meta.mimeType)) {
          rejectedUnsafeFiles.push(safeName);
          continue;
        }
        const entry = rawZip.file(`${meta.zipEntryPath}.enc.json`);
        if (entry) {
          const fileEnv = JSON.parse(await entry.async('string')) as EncryptedEnvelopeV1;
          const fileBuf = await decryptBackupBytes(fileEnv, passphrase);
          const blob = new Blob([fileBuf], { type: meta.mimeType || 'application/octet-stream' });
          attachmentBlobs.set(meta.fileId, { blob, meta: { ...meta, fileName: safeName } });
        }
      }
    } else if (plainEntry) {
      payload = validateBackupPayload(JSON.parse(await plainEntry.async('string')));
      for (const meta of payload.attachments || []) {
        if (!meta.zipEntryPath) continue;
        // Prevent path traversal inside zip paths
        if (meta.zipEntryPath.includes('..') || !meta.zipEntryPath.startsWith('attachments/')) {
          rejectedUnsafeFiles.push(meta.fileName);
          continue;
        }
        const safeName = sanitizeFileName(meta.fileName);
        if (!isSafeAttachmentNameAndMime(safeName, meta.mimeType)) {
          rejectedUnsafeFiles.push(safeName);
          continue;
        }
        const entry = rawZip.file(meta.zipEntryPath);
        if (entry) {
          const ab = await entry.async('arraybuffer');
          const blob = new Blob([ab], { type: meta.mimeType || 'application/octet-stream' });
          attachmentBlobs.set(meta.fileId, { blob, meta: { ...meta, fileName: safeName } });
        }
      }
    } else {
      throw new Error('ZIP archive does not contain a FreeConnect backup.json manifest.');
    }
  }

  // Analyze overlap with existing conversations
  const existingMsgs = await listAllUserMessages(account.id);
  const existingMsgIds = new Set(existingMsgs.map((m) => m.id));
  const existingPeers = new Set(existingMsgs.map((m) => m.peerUserId));

  let existingOverlapCount = 0;
  let newMessageCount = 0;
  const importedPeers = new Set<string>();

  for (const m of payload.messages) {
    importedPeers.add(m.peerUserId);
    if (existingMsgIds.has(m.id)) existingOverlapCount += 1;
    else newMessageCount += 1;
  }

  let matchingConversationCount = 0;
  for (const peer of importedPeers) {
    if (existingPeers.has(peer)) matchingConversationCount += 1;
  }

  return {
    sourceName: file.name,
    sourceType: isZip ? 'zip' : 'json',
    wasEncrypted,
    needsPassphrase: false,
    payload,
    attachmentBlobs,
    existingOverlapCount,
    newMessageCount,
    matchingConversationCount,
    rejectedUnsafeFiles,
  };
}

export async function applyChatBackupImport(
  account: UserAccount,
  inspected: InspectedImportBackup,
  mode: 'merge' | 'overwrite'
): Promise<{ importedMessages: number; importedAttachments: number; importedContacts: number }> {
  if (!inspected.payload) {
    throw new Error('Backup has not been decrypted or validated.');
  }
  const payload = inspected.payload;
  const backupOwnerId = payload.owner?.id;

  const existingContacts = await listContacts(account.id);
  const existingContactPeers = new Set(existingContacts.map((c) => c.peerUserId));
  let importedContacts = 0;

  for (const c of payload.contacts) {
    if (!c.peerUserId || !c.username || !c.fullName) continue;
    const contactId = `${account.id}::${c.peerUserId}`;
    if (!existingContactPeers.has(c.peerUserId) || mode === 'overwrite') {
      const record: ContactRecord = {
        id: contactId,
        ownerUserId: account.id,
        peerUserId: String(c.peerUserId),
        fullName: String(c.fullName).slice(0, 100),
        username: String(c.username).slice(0, 50),
        preferredTransport: c.preferredTransport || 'webrtc',
        isEmergencyContact: !!c.isEmergencyContact,
        pairedAt: Number(c.pairedAt) || Date.now(),
        lastConnectedAt: Number(c.lastConnectedAt) || Date.now(),
      };
      await dbPut('contacts', record);
      importedContacts += 1;
    }
  }

  if (mode === 'overwrite') {
    const importedPeerSet = new Set(payload.messages.map((m) => m.peerUserId));
    const currentMsgs = await dbGetByIndex<ChatMessage>('messages', 'ownerUserId', account.id);
    for (const oldMsg of currentMsgs) {
      if (importedPeerSet.has(oldMsg.peerUserId)) {
        await dbDelete('messages', oldMsg.id);
      }
    }
  }

  // Restore validated attachment blobs
  let importedAttachments = 0;
  const restoredFileIdMap = new Map<string, string>();
  for (const [origFileId, item] of inspected.attachmentBlobs.entries()) {
    const actualSha = await sha256Hex(await item.blob.arrayBuffer());
    if (item.meta.sha256 && actualSha !== item.meta.sha256) {
      continue;
    }
    const newFileId = generateSecureId();
    const rec: StoredFileRecord = {
      id: newFileId,
      ownerUserId: account.id,
      direction: item.meta.direction === 'sent' ? 'sent' : 'received',
      category: inferFileCategory(item.meta.mimeType, item.meta.direction),
      name: sanitizeFileName(item.meta.fileName),
      mimeType: item.meta.mimeType || 'application/octet-stream',
      size: item.blob.size,
      sha256: actualSha,
      blob: item.blob,
      createdAt: Date.now(),
      savedToDownloads: false,
    };
    await dbPut('files', rec);
    restoredFileIdMap.set(origFileId, newFileId);
    importedAttachments += 1;
  }

  const existingMsgs = await listAllUserMessages(account.id);
  const existingMsgIds = new Set(existingMsgs.map((m) => m.id));
  let importedMessages = 0;

  for (const m of payload.messages) {
    if (!m.id || !m.peerUserId) continue;
    if (mode === 'merge' && existingMsgIds.has(m.id)) continue;

    const mappedSender = m.senderUserId === backupOwnerId ? account.id : String(m.senderUserId);
    const msgRecord: ChatMessage = {
      id: String(m.id),
      ownerUserId: account.id,
      contactId: `${account.id}::${m.peerUserId}`,
      peerUserId: String(m.peerUserId),
      senderUserId: mappedSender,
      kind: m.kind || 'text',
      text: typeof m.text === 'string' ? m.text : undefined,
      fileId: m.fileId ? (restoredFileIdMap.get(m.fileId) ?? m.fileId) : undefined,
      fileName: m.fileName ? sanitizeFileName(m.fileName) : undefined,
      fileMime: m.fileMime,
      fileSize: m.fileSize,
      durationSec: m.durationSec,
      encrypted: !!m.encrypted,
      transport: m.transport,
      status: m.status || 'delivered',
      createdAt: Number(m.createdAt) || Date.now(),
      deliveredAt: m.deliveredAt,
      readAt: m.readAt,
    };
    await dbPut('messages', msgRecord);
    importedMessages += 1;
  }

  return { importedMessages, importedAttachments, importedContacts };
}
