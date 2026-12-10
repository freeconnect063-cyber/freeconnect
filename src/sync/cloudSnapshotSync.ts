import { listContacts } from '../contacts/contactStore';
import { listAllUserMessages } from '../messaging/messageStore';
import { generateSalt, generateSecureId, sha256Hex } from '../security/crypto';
import { dbDelete, dbGetByIndex, dbPut } from '../storage/db';
import { getStoredFile, inferFileCategory } from '../storage/fileManager';
import type { ChatMessage, ContactRecord, StoredFileRecord, UserAccount } from '../types';

export interface EncryptedCloudEnvelope {
  app: 'FreeConnect';
  format: 'freeconnect-e2e-cloud-snapshot-v1';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
  snapshotSha256: string;
  contactCount: number;
  messageCount: number;
  attachmentCount: number;
  sourceDeviceId: string;
  sourceDeviceName: string;
  createdAt: number;
}

export interface SnapshotAttachmentPayload {
  fileId: string;
  fileName: string;
  mimeType: string;
  size: number;
  sha256: string;
  direction: 'sent' | 'received';
  dataBase64: string;
}

export interface CloudSnapshotPayloadV1 {
  app: 'FreeConnect';
  snapshotVersion: 1;
  createdAt: number;
  sourceDeviceId: string;
  sourceDeviceName: string;
  owner: {
    id: string;
    fullName: string;
    username: string;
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
  attachments: SnapshotAttachmentPayload[];
}

export interface InspectedCloudSnapshot {
  envelope: EncryptedCloudEnvelope;
  payload: CloudSnapshotPayloadV1;
  newMessageCount: number;
  existingOverlapCount: number;
  matchingConversationCount: number;
  newContactCount: number;
  safeAttachments: SnapshotAttachmentPayload[];
  rejectedUnsafeFiles: string[];
}

export interface OnlineSyncDevice {
  deviceId: string;
  deviceName: string;
  publicKeyJwk: JsonWebKey | null;
  connectedAt: number;
  rtcState: 'idle' | 'connecting' | 'open' | 'failed';
}

export interface CloudSnapshotMeta {
  version: number;
  updatedAt: number;
  snapshotSha256: string;
  contactCount: number;
  messageCount: number;
  attachmentCount: number;
  sourceDeviceId: string;
  sourceDeviceName: string;
}

export interface SyncProgressState {
  active: boolean;
  percent: number;
  phase: string;
  peerDeviceName?: string;
}

export interface LastSyncRecord {
  syncedAt: number;
  transport: 'webrtc-p2p' | 'cloud-vault';
  direction: 'pushed' | 'received';
  peerDeviceName?: string;
  messageCount: number;
  contactCount: number;
  attachmentCount: number;
  snapshotSha256: string;
}

const SNAPSHOT_KDF_ITERATIONS = 120000;
const RTC_CHUNK_CHARS = 16 * 1024;
const MAX_SINGLE_ATTACHMENT_BYTES = 1.5 * 1024 * 1024;
const MAX_TOTAL_ATTACHMENT_BYTES = 5.5 * 1024 * 1024;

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
  return base.replace(/[\x00-\x1f<>:"|?*]/g, '_').slice(0, 160) || 'attachment';
}

function isSafeAttachment(fileName: string, mimeType: string): boolean {
  const ext = fileName.split('.').pop()?.toLowerCase() || '';
  if (BLOCKED_EXTENSIONS.has(ext)) return false;
  const lower = mimeType.toLowerCase();
  if (
    lower.includes('javascript') ||
    lower.includes('ecmascript') ||
    lower.includes('text/html') ||
    lower.includes('image/svg+xml') ||
    lower.includes('x-msdownload') ||
    lower.includes('x-sh')
  ) {
    return false;
  }
  return true;
}

export function generateStrongSyncPassphrase(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  let raw = '';
  for (let i = 0; i < bytes.length; i++) {
    raw += alphabet[bytes[i] % alphabet.length];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}-${raw.slice(16, 20)}`;
}

export function getOrCreateSyncDeviceId(userId: string): string {
  const key = `fc_sync_device_id_${userId}`;
  const existing = localStorage.getItem(key);
  if (existing && /^[a-zA-Z0-9_-]{8,64}$/.test(existing)) {
    return existing;
  }
  const created = `dev_${generateSecureId().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24)}`;
  localStorage.setItem(key, created);
  return created;
}

export function getStoredLastSync(userId: string): LastSyncRecord | null {
  try {
    const raw = localStorage.getItem(`fc_last_sync_${userId}`);
    if (!raw) return null;
    return JSON.parse(raw) as LastSyncRecord;
  } catch {
    return null;
  }
}

function saveLastSync(userId: string, rec: LastSyncRecord) {
  try {
    localStorage.setItem(`fc_last_sync_${userId}`, JSON.stringify(rec));
  } catch {
    // Ignore storage quota errors
  }
}

export async function deriveVaultCredentials(passphrase: string): Promise<{
  vaultId: string;
  authToken: string;
}> {
  const clean = passphrase.trim();
  const [vaultId, authToken] = await Promise.all([
    sha256Hex(`freeconnect:sync:vault-id:v1:${clean}`),
    sha256Hex(`freeconnect:sync:auth-token:v1:${clean}`),
  ]);
  return { vaultId, authToken };
}

async function deriveSnapshotAesKey(passphrase: string, saltBase64: string): Promise<CryptoKey> {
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
      iterations: SNAPSHOT_KDF_ITERATIONS,
      hash: 'SHA-256',
    },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function buildEncryptedSnapshot(
  account: UserAccount,
  passphrase: string,
  sourceDeviceId: string,
  sourceDeviceName: string,
  includeAttachments = true
): Promise<EncryptedCloudEnvelope> {
  if (passphrase.trim().length < 8) {
    throw new Error('E2E sync passphrase must be at least 8 characters.');
  }

  const [contacts, messages] = await Promise.all([
    listContacts(account.id),
    listAllUserMessages(account.id),
  ]);

  const attachments: SnapshotAttachmentPayload[] = [];
  if (includeAttachments) {
    let totalBytes = 0;
    const seenIds = new Set<string>();
    for (const m of messages) {
      if (!m.fileId || seenIds.has(m.fileId)) continue;
      seenIds.add(m.fileId);
      const rec = await getStoredFile(m.fileId);
      if (!rec || rec.ownerUserId !== account.id) continue;
      if (
        rec.size > MAX_SINGLE_ATTACHMENT_BYTES ||
        totalBytes + rec.size > MAX_TOTAL_ATTACHMENT_BYTES
      ) {
        continue;
      }
      const safeName = sanitizeFileName(rec.name);
      if (!isSafeAttachment(safeName, rec.mimeType)) continue;
      const ab = await rec.blob.arrayBuffer();
      attachments.push({
        fileId: rec.id,
        fileName: safeName,
        mimeType: rec.mimeType,
        size: rec.size,
        sha256: rec.sha256,
        direction: rec.direction,
        dataBase64: bufferToBase64(ab),
      });
      totalBytes += rec.size;
    }
  }

  // Strictly omit passwords, hashes, salts, OTPs, session tokens, and private ECDH keys
  const payload: CloudSnapshotPayloadV1 = {
    app: 'FreeConnect',
    snapshotVersion: 1,
    createdAt: Date.now(),
    sourceDeviceId,
    sourceDeviceName,
    owner: {
      id: account.id,
      fullName: account.fullName,
      username: account.username,
    },
    contacts: contacts.map((c) => ({
      peerUserId: c.peerUserId,
      fullName: c.fullName,
      username: c.username,
      preferredTransport: c.preferredTransport,
      isEmergencyContact: c.isEmergencyContact,
      pairedAt: c.pairedAt,
      lastConnectedAt: c.lastConnectedAt,
    })),
    messages: messages.map((m) => ({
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
    attachments,
  };

  const json = JSON.stringify(payload);
  const snapshotSha256 = await sha256Hex(json);
  const salt = generateSalt(16);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const key = await deriveSnapshotAesKey(passphrase.trim(), salt);
  const encryptedBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    key,
    new TextEncoder().encode(json)
  );

  return {
    app: 'FreeConnect',
    format: 'freeconnect-e2e-cloud-snapshot-v1',
    kdf: 'PBKDF2-SHA256',
    iterations: SNAPSHOT_KDF_ITERATIONS,
    salt,
    iv: bufferToBase64(iv),
    ciphertext: bufferToBase64(encryptedBuf),
    snapshotSha256,
    contactCount: contacts.length,
    messageCount: messages.length,
    attachmentCount: attachments.length,
    sourceDeviceId,
    sourceDeviceName,
    createdAt: payload.createdAt,
  };
}

export async function decryptAndInspectSnapshot(
  account: UserAccount,
  envelope: EncryptedCloudEnvelope,
  passphrase: string
): Promise<InspectedCloudSnapshot> {
  if (
    !envelope ||
    envelope.app !== 'FreeConnect' ||
    envelope.format !== 'freeconnect-e2e-cloud-snapshot-v1'
  ) {
    throw new Error('Unsupported encrypted cloud snapshot format.');
  }

  let decryptedText: string;
  try {
    const key = await deriveSnapshotAesKey(passphrase.trim(), envelope.salt);
    const iv = base64ToUint8Array(envelope.iv);
    const cipherBytes = base64ToUint8Array(envelope.ciphertext);
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
      key,
      cipherBytes.buffer as ArrayBuffer
    );
    decryptedText = new TextDecoder().decode(plainBuf);
  } catch {
    throw new Error('Decryption failed. Verify your E2E sync passphrase matches the sender.');
  }

  const actualHash = await sha256Hex(decryptedText);
  if (actualHash !== envelope.snapshotSha256) {
    throw new Error('Snapshot SHA-256 integrity verification failed.');
  }

  const parsed = JSON.parse(decryptedText) as CloudSnapshotPayloadV1;
  if (
    !parsed ||
    parsed.app !== 'FreeConnect' ||
    parsed.snapshotVersion !== 1 ||
    !Array.isArray(parsed.contacts) ||
    !Array.isArray(parsed.messages)
  ) {
    throw new Error('Invalid decrypted snapshot structure.');
  }

  const safeAttachments: SnapshotAttachmentPayload[] = [];
  const rejectedUnsafeFiles: string[] = [];
  for (const att of parsed.attachments || []) {
    const cleanName = sanitizeFileName(att.fileName || 'attachment');
    if (!isSafeAttachment(cleanName, att.mimeType || 'application/octet-stream')) {
      rejectedUnsafeFiles.push(cleanName);
      continue;
    }
    safeAttachments.push({ ...att, fileName: cleanName });
  }

  const [existingMsgs, existingContacts] = await Promise.all([
    listAllUserMessages(account.id),
    listContacts(account.id),
  ]);
  const existingMsgIds = new Set(existingMsgs.map((m) => m.id));
  const existingPeers = new Set(existingMsgs.map((m) => m.peerUserId));
  const existingContactPeers = new Set(existingContacts.map((c) => c.peerUserId));

  let existingOverlapCount = 0;
  let newMessageCount = 0;
  const incomingPeers = new Set<string>();

  for (const m of parsed.messages) {
    incomingPeers.add(m.peerUserId);
    if (existingMsgIds.has(m.id)) existingOverlapCount += 1;
    else newMessageCount += 1;
  }

  let matchingConversationCount = 0;
  for (const p of incomingPeers) {
    if (existingPeers.has(p)) matchingConversationCount += 1;
  }

  let newContactCount = 0;
  for (const c of parsed.contacts) {
    if (!existingContactPeers.has(c.peerUserId)) newContactCount += 1;
  }

  return {
    envelope,
    payload: parsed,
    newMessageCount,
    existingOverlapCount,
    matchingConversationCount,
    newContactCount,
    safeAttachments,
    rejectedUnsafeFiles,
  };
}

export async function applyDecryptedSnapshot(
  account: UserAccount,
  inspected: InspectedCloudSnapshot,
  mode: 'merge' | 'overwrite'
): Promise<{ importedMessages: number; importedContacts: number; importedAttachments: number }> {
  const { payload, safeAttachments } = inspected;
  const sourceOwnerId = payload.owner?.id;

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
    const incomingPeerSet = new Set(payload.messages.map((m) => m.peerUserId));
    const currentMsgs = await dbGetByIndex<ChatMessage>('messages', 'ownerUserId', account.id);
    for (const oldMsg of currentMsgs) {
      if (incomingPeerSet.has(oldMsg.peerUserId)) {
        await dbDelete('messages', oldMsg.id);
      }
    }
  }

  let importedAttachments = 0;
  const restoredFileMap = new Map<string, string>();
  for (const att of safeAttachments) {
    try {
      const rawBytes = base64ToUint8Array(att.dataBase64);
      const actualSha = await sha256Hex(rawBytes.buffer as ArrayBuffer);
      if (att.sha256 && actualSha !== att.sha256) continue;
      const newFileId = generateSecureId();
      const blob = new Blob([rawBytes.buffer as ArrayBuffer], {
        type: att.mimeType || 'application/octet-stream',
      });
      const rec: StoredFileRecord = {
        id: newFileId,
        ownerUserId: account.id,
        direction: att.direction === 'sent' ? 'sent' : 'received',
        category: inferFileCategory(att.mimeType, att.direction),
        name: sanitizeFileName(att.fileName),
        mimeType: att.mimeType || 'application/octet-stream',
        size: blob.size,
        sha256: actualSha,
        blob,
        createdAt: Date.now(),
        savedToDownloads: false,
      };
      await dbPut('files', rec);
      restoredFileMap.set(att.fileId, newFileId);
      importedAttachments += 1;
    } catch {
      // Skip malformed attachment entry
    }
  }

  const existingMsgs = await listAllUserMessages(account.id);
  const existingMsgIds = new Set(existingMsgs.map((m) => m.id));
  let importedMessages = 0;

  for (const m of payload.messages) {
    if (!m.id || !m.peerUserId) continue;
    if (mode === 'merge' && existingMsgIds.has(m.id)) continue;

    const mappedSender = m.senderUserId === sourceOwnerId ? account.id : String(m.senderUserId);
    const msgRecord: ChatMessage = {
      id: String(m.id),
      ownerUserId: account.id,
      contactId: `${account.id}::${m.peerUserId}`,
      peerUserId: String(m.peerUserId),
      senderUserId: mappedSender,
      kind: m.kind || 'text',
      text: typeof m.text === 'string' ? m.text : undefined,
      fileId: m.fileId ? (restoredFileMap.get(m.fileId) ?? m.fileId) : undefined,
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

  return { importedMessages, importedContacts, importedAttachments };
}

type RtcWireFrame =
  | {
      kind: 'snapshot_start';
      transferId: string;
      totalChunks: number;
      totalChars: number;
      sha256: string;
      senderDeviceName: string;
    }
  | {
      kind: 'snapshot_chunk';
      transferId: string;
      index: number;
      data: string;
    }
  | {
      kind: 'snapshot_end';
      transferId: string;
    }
  | {
      kind: 'snapshot_ack';
      transferId: string;
      importedMessages: number;
      importedContacts: number;
      importedAttachments: number;
      snapshotSha256: string;
    };

interface CloudSyncListeners {
  onStateChanged?: () => void;
  onProgress?: (progress: SyncProgressState) => void;
  onSyncCompleted?: (record: LastSyncRecord) => void;
  onError?: (message: string) => void;
}

class CloudSnapshotSyncManager {
  private account: UserAccount | null = null;
  private passphrase = '';
  private vaultId = '';
  private authToken = '';
  private deviceId = '';
  private deviceName = '';
  private autoSyncWhenBothOnline = true;
  private saveCloudCheckpoint = true;

  private ws: WebSocket | null = null;
  private wsConnected = false;
  private onlineDevices: OnlineSyncDevice[] = [];
  private cloudMeta: CloudSnapshotMeta | null = null;
  private lastSync: LastSyncRecord | null = null;

  private rtcPeers = new Map<
    string,
    {
      pc: RTCPeerConnection;
      dc: RTCDataChannel | null;
      pendingIce: RTCIceCandidateInit[];
      readyResolvers: Array<() => void>;
    }
  >();
  private incomingBuffers = new Map<
    string,
    {
      fromDeviceId: string;
      fromDeviceName: string;
      totalChunks: number;
      sha256: string;
      chunks: string[];
      receivedCount: number;
    }
  >();
  private ackWaiters = new Map<string, (ack: { importedMessages: number }) => void>();
  private autoSyncedPeers = new Set<string>();
  private listeners = new Set<CloudSyncListeners>();

  subscribe(listener: CloudSyncListeners): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitState() {
    for (const l of this.listeners) l.onStateChanged?.();
  }

  private emitProgress(progress: SyncProgressState) {
    for (const l of this.listeners) l.onProgress?.(progress);
  }

  private emitCompleted(record: LastSyncRecord) {
    for (const l of this.listeners) l.onSyncCompleted?.(record);
  }

  private emitError(message: string) {
    for (const l of this.listeners) l.onError?.(message);
  }

  getStatus() {
    return {
      vaultActive: !!this.vaultId && !!this.passphrase,
      wsConnected: this.wsConnected,
      deviceId: this.deviceId,
      deviceName: this.deviceName,
      vaultIdShort: this.vaultId ? `${this.vaultId.slice(0, 8)}…${this.vaultId.slice(-6)}` : '',
      onlineDevices: this.onlineDevices.filter((d) => d.deviceId !== this.deviceId),
      allOnlineCount: this.onlineDevices.length,
      cloudMeta: this.cloudMeta,
      lastSync: this.lastSync,
      autoSyncWhenBothOnline: this.autoSyncWhenBothOnline,
      saveCloudCheckpoint: this.saveCloudCheckpoint,
    };
  }

  setPreferences(opts: { autoSyncWhenBothOnline?: boolean; saveCloudCheckpoint?: boolean }) {
    if (typeof opts.autoSyncWhenBothOnline === 'boolean') {
      this.autoSyncWhenBothOnline = opts.autoSyncWhenBothOnline;
    }
    if (typeof opts.saveCloudCheckpoint === 'boolean') {
      this.saveCloudCheckpoint = opts.saveCloudCheckpoint;
    }
    this.emitState();
  }

  async connectVault(
    account: UserAccount,
    passphrase: string,
    opts?: { autoSyncWhenBothOnline?: boolean; saveCloudCheckpoint?: boolean }
  ): Promise<void> {
    if (passphrase.trim().length < 8) {
      throw new Error('E2E sync passphrase must be at least 8 characters.');
    }
    this.disconnectVault();

    this.account = account;
    this.passphrase = passphrase.trim();
    const creds = await deriveVaultCredentials(this.passphrase);
    this.vaultId = creds.vaultId;
    this.authToken = creds.authToken;
    this.deviceId = getOrCreateSyncDeviceId(account.id);
    this.deviceName = `${account.fullName} · ${this.detectPlatformLabel()}`;
    this.lastSync = getStoredLastSync(account.id);
    if (typeof opts?.autoSyncWhenBothOnline === 'boolean') {
      this.autoSyncWhenBothOnline = opts.autoSyncWhenBothOnline;
    }
    if (typeof opts?.saveCloudCheckpoint === 'boolean') {
      this.saveCloudCheckpoint = opts.saveCloudCheckpoint;
    }

    if (!navigator.onLine) {
      this.emitError('Device is offline. Connect to the internet to join online WebRTC cloud sync.');
      this.emitState();
      return;
    }

    const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${wsProto}//${window.location.host}/ws/cloud-sync`;

    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      this.ws = ws;
      let settled = false;

      ws.onopen = () => {
        this.wsConnected = true;
        ws.send(
          JSON.stringify({
            type: 'join',
            vaultId: this.vaultId,
            authToken: this.authToken,
            deviceId: this.deviceId,
            deviceName: this.deviceName,
            publicKeyJwk: account.ecdhPublicKeyJwk,
          })
        );
        this.emitState();
        if (!settled) {
          settled = true;
          resolve();
        }
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data)) as Record<string, unknown>;
          void this.handleWsMessage(msg);
        } catch {
          // Ignore malformed WS message
        }
      };

      ws.onerror = () => {
        this.wsConnected = false;
        this.emitState();
        if (!settled) {
          settled = true;
          reject(new Error('Could not reach cloud signaling server.'));
        }
      };

      ws.onclose = () => {
        this.wsConnected = false;
        this.onlineDevices = [];
        this.emitState();
      };
    });
  }

  disconnectVault() {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    for (const peer of this.rtcPeers.values()) {
      peer.dc?.close();
      peer.pc.close();
    }
    this.rtcPeers.clear();
    this.incomingBuffers.clear();
    this.ackWaiters.clear();
    this.autoSyncedPeers.clear();
    this.wsConnected = false;
    this.onlineDevices = [];
    this.cloudMeta = null;
    this.vaultId = '';
    this.authToken = '';
    this.passphrase = '';
    this.account = null;
    this.emitState();
  }

  private detectPlatformLabel(): string {
    const ua = navigator.userAgent;
    if (/iPhone|iPad/i.test(ua)) return 'iOS';
    if (/Android/i.test(ua)) return 'Android';
    if (/Mac/i.test(ua)) return 'macOS';
    if (/Win/i.test(ua)) return 'Windows';
    return 'Browser';
  }

  private async handleWsMessage(msg: Record<string, unknown>) {
    if (msg.type === 'error') {
      this.emitError(String(msg.message || 'Cloud sync signaling error.'));
      return;
    }

    if (msg.type === 'room_state') {
      const devices = Array.isArray(msg.devices) ? msg.devices : [];
      this.onlineDevices = devices.map((d) => {
        const dev = d as Record<string, unknown>;
        const id = String(dev.deviceId || '');
        const existingRtc = this.rtcPeers.get(id);
        let rtcState: OnlineSyncDevice['rtcState'] = 'idle';
        if (existingRtc?.dc?.readyState === 'open') rtcState = 'open';
        else if (existingRtc) rtcState = 'connecting';
        return {
          deviceId: id,
          deviceName: String(dev.deviceName || 'FreeConnect Device'),
          publicKeyJwk: (dev.publicKeyJwk as JsonWebKey) || null,
          connectedAt: Number(dev.connectedAt) || Date.now(),
          rtcState,
        };
      });
      this.cloudMeta = (msg.snapshotMeta as CloudSnapshotMeta | null) || null;
      this.emitState();

      // Auto-sync when both devices are online (lower deviceId initiates deterministically)
      if (this.autoSyncWhenBothOnline && this.account) {
        for (const remote of this.onlineDevices) {
          if (remote.deviceId === this.deviceId) continue;
          if (!this.autoSyncedPeers.has(remote.deviceId) && this.deviceId < remote.deviceId) {
            this.autoSyncedPeers.add(remote.deviceId);
            void this.syncWithOnlinePeerViaWebRTC(remote.deviceId).catch(() => {
              this.autoSyncedPeers.delete(remote.deviceId);
            });
          }
        }
      }
      return;
    }

    if (msg.type === 'signal') {
      const fromDeviceId = String(msg.fromDeviceId || '');
      const fromDeviceName = String(msg.fromDeviceName || 'Online Peer');
      const signalType = String(msg.signalType || '');
      const payload = msg.payload as Record<string, unknown> | null;
      if (!fromDeviceId || !payload) return;

      if (signalType === 'offer') {
        await this.handleIncomingOffer(fromDeviceId, fromDeviceName, payload);
      } else if (signalType === 'answer') {
        await this.handleIncomingAnswer(fromDeviceId, payload);
      } else if (signalType === 'ice') {
        await this.handleIncomingIce(fromDeviceId, payload);
      }
    }
  }

  private createPeerConnection(targetDeviceId: string, targetDeviceName: string) {
    const existing = this.rtcPeers.get(targetDeviceId);
    if (existing) {
      existing.dc?.close();
      existing.pc.close();
    }

    const pc = new RTCPeerConnection({
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
      ],
    });

    const entry = {
      pc,
      dc: null as RTCDataChannel | null,
      pendingIce: [] as RTCIceCandidateInit[],
      readyResolvers: [] as Array<() => void>,
    };
    this.rtcPeers.set(targetDeviceId, entry);

    pc.onicecandidate = (ev) => {
      if (ev.candidate && this.ws?.readyState === WebSocket.OPEN) {
        this.ws.send(
          JSON.stringify({
            type: 'signal',
            targetDeviceId,
            signalType: 'ice',
            payload: ev.candidate.toJSON(),
          })
        );
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this.updateDeviceRtcState(targetDeviceId, 'failed');
      }
    };

    pc.ondatachannel = (ev) => {
      this.wireDataChannel(targetDeviceId, targetDeviceName, entry, ev.channel);
    };

    return entry;
  }

  private wireDataChannel(
    remoteDeviceId: string,
    remoteDeviceName: string,
    entry: {
      pc: RTCPeerConnection;
      dc: RTCDataChannel | null;
      readyResolvers: Array<() => void>;
    },
    dc: RTCDataChannel
  ) {
    entry.dc = dc;
    dc.onopen = () => {
      this.updateDeviceRtcState(remoteDeviceId, 'open');
      for (const resolve of entry.readyResolvers.splice(0)) resolve();
    };
    dc.onclose = () => {
      this.updateDeviceRtcState(remoteDeviceId, 'idle');
    };
    dc.onmessage = (ev) => {
      try {
        const frame = JSON.parse(String(ev.data)) as RtcWireFrame;
        void this.handleRtcFrame(remoteDeviceId, remoteDeviceName, frame, dc);
      } catch {
        // Ignore malformed frame
      }
    };
  }

  private updateDeviceRtcState(deviceId: string, state: OnlineSyncDevice['rtcState']) {
    this.onlineDevices = this.onlineDevices.map((d) =>
      d.deviceId === deviceId ? { ...d, rtcState: state } : d
    );
    this.emitState();
  }

  private async handleIncomingOffer(
    fromDeviceId: string,
    fromDeviceName: string,
    payload: Record<string, unknown>
  ) {
    const entry = this.createPeerConnection(fromDeviceId, fromDeviceName);
    this.updateDeviceRtcState(fromDeviceId, 'connecting');
    await entry.pc.setRemoteDescription(
      new RTCSessionDescription(payload as unknown as RTCSessionDescriptionInit)
    );
    for (const cand of entry.pendingIce.splice(0)) {
      await entry.pc.addIceCandidate(new RTCIceCandidate(cand));
    }
    const answer = await entry.pc.createAnswer();
    await entry.pc.setLocalDescription(answer);

    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(
        JSON.stringify({
          type: 'signal',
          targetDeviceId: fromDeviceId,
          signalType: 'answer',
          payload: entry.pc.localDescription,
        })
      );
    }
  }

  private async handleIncomingAnswer(fromDeviceId: string, payload: Record<string, unknown>) {
    const entry = this.rtcPeers.get(fromDeviceId);
    if (!entry) return;
    await entry.pc.setRemoteDescription(
      new RTCSessionDescription(payload as unknown as RTCSessionDescriptionInit)
    );
    for (const cand of entry.pendingIce.splice(0)) {
      await entry.pc.addIceCandidate(new RTCIceCandidate(cand));
    }
  }

  private async handleIncomingIce(fromDeviceId: string, payload: Record<string, unknown>) {
    const entry = this.rtcPeers.get(fromDeviceId);
    if (!entry) return;
    const cand = payload as unknown as RTCIceCandidateInit;
    if (entry.pc.remoteDescription) {
      await entry.pc.addIceCandidate(new RTCIceCandidate(cand));
    } else {
      entry.pendingIce.push(cand);
    }
  }

  private async ensureOpenWebRTCChannel(targetDeviceId: string): Promise<RTCDataChannel> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('Online cloud signaling is disconnected.');
    }
    const remote = this.onlineDevices.find((d) => d.deviceId === targetDeviceId);
    if (!remote) {
      throw new Error('Target device is no longer online.');
    }

    const existing = this.rtcPeers.get(targetDeviceId);
    if (existing?.dc && existing.dc.readyState === 'open') {
      return existing.dc;
    }

    const entry = this.createPeerConnection(targetDeviceId, remote.deviceName);
    this.updateDeviceRtcState(targetDeviceId, 'connecting');
    const dc = entry.pc.createDataChannel('freeconnect-snapshot-sync', { ordered: true });
    this.wireDataChannel(targetDeviceId, remote.deviceName, entry, dc);

    const offer = await entry.pc.createOffer();
    await entry.pc.setLocalDescription(offer);

    this.ws.send(
      JSON.stringify({
        type: 'signal',
        targetDeviceId,
        signalType: 'offer',
        payload: entry.pc.localDescription,
      })
    );

    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        reject(new Error('WebRTC peer connection timed out. Check network/NAT connectivity.'));
      }, 12000);
      entry.readyResolvers.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });

    if (!entry.dc || entry.dc.readyState !== 'open') {
      throw new Error('WebRTC data channel failed to open.');
    }
    return entry.dc;
  }

  async syncWithOnlinePeerViaWebRTC(targetDeviceId: string): Promise<LastSyncRecord> {
    if (!this.account || !this.passphrase) {
      throw new Error('Unlock your E2E Sync Vault first.');
    }
    const target = this.onlineDevices.find((d) => d.deviceId === targetDeviceId);
    const targetName = target?.deviceName || 'Online Peer';

    this.emitProgress({
      active: true,
      percent: 10,
      phase: 'Establishing WebRTC peer channel...',
      peerDeviceName: targetName,
    });
    const dc = await this.ensureOpenWebRTCChannel(targetDeviceId);

    this.emitProgress({
      active: true,
      percent: 25,
      phase: 'Encrypting E2E snapshot (AES-256-GCM)...',
      peerDeviceName: targetName,
    });
    const envelope = await buildEncryptedSnapshot(
      this.account,
      this.passphrase,
      this.deviceId,
      this.deviceName,
      true
    );

    const serialized = JSON.stringify(envelope);
    const frameSha = await sha256Hex(serialized);
    const totalChunks = Math.max(1, Math.ceil(serialized.length / RTC_CHUNK_CHARS));
    const transferId = generateSecureId();

    dc.send(
      JSON.stringify({
        kind: 'snapshot_start',
        transferId,
        totalChunks,
        totalChars: serialized.length,
        sha256: frameSha,
        senderDeviceName: this.deviceName,
      } satisfies RtcWireFrame)
    );

    for (let i = 0; i < totalChunks; i++) {
      const start = i * RTC_CHUNK_CHARS;
      const chunk = serialized.slice(start, start + RTC_CHUNK_CHARS);
      dc.send(
        JSON.stringify({
          kind: 'snapshot_chunk',
          transferId,
          index: i,
          data: chunk,
        } satisfies RtcWireFrame)
      );
      const pct = 30 + Math.round(((i + 1) / totalChunks) * 55);
      this.emitProgress({
        active: true,
        percent: pct,
        phase: 'Streaming encrypted snapshot via WebRTC...',
        peerDeviceName: targetName,
      });
    }

    dc.send(JSON.stringify({ kind: 'snapshot_end', transferId } satisfies RtcWireFrame));

    this.emitProgress({
      active: true,
      percent: 90,
      phase: 'Waiting for peer E2E verification...',
      peerDeviceName: targetName,
    });

    await new Promise<void>((resolve) => {
      const timer = window.setTimeout(resolve, 4500);
      this.ackWaiters.set(transferId, () => {
        clearTimeout(timer);
        resolve();
      });
    });

    if (this.saveCloudCheckpoint && navigator.onLine) {
      this.emitProgress({
        active: true,
        percent: 95,
        phase: 'Updating encrypted cloud checkpoint...',
        peerDeviceName: targetName,
      });
      await this.uploadEnvelopeToCloud(envelope);
    }

    const record: LastSyncRecord = {
      syncedAt: Date.now(),
      transport: 'webrtc-p2p',
      direction: 'pushed',
      peerDeviceName: targetName,
      messageCount: envelope.messageCount,
      contactCount: envelope.contactCount,
      attachmentCount: envelope.attachmentCount,
      snapshotSha256: envelope.snapshotSha256,
    };
    this.lastSync = record;
    saveLastSync(this.account.id, record);
    this.emitProgress({ active: false, percent: 100, phase: 'Synced' });
    this.emitCompleted(record);
    this.emitState();
    return record;
  }

  private async handleRtcFrame(
    fromDeviceId: string,
    fromDeviceName: string,
    frame: RtcWireFrame,
    dc: RTCDataChannel
  ) {
    if (!this.account || !this.passphrase) return;

    if (frame.kind === 'snapshot_start') {
      this.incomingBuffers.set(frame.transferId, {
        fromDeviceId,
        fromDeviceName: frame.senderDeviceName || fromDeviceName,
        totalChunks: frame.totalChunks,
        sha256: frame.sha256,
        chunks: new Array<string>(frame.totalChunks),
        receivedCount: 0,
      });
      this.emitProgress({
        active: true,
        percent: 15,
        phase: `Receiving WebRTC snapshot from ${frame.senderDeviceName || fromDeviceName}...`,
        peerDeviceName: frame.senderDeviceName || fromDeviceName,
      });
      return;
    }

    if (frame.kind === 'snapshot_chunk') {
      const buf = this.incomingBuffers.get(frame.transferId);
      if (!buf) return;
      buf.chunks[frame.index] = frame.data;
      buf.receivedCount += 1;
      const pct = 15 + Math.round((buf.receivedCount / Math.max(1, buf.totalChunks)) * 65);
      this.emitProgress({
        active: true,
        percent: pct,
        phase: `Receiving WebRTC snapshot from ${buf.fromDeviceName}...`,
        peerDeviceName: buf.fromDeviceName,
      });
      return;
    }

    if (frame.kind === 'snapshot_end') {
      const buf = this.incomingBuffers.get(frame.transferId);
      if (!buf) return;
      this.incomingBuffers.delete(frame.transferId);

      try {
        const fullJson = buf.chunks.join('');
        const actualSha = await sha256Hex(fullJson);
        if (actualSha !== buf.sha256) {
          throw new Error('Incoming WebRTC snapshot checksum mismatch.');
        }

        this.emitProgress({
          active: true,
          percent: 88,
          phase: 'Decrypting and verifying E2E snapshot...',
          peerDeviceName: buf.fromDeviceName,
        });

        const envelope = JSON.parse(fullJson) as EncryptedCloudEnvelope;
        const inspected = await decryptAndInspectSnapshot(this.account, envelope, this.passphrase);
        const applied = await applyDecryptedSnapshot(this.account, inspected, 'merge');

        dc.send(
          JSON.stringify({
            kind: 'snapshot_ack',
            transferId: frame.transferId,
            importedMessages: applied.importedMessages,
            importedContacts: applied.importedContacts,
            importedAttachments: applied.importedAttachments,
            snapshotSha256: envelope.snapshotSha256,
          } satisfies RtcWireFrame)
        );

        const record: LastSyncRecord = {
          syncedAt: Date.now(),
          transport: 'webrtc-p2p',
          direction: 'received',
          peerDeviceName: buf.fromDeviceName,
          messageCount: applied.importedMessages,
          contactCount: applied.importedContacts,
          attachmentCount: applied.importedAttachments,
          snapshotSha256: envelope.snapshotSha256,
        };
        this.lastSync = record;
        saveLastSync(this.account.id, record);
        this.emitProgress({ active: false, percent: 100, phase: 'Synced' });
        this.emitCompleted(record);
        this.emitState();
      } catch (err) {
        this.emitProgress({ active: false, percent: 0, phase: '' });
        this.emitError(err instanceof Error ? err.message : 'Failed to process WebRTC snapshot.');
      }
      return;
    }

    if (frame.kind === 'snapshot_ack') {
      const waiter = this.ackWaiters.get(frame.transferId);
      if (waiter) {
        this.ackWaiters.delete(frame.transferId);
        waiter({ importedMessages: frame.importedMessages });
      }
    }
  }

  private async uploadEnvelopeToCloud(envelope: EncryptedCloudEnvelope) {
    const resp = await fetch(`/api/cloud-sync/snapshot/${this.vaultId}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.authToken}`,
      },
      body: JSON.stringify({ envelope }),
    });
    if (!resp.ok) {
      const data = (await resp.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error || 'Failed to save encrypted cloud snapshot.');
    }
  }

  async pushEncryptedCloudSnapshot(): Promise<LastSyncRecord> {
    if (!this.account || !this.passphrase || !this.vaultId) {
      throw new Error('Unlock your E2E Sync Vault first.');
    }
    if (!navigator.onLine) {
      throw new Error('Internet connection required to push cloud snapshot.');
    }
    this.emitProgress({
      active: true,
      percent: 35,
      phase: 'Encrypting local chats & contacts (AES-256-GCM)...',
    });
    const envelope = await buildEncryptedSnapshot(
      this.account,
      this.passphrase,
      this.deviceId,
      this.deviceName,
      true
    );
    this.emitProgress({
      active: true,
      percent: 75,
      phase: 'Uploading zero-knowledge ciphertext...',
    });
    await this.uploadEnvelopeToCloud(envelope);

    const record: LastSyncRecord = {
      syncedAt: Date.now(),
      transport: 'cloud-vault',
      direction: 'pushed',
      messageCount: envelope.messageCount,
      contactCount: envelope.contactCount,
      attachmentCount: envelope.attachmentCount,
      snapshotSha256: envelope.snapshotSha256,
    };
    this.lastSync = record;
    saveLastSync(this.account.id, record);
    this.emitProgress({ active: false, percent: 100, phase: 'Uploaded' });
    this.emitCompleted(record);
    this.emitState();
    return record;
  }

  async fetchAndInspectCloudSnapshot(): Promise<InspectedCloudSnapshot | null> {
    if (!this.account || !this.passphrase || !this.vaultId) {
      throw new Error('Unlock your E2E Sync Vault first.');
    }
    if (!navigator.onLine) {
      throw new Error('Internet connection required to fetch cloud snapshot.');
    }

    const resp = await fetch(`/api/cloud-sync/snapshot/${this.vaultId}`, {
      headers: {
        Authorization: `Bearer ${this.authToken}`,
      },
    });
    if (!resp.ok) {
      const data = (await resp.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error || 'Failed to fetch encrypted cloud snapshot.');
    }
    const data = (await resp.json()) as {
      exists: boolean;
      envelope: EncryptedCloudEnvelope | null;
    };
    if (!data.exists || !data.envelope) {
      return null;
    }
    return decryptAndInspectSnapshot(this.account, data.envelope, this.passphrase);
  }

  async applyInspectedCloudSnapshot(
    inspected: InspectedCloudSnapshot,
    mode: 'merge' | 'overwrite'
  ): Promise<LastSyncRecord> {
    if (!this.account) throw new Error('Not authenticated.');
    const applied = await applyDecryptedSnapshot(this.account, inspected, mode);
    const record: LastSyncRecord = {
      syncedAt: Date.now(),
      transport: 'cloud-vault',
      direction: 'received',
      peerDeviceName: inspected.payload.sourceDeviceName,
      messageCount: applied.importedMessages,
      contactCount: applied.importedContacts,
      attachmentCount: applied.importedAttachments,
      snapshotSha256: inspected.envelope.snapshotSha256,
    };
    this.lastSync = record;
    saveLastSync(this.account.id, record);
    this.emitCompleted(record);
    this.emitState();
    return record;
  }
}

export const cloudSyncManager = new CloudSnapshotSyncManager();
