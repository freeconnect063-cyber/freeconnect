export type Language = 'en' | 'bn';
export type ThemeMode = 'light' | 'dark';

export interface UserAccount {
  id: string;
  fullName: string;
  username: string;
  phoneNumber: string; // E.164 format e.g. +8801712345678
  avatarDataUrl?: string;
  passwordHash: string;
  passwordSalt: string;
  recoveryKeyHash: string;
  recoveryKeySalt: string;
  ecdhPublicKeyJwk: JsonWebKey;
  ecdhPrivateKeyJwk: JsonWebKey;
  createdAt: number;
  updatedAt: number;
  lastConnectedAt?: number;
}

export interface UserSession {
  id: string;
  userId: string;
  deviceLabel: string;
  userAgent: string;
  createdAt: number;
  lastActiveAt: number;
  isCurrent?: boolean;
}

export type AppLockMode = 'password' | 'biometric' | 'both';
export type AutoLockTimeout = 0 | 60000 | 300000 | 900000 | -1; // 0 = immediate on blur, -1 = never

export interface AppLockSettings {
  enabled: boolean;
  mode: AppLockMode;
  passwordHash?: string;
  passwordSalt?: string;
  webauthnCredentialId?: string;
  webauthnUserHandle?: string;
  autoLockMs: AutoLockTimeout;
}

export interface ChatPinSettings {
  enabled: boolean;
  pinHash?: string;
  pinSalt?: string;
  lockedContactIds: string[];
}

export interface UserSettings {
  userId: string;
  theme: ThemeMode;
  language: Language;
  batterySaving: boolean;
  manualScanOnly: boolean;
  reduceAnimations: boolean;
  relayEnabled: boolean;
  bluetoothAutoAdvertiseName: boolean;
  appLock: AppLockSettings;
  chatPin: ChatPinSettings;
}

export type TransportKind = 'bluetooth' | 'webrtc' | 'broadcast';

export interface ContactRecord {
  id: string; // deterministic: `${ownerUserId}::${peerUserId}`
  ownerUserId: string;
  peerUserId: string;
  fullName: string;
  username: string;
  phoneNumber?: string;
  avatarDataUrl?: string;
  peerPublicKeyJwk?: JsonWebKey;
  deviceName?: string;
  preferredTransport: TransportKind;
  bluetoothOnly?: boolean;
  isEmergencyContact: boolean;
  pairedAt: number;
  lastConnectedAt: number;
}

export type MessageKind = 'text' | 'voice' | 'image' | 'video' | 'file' | 'emergency';
export type DeliveryStatus = 'queued' | 'sent' | 'delivered' | 'read' | 'failed';

export interface ChatMessage {
  id: string;
  ownerUserId: string;
  contactId: string;
  peerUserId: string;
  senderUserId: string;
  kind: MessageKind;
  text?: string;
  fileId?: string;
  fileName?: string;
  fileMime?: string;
  fileSize?: number;
  durationSec?: number;
  encrypted: boolean;
  transport?: TransportKind;
  status: DeliveryStatus;
  createdAt: number;
  deliveredAt?: number;
  readAt?: number;
}

export type FileCategory = 'received' | 'sent' | 'photo' | 'video' | 'voice' | 'document' | 'download';

export interface StoredFileRecord {
  id: string;
  ownerUserId: string;
  contactId?: string;
  peerName?: string;
  direction: 'sent' | 'received';
  category: FileCategory;
  name: string;
  mimeType: string;
  size: number;
  sha256: string;
  blob: Blob;
  createdAt: number;
  savedToDownloads?: boolean;
}

export type EmergencySeverity = 'critical' | 'urgent' | 'advisory';
export type EmergencyCategory = 'sos' | 'medical' | 'hazard' | 'shelter' | 'supplies';

export interface EmergencyAlert {
  id: string;
  ownerUserId: string;
  originUserId: string;
  originName: string;
  originUsername: string;
  category: EmergencyCategory;
  severity: EmergencySeverity;
  message: string;
  coordinates?: {
    latitude: number;
    longitude: number;
    accuracy?: number;
  };
  direction: 'outgoing' | 'incoming' | 'relayed';
  status: 'queued' | 'broadcast' | 'forwarded';
  hopCount: number;
  maxHops: number;
  relayedBy: string[];
  forwardedToPeers: number;
  createdAt: number;
  expiresAt: number;
}

export interface RelayPacket {
  packetId: string;
  ownerUserId: string;
  type: 'emergency' | 'direct_message';
  originUserId: string;
  originName: string;
  originUsername: string;
  targetUserId?: string; // undefined for broadcast
  payloadJson: string;
  hopCount: number;
  maxHops: number;
  relayedBy: string[];
  createdAt: number;
  expiresAt: number;
  forwardedCount: number;
}

export interface DiscoveredPeer {
  peerId: string;
  peerUserId: string;
  fullName: string;
  username: string;
  deviceName: string;
  transport: TransportKind;
  publicKeyJwk?: JsonWebKey;
  lastSeenAt: number;
  connected: boolean;
  signalNote?: string;
}

export interface PairingRequest {
  id: string;
  fromUserId: string;
  fromName: string;
  fromUsername: string;
  fromDeviceName: string;
  fromPublicKeyJwk?: JsonWebKey;
  toUserId: string;
  transport: TransportKind;
  createdAt: number;
  status: 'pending' | 'accepted' | 'declined';
}

export interface TransferProgress {
  transferId: string;
  fileName: string;
  totalBytes: number;
  transferredBytes: number;
  direction: 'send' | 'receive';
  status: 'active' | 'completed' | 'failed';
}

// Random Pairing Code & Private Pair Chat Types
export interface PairCodeInfo {
  code: string;
  ownerUserId: string;
  createdAt: number;
  expiresAt: number;
  ttlMinutes: number;
  status: 'active' | 'claimed' | 'expired' | 'cancelled';
}

export interface VerifiedPartnerInfo {
  code: string;
  ownerUserId: string;
  fullName: string;
  username: string;
  deviceLabel: string;
  ownerPublicKeyJwk: JsonWebKey;
  ownerOnline: boolean;
  expiresAt: number;
}

export interface PairCodeRequestItem {
  requestId: string;
  code: string;
  fromUserId: string;
  fromName: string;
  fromUsername: string;
  fromDeviceLabel: string;
  fromPublicKeyJwk: JsonWebKey;
  toUserId: string;
  toName: string;
  toUsername: string;
  nonceB: string;
  createdAt: number;
  expiresAt: number;
  status: 'pending' | 'accepted' | 'declined' | 'expired';
}

export interface PairSessionRecord {
  sessionId: string;
  code: string;
  peerAUserId: string;
  peerAName: string;
  peerAUsername: string;
  peerAPublicKeyJwk: JsonWebKey;
  peerBUserId: string;
  peerBName: string;
  peerBUsername: string;
  peerBPublicKeyJwk: JsonWebKey;
  nonceA: string;
  nonceB: string;
  peerAConfirmed: boolean;
  peerBConfirmed: boolean;
  transportMode: 'bluetooth' | 'webrtc';
  pairingStatus: 'verifying' | 'active' | 'ended';
  technicalStatus: string;
  startedAt?: number;
  endedAt?: number;
  createdAt: number;
}

export interface PairingHistoryEntry {
  id: string;
  sessionId: string;
  peerUserId: string;
  peerName: string;
  peerUsername: string;
  transportMode: 'bluetooth' | 'webrtc';
  status: 'active' | 'disconnected' | 'declined';
  safetyCode?: string;
  startedAt: number;
  endedAt?: number;
}

export interface AdminOverviewData {
  totalRegisteredAccounts: number;
  totalSuccessfulPairings: number;
  currentlyActiveConnections: number;
  totalPairingCodesIssued: number;
  rejectedCodeAttempts: number;
  usageStats: {
    totalPairSessions: number;
    bluetoothSessions: number;
    webrtcSessions: number;
    averageDurationSec: number;
  };
  connections: Array<{
    sessionId: string;
    peerAUsername: string;
    peerBUsername: string;
    transportMode: 'bluetooth' | 'webrtc';
    pairingStatus: string;
    technicalStatus: string;
    startedAt: number | null;
    endedAt: number | null;
  }>;
  reports: Array<{
    reportId: string;
    reportedUsername: string;
    reason: string;
    createdAt: number;
  }>;
}

