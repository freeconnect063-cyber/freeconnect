import {
  connectFreeConnectBluetoothDevice,
  type BluetoothConnection,
} from '../bluetooth/bluetoothTransport';
import { getContact, isUserBlocked, savePairedContact } from '../contacts/contactStore';
import { saveIncomingEmergencyAlert } from '../emergency/emergencyStore';
import {
  acceptIncomingRelayPacket,
  createRelayPacket,
  incrementPacketForwarded,
  listActiveRelayPackets,
} from '../relay/relayEngine';
import {
  decryptBytesWithPeerKey,
  decryptWithPeerKey,
  derivePeerAesKey,
  encryptBytesWithPeerKey,
  encryptWithPeerKey,
  generateSecureId,
  sha256Hex,
} from '../security/crypto';
import { getStoredFile, saveFileToStore } from '../storage/fileManager';
import type {
  ChatMessage,
  DiscoveredPeer,
  EmergencyAlert,
  MessageKind,
  PairingRequest,
  RelayPacket,
  TransferProgress,
  TransportKind,
  UserAccount,
} from '../types';
import {
  listQueuedMessagesForPeer,
  saveMessage,
  updateMessageStatus,
} from './messageStore';

const BROADCAST_CHANNEL_NAME = 'freeconnect_nearby_v1';
const FILE_CHUNK_SIZE = 16 * 1024; // 16KB reliable chunks

type WirePacket =
  | {
      kind: 'presence_ping';
      peerId: string;
      userId: string;
      fullName: string;
      username: string;
      deviceName: string;
      publicKeyJwk: JsonWebKey;
      timestamp: number;
    }
  | {
      kind: 'presence_pong';
      peerId: string;
      userId: string;
      fullName: string;
      username: string;
      deviceName: string;
      publicKeyJwk: JsonWebKey;
      targetPeerId?: string;
      timestamp: number;
    }
  | {
      kind: 'pair_request';
      requestId: string;
      fromUserId: string;
      fromName: string;
      fromUsername: string;
      fromDeviceName: string;
      fromPublicKeyJwk: JsonWebKey;
      toUserId: string;
      transport: TransportKind;
      createdAt: number;
    }
  | {
      kind: 'pair_response';
      requestId: string;
      accepted: boolean;
      fromUserId: string;
      fromName: string;
      fromUsername: string;
      fromDeviceName: string;
      fromPublicKeyJwk: JsonWebKey;
      toUserId: string;
      transport: TransportKind;
    }
  | {
      kind: 'chat_message';
      messageId: string;
      fromUserId: string;
      toUserId: string;
      msgKind: MessageKind;
      iv?: string;
      ciphertext?: string;
      plaintextFallback?: string;
      durationSec?: number;
      createdAt: number;
      transport: TransportKind;
    }
  | {
      kind: 'delivery_ack';
      messageId: string;
      fromUserId: string;
      toUserId: string;
      ackType: 'delivered' | 'read';
      timestamp: number;
    }
  | {
      kind: 'file_start';
      transferId: string;
      messageId: string;
      fromUserId: string;
      toUserId: string;
      fileName: string;
      fileMime: string;
      fileSize: number;
      totalChunks: number;
      sha256: string;
      fileIv?: string;
      fileEncrypted?: boolean;
      msgKind: MessageKind;
      durationSec?: number;
      createdAt: number;
      transport: TransportKind;
    }
  | {
      kind: 'file_chunk';
      transferId: string;
      fromUserId: string;
      toUserId: string;
      index: number;
      dataBase64: string;
    }
  | {
      kind: 'file_end';
      transferId: string;
      fromUserId: string;
      toUserId: string;
    }
  | {
      kind: 'relay_packet';
      packet: RelayPacket;
      senderUserId: string;
    };

interface IncomingFileBuffer {
  transferId: string;
  messageId: string;
  fromUserId: string;
  fileName: string;
  fileMime: string;
  fileSize: number;
  totalChunks: number;
  sha256: string;
  fileIv?: string;
  fileEncrypted?: boolean;
  msgKind: MessageKind;
  durationSec?: number;
  createdAt: number;
  transport: TransportKind;
  chunks: string[];
  receivedCount: number;
}

export interface PeerTransportListeners {
  onPeersUpdated?: () => void;
  onPairingRequest?: (req: PairingRequest) => void;
  onPairingResolved?: (peerUserId: string, accepted: boolean) => void;
  onMessageReceived?: (msg: ChatMessage) => void;
  onMessageStatusChanged?: (messageId: string) => void;
  onTransferProgress?: (progress: TransferProgress) => void;
  onEmergencyReceived?: (alert: EmergencyAlert) => void;
  onRelayUpdated?: () => void;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export class PeerTransportManager {
  private account: UserAccount | null = null;
  private relayEnabled = true;
  private deviceName = 'FreeConnect Node';
  private localPeerId = generateSecureId();
  private broadcastChannel: BroadcastChannel | null = null;
  private discoveredPeers = new Map<string, DiscoveredPeer>();
  private incomingRequests = new Map<string, PairingRequest>();
  private bluetoothConns = new Map<string, BluetoothConnection>();
  private rtcConns = new Map<string, { pc: RTCPeerConnection; dc: RTCDataChannel; peerUserId?: string }>();
  private incomingFiles = new Map<string, IncomingFileBuffer>();
  private listeners = new Set<PeerTransportListeners>();

  subscribe(listener: PeerTransportListeners): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit<K extends keyof PeerTransportListeners>(
    event: K,
    ...args: Parameters<NonNullable<PeerTransportListeners[K]>>
  ) {
    for (const l of this.listeners) {
      const fn = l[event] as ((...a: unknown[]) => void) | undefined;
      if (fn) fn(...args);
    }
  }

  start(account: UserAccount, relayEnabled: boolean, deviceLabel?: string) {
    this.stop();
    this.account = account;
    this.relayEnabled = relayEnabled;
    this.deviceName = deviceLabel || `FreeConnect (${account.username})`;

    if (typeof BroadcastChannel !== 'undefined') {
      this.broadcastChannel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
      this.broadcastChannel.onmessage = (ev) => {
        if (ev.data) {
          void this.handleWirePacket(ev.data as WirePacket, 'broadcast');
        }
      };
      this.broadcastDiscoveryPing();
    }
  }

  updateRelayEnabled(enabled: boolean) {
    this.relayEnabled = enabled;
  }

  stop() {
    if (this.broadcastChannel) {
      this.broadcastChannel.close();
      this.broadcastChannel = null;
    }
    for (const bt of this.bluetoothConns.values()) {
      bt.disconnect();
    }
    this.bluetoothConns.clear();
    for (const rtc of this.rtcConns.values()) {
      rtc.dc.close();
      rtc.pc.close();
    }
    this.rtcConns.clear();
    this.discoveredPeers.clear();
    this.incomingRequests.clear();
    this.account = null;
  }

  getDiscoveredPeers(): DiscoveredPeer[] {
    return Array.from(this.discoveredPeers.values()).sort((a, b) => b.lastSeenAt - a.lastSeenAt);
  }

  getPendingRequests(): PairingRequest[] {
    return Array.from(this.incomingRequests.values()).filter((r) => r.status === 'pending');
  }

  getActiveTransportCount(): number {
    return (
      this.bluetoothConns.size +
      Array.from(this.rtcConns.values()).filter((r) => r.dc.readyState === 'open').length +
      Array.from(this.discoveredPeers.values()).filter((p) => p.transport === 'broadcast').length
    );
  }

  broadcastDiscoveryPing() {
    if (!this.account || !this.broadcastChannel) return;
    const pkt: WirePacket = {
      kind: 'presence_ping',
      peerId: this.localPeerId,
      userId: this.account.id,
      fullName: this.account.fullName,
      username: this.account.username,
      deviceName: this.deviceName,
      publicKeyJwk: this.account.ecdhPublicKeyJwk,
      timestamp: Date.now(),
    };
    this.broadcastChannel.postMessage(pkt);
  }

  async connectBluetoothPeer(): Promise<DiscoveredPeer | null> {
    if (!this.account) throw new Error('Not logged in.');
    const conn = await connectFreeConnectBluetoothDevice(
      (frameJson) => {
        try {
          const parsed = JSON.parse(frameJson) as WirePacket;
          void this.handleWirePacket(parsed, 'bluetooth');
        } catch {
          // Ignore malformed GATT frame
        }
      },
      (deviceId) => {
        this.bluetoothConns.delete(deviceId);
        const peer = this.discoveredPeers.get(`bt:${deviceId}`);
        if (peer) {
          this.discoveredPeers.set(`bt:${deviceId}`, { ...peer, connected: false });
          this.emit('onPeersUpdated');
        }
      }
    );

    this.bluetoothConns.set(conn.deviceId, conn);

    // Send identity ping over GATT
    const ping: WirePacket = {
      kind: 'presence_ping',
      peerId: this.localPeerId,
      userId: this.account.id,
      fullName: this.account.fullName,
      username: this.account.username,
      deviceName: this.deviceName,
      publicKeyJwk: this.account.ecdhPublicKeyJwk,
      timestamp: Date.now(),
    };
    await conn.sendFrame(JSON.stringify(ping));

    const peer: DiscoveredPeer = {
      peerId: `bt:${conn.deviceId}`,
      peerUserId: `bt:${conn.deviceId}`,
      fullName: conn.deviceName,
      username: conn.deviceName.toLowerCase().replace(/[^a-z0-9_]/g, '_'),
      deviceName: conn.deviceName,
      transport: 'bluetooth',
      lastSeenAt: Date.now(),
      connected: true,
      signalNote: 'Bluetooth GATT connected',
    };
    this.discoveredPeers.set(peer.peerId, peer);
    this.emit('onPeersUpdated');
    return peer;
  }

  // Serverless WebRTC Manual Offer/Answer P2P Pairing (works offline on LAN/hotspot & iOS Safari)
  async createWebRTCOffer(): Promise<{ sessionId: string; offerCode: string }> {
    if (!this.account) throw new Error('Not logged in.');
    const sessionId = generateSecureId();
    const pc = new RTCPeerConnection({ iceServers: [] });
    const dc = pc.createDataChannel('freeconnect', { ordered: true });
    this.wireDataChannel(sessionId, pc, dc);

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await this.waitForIceGathering(pc);

    const payload = {
      sessionId,
      sdp: pc.localDescription,
      user: {
        userId: this.account.id,
        fullName: this.account.fullName,
        username: this.account.username,
        deviceName: this.deviceName,
        publicKeyJwk: this.account.ecdhPublicKeyJwk,
      },
    };
    return {
      sessionId,
      offerCode: btoa(unescape(encodeURIComponent(JSON.stringify(payload)))),
    };
  }

  async acceptWebRTCOffer(offerCode: string): Promise<{ sessionId: string; answerCode: string }> {
    if (!this.account) throw new Error('Not logged in.');
    const parsed = JSON.parse(decodeURIComponent(escape(atob(offerCode.trim())))) as {
      sessionId: string;
      sdp: RTCSessionDescriptionInit;
      user: {
        userId: string;
        fullName: string;
        username: string;
        deviceName: string;
        publicKeyJwk: JsonWebKey;
      };
    };

    const pc = new RTCPeerConnection({ iceServers: [] });
    pc.ondatachannel = (event) => {
      this.wireDataChannel(parsed.sessionId, pc, event.channel, parsed.user.userId);
    };

    await pc.setRemoteDescription(new RTCSessionDescription(parsed.sdp));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await this.waitForIceGathering(pc);

    this.discoveredPeers.set(`rtc:${parsed.user.userId}`, {
      peerId: `rtc:${parsed.user.userId}`,
      peerUserId: parsed.user.userId,
      fullName: parsed.user.fullName,
      username: parsed.user.username,
      deviceName: parsed.user.deviceName,
      transport: 'webrtc',
      publicKeyJwk: parsed.user.publicKeyJwk,
      lastSeenAt: Date.now(),
      connected: false,
      signalNote: 'WebRTC pairing in progress',
    });

    const answerPayload = {
      sessionId: parsed.sessionId,
      sdp: pc.localDescription,
      user: {
        userId: this.account.id,
        fullName: this.account.fullName,
        username: this.account.username,
        deviceName: this.deviceName,
        publicKeyJwk: this.account.ecdhPublicKeyJwk,
      },
    };

    return {
      sessionId: parsed.sessionId,
      answerCode: btoa(unescape(encodeURIComponent(JSON.stringify(answerPayload)))),
    };
  }

  async finalizeWebRTCAnswer(sessionId: string, answerCode: string): Promise<void> {
    const conn = this.rtcConns.get(sessionId);
    if (!conn) throw new Error('WebRTC offer session not found.');
    const parsed = JSON.parse(decodeURIComponent(escape(atob(answerCode.trim())))) as {
      sessionId: string;
      sdp: RTCSessionDescriptionInit;
      user: {
        userId: string;
        fullName: string;
        username: string;
        deviceName: string;
        publicKeyJwk: JsonWebKey;
      };
    };
    conn.peerUserId = parsed.user.userId;
    this.discoveredPeers.set(`rtc:${parsed.user.userId}`, {
      peerId: `rtc:${parsed.user.userId}`,
      peerUserId: parsed.user.userId,
      fullName: parsed.user.fullName,
      username: parsed.user.username,
      deviceName: parsed.user.deviceName,
      transport: 'webrtc',
      publicKeyJwk: parsed.user.publicKeyJwk,
      lastSeenAt: Date.now(),
      connected: false,
      signalNote: 'Connecting WebRTC channel...',
    });
    await conn.pc.setRemoteDescription(new RTCSessionDescription(parsed.sdp));
  }

  attachExternalWebRTCChannel(
    sessionId: string,
    peerProfile: {
      peerUserId: string;
      fullName: string;
      username: string;
      deviceName: string;
      publicKeyJwk: JsonWebKey;
    },
    pc: RTCPeerConnection,
    dc: RTCDataChannel
  ) {
    this.discoveredPeers.set(`rtc:${peerProfile.peerUserId}`, {
      peerId: `rtc:${peerProfile.peerUserId}`,
      peerUserId: peerProfile.peerUserId,
      fullName: peerProfile.fullName,
      username: peerProfile.username,
      deviceName: peerProfile.deviceName,
      transport: 'webrtc',
      publicKeyJwk: peerProfile.publicKeyJwk,
      lastSeenAt: Date.now(),
      connected: dc.readyState === 'open',
      signalNote: 'Verified Pair Chat WebRTC P2P',
    });
    this.wireDataChannel(sessionId, pc, dc, peerProfile.peerUserId);
    if (dc.readyState === 'open' && this.account) {
      const ping: WirePacket = {
        kind: 'presence_ping',
        peerId: this.localPeerId,
        userId: this.account.id,
        fullName: this.account.fullName,
        username: this.account.username,
        deviceName: this.deviceName,
        publicKeyJwk: this.account.ecdhPublicKeyJwk,
        timestamp: Date.now(),
      };
      dc.send(JSON.stringify(ping));
      this.emit('onPeersUpdated');
      void this.flushQueuedMessagesForPeer(peerProfile.peerUserId);
    }
  }

  disconnectPeer(peerUserId: string) {
    for (const [sessId, conn] of this.rtcConns.entries()) {
      if (conn.peerUserId === peerUserId) {
        try {
          conn.dc.close();
          conn.pc.close();
        } catch {
          // Ignore close errors
        }
        this.rtcConns.delete(sessId);
      }
    }
    const btPeer = this.discoveredPeers.get(peerUserId);
    if (btPeer?.transport === 'bluetooth') {
      const devId = peerUserId.startsWith('bt:') ? peerUserId.slice(3) : peerUserId;
      const bt = this.bluetoothConns.get(devId);
      if (bt) {
        bt.disconnect();
        this.bluetoothConns.delete(devId);
      }
    }
    for (const [k, p] of this.discoveredPeers.entries()) {
      if (p.peerUserId === peerUserId) {
        this.discoveredPeers.set(k, { ...p, connected: false });
      }
    }
    this.emit('onPeersUpdated');
  }

  private waitForIceGathering(pc: RTCPeerConnection): Promise<void> {
    return new Promise((resolve) => {
      if (pc.iceGatheringState === 'complete') {
        resolve();
        return;
      }
      const timeout = setTimeout(resolve, 2500);
      pc.onicegatheringstatechange = () => {
        if (pc.iceGatheringState === 'complete') {
          clearTimeout(timeout);
          resolve();
        }
      };
    });
  }

  private wireDataChannel(
    sessionId: string,
    pc: RTCPeerConnection,
    dc: RTCDataChannel,
    knownPeerUserId?: string
  ) {
    this.rtcConns.set(sessionId, { pc, dc, peerUserId: knownPeerUserId });

    dc.onopen = () => {
      if (!this.account) return;
      const ping: WirePacket = {
        kind: 'presence_ping',
        peerId: this.localPeerId,
        userId: this.account.id,
        fullName: this.account.fullName,
        username: this.account.username,
        deviceName: this.deviceName,
        publicKeyJwk: this.account.ecdhPublicKeyJwk,
        timestamp: Date.now(),
      };
      dc.send(JSON.stringify(ping));
      this.emit('onPeersUpdated');
    };

    dc.onmessage = (event) => {
      try {
        const pkt = JSON.parse(String(event.data)) as WirePacket;
        void this.handleWirePacket(pkt, 'webrtc');
      } catch {
        // Ignore invalid JSON
      }
    };

    dc.onclose = () => {
      this.rtcConns.delete(sessionId);
      if (knownPeerUserId) {
        const existing = this.discoveredPeers.get(`rtc:${knownPeerUserId}`);
        if (existing) {
          this.discoveredPeers.set(`rtc:${knownPeerUserId}`, { ...existing, connected: false });
        }
      }
      this.emit('onPeersUpdated');
    };
  }

  private async sendWirePacket(packet: WirePacket, preferredTransport?: TransportKind) {
    const json = JSON.stringify(packet);
    let sent = false;

    if ((!preferredTransport || preferredTransport === 'webrtc') && this.rtcConns.size > 0) {
      for (const conn of this.rtcConns.values()) {
        if (conn.dc.readyState === 'open') {
          conn.dc.send(json);
          sent = true;
        }
      }
    }

    if ((!preferredTransport || preferredTransport === 'bluetooth') && this.bluetoothConns.size > 0) {
      for (const bt of this.bluetoothConns.values()) {
        try {
          await bt.sendFrame(json);
          sent = true;
        } catch {
          // Ignore failed GATT write
        }
      }
    }

    if ((!preferredTransport || preferredTransport === 'broadcast') && this.broadcastChannel) {
      this.broadcastChannel.postMessage(packet);
      sent = true;
    }

    return sent;
  }

  async sendPairingRequest(peer: DiscoveredPeer): Promise<void> {
    if (!this.account) return;
    const req: WirePacket = {
      kind: 'pair_request',
      requestId: generateSecureId(),
      fromUserId: this.account.id,
      fromName: this.account.fullName,
      fromUsername: this.account.username,
      fromDeviceName: this.deviceName,
      fromPublicKeyJwk: this.account.ecdhPublicKeyJwk,
      toUserId: peer.peerUserId,
      transport: peer.transport,
      createdAt: Date.now(),
    };
    await this.sendWirePacket(req, peer.transport);
  }

  async respondToPairingRequest(requestId: string, accept: boolean): Promise<void> {
    if (!this.account) return;
    const req = this.incomingRequests.get(requestId);
    if (!req) return;

    req.status = accept ? 'accepted' : 'declined';
    this.incomingRequests.set(requestId, req);

    if (accept) {
      await savePairedContact({
        ownerUserId: this.account.id,
        peerUserId: req.fromUserId,
        fullName: req.fromName,
        username: req.fromUsername,
        peerPublicKeyJwk: req.fromPublicKeyJwk,
        deviceName: req.fromDeviceName,
        transport: req.transport,
      });
    }

    const resp: WirePacket = {
      kind: 'pair_response',
      requestId,
      accepted: accept,
      fromUserId: this.account.id,
      fromName: this.account.fullName,
      fromUsername: this.account.username,
      fromDeviceName: this.deviceName,
      fromPublicKeyJwk: this.account.ecdhPublicKeyJwk,
      toUserId: req.fromUserId,
      transport: req.transport,
    };

    await this.sendWirePacket(resp, req.transport);
    this.emit('onPairingResolved', req.fromUserId, accept);

    if (accept) {
      await this.flushQueuedMessagesForPeer(req.fromUserId);
      await this.flushRelayPacketsToPeers();
    }
  }

  isPeerReachable(peerUserId: string, bluetoothOnly = false): boolean {
    for (const p of this.discoveredPeers.values()) {
      if (p.peerUserId === peerUserId && p.connected) {
        if (bluetoothOnly && p.transport !== 'bluetooth') continue;
        return true;
      }
    }
    return false;
  }

  getBestTransportForPeer(peerUserId: string, bluetoothOnly = false): TransportKind | null {
    for (const p of this.discoveredPeers.values()) {
      if (p.peerUserId === peerUserId && p.connected && p.transport === 'bluetooth') {
        return 'bluetooth';
      }
    }
    if (bluetoothOnly) {
      // Strictly never route over WebRTC/internet when Bluetooth-only mode is selected
      return null;
    }
    for (const p of this.discoveredPeers.values()) {
      if (p.peerUserId === peerUserId && p.connected) return p.transport;
    }
    return null;
  }

  async sendTextMessage(peerUserId: string, text: string): Promise<ChatMessage> {
    if (!this.account) throw new Error('Not logged in.');
    if (isUserBlocked(this.account.id, peerUserId)) {
      throw new Error('This user is blocked.');
    }
    const contact = await getContact(this.account.id, peerUserId);
    const contactId = `${this.account.id}::${peerUserId}`;
    const messageId = generateSecureId();
    const createdAt = Date.now();
    const reachableTransport = this.getBestTransportForPeer(peerUserId, !!contact?.bluetoothOnly);

    const record: ChatMessage = {
      id: messageId,
      ownerUserId: this.account.id,
      contactId,
      peerUserId,
      senderUserId: this.account.id,
      kind: 'text',
      text,
      encrypted: !!contact?.peerPublicKeyJwk,
      transport: reachableTransport ?? (contact?.bluetoothOnly ? 'bluetooth' : contact?.preferredTransport),
      status: reachableTransport ? 'sent' : 'queued',
      createdAt,
    };
    await saveMessage(record);

    if (reachableTransport) {
      await this.transmitChatMessage(record, contact?.peerPublicKeyJwk, reachableTransport);
    }

    return record;
  }

  async sendFileOrMediaMessage(input: {
    peerUserId: string;
    fileName: string;
    mimeType: string;
    blob: Blob;
    kind: MessageKind;
    durationSec?: number;
  }): Promise<ChatMessage> {
    if (!this.account) throw new Error('Not logged in.');
    if (isUserBlocked(this.account.id, input.peerUserId)) {
      throw new Error('This user is blocked.');
    }
    const contact = await getContact(this.account.id, input.peerUserId);
    const contactId = `${this.account.id}::${input.peerUserId}`;
    const stored = await saveFileToStore({
      ownerUserId: this.account.id,
      contactId,
      peerName: contact?.fullName,
      direction: 'sent',
      name: input.fileName,
      mimeType: input.mimeType,
      blob: input.blob,
    });

    const messageId = generateSecureId();
    const reachableTransport = this.getBestTransportForPeer(
      input.peerUserId,
      !!contact?.bluetoothOnly
    );

    const record: ChatMessage = {
      id: messageId,
      ownerUserId: this.account.id,
      contactId,
      peerUserId: input.peerUserId,
      senderUserId: this.account.id,
      kind: input.kind,
      fileId: stored.id,
      fileName: stored.name,
      fileMime: stored.mimeType,
      fileSize: stored.size,
      durationSec: input.durationSec,
      encrypted: !!contact?.peerPublicKeyJwk,
      transport: reachableTransport ?? (contact?.bluetoothOnly ? 'bluetooth' : contact?.preferredTransport),
      status: reachableTransport ? 'sent' : 'queued',
      createdAt: Date.now(),
    };
    await saveMessage(record);

    if (reachableTransport) {
      await this.transmitFileChunks(
        record,
        stored.blob,
        stored.sha256,
        reachableTransport,
        contact?.peerPublicKeyJwk
      );
    }

    return record;
  }

  async sendReadReceipt(peerUserId: string, messageId: string): Promise<void> {
    if (!this.account) return;
    const contact = await getContact(this.account.id, peerUserId);
    const transport = this.getBestTransportForPeer(peerUserId, !!contact?.bluetoothOnly);
    if (!transport) return;
    const ack: WirePacket = {
      kind: 'delivery_ack',
      messageId,
      fromUserId: this.account.id,
      toUserId: peerUserId,
      ackType: 'read',
      timestamp: Date.now(),
    };
    await this.sendWirePacket(ack, transport);
  }

  async broadcastEmergencyPacket(alert: EmergencyAlert): Promise<number> {
    if (!this.account) return 0;
    const pkt = await createRelayPacket({
      ownerUserId: this.account.id,
      type: 'emergency',
      originUserId: this.account.id,
      originName: this.account.fullName,
      originUsername: this.account.username,
      payloadJson: JSON.stringify(alert),
      maxHops: alert.maxHops,
    });

    const activePeers = Array.from(this.discoveredPeers.values()).filter((p) => p.connected);
    if (activePeers.length > 0) {
      await this.sendWirePacket({
        kind: 'relay_packet',
        packet: pkt,
        senderUserId: this.account.id,
      });
      await incrementPacketForwarded(pkt.packetId, activePeers.length);
    }
    this.emit('onRelayUpdated');
    return activePeers.length;
  }

  async flushQueuedMessagesForPeer(peerUserId: string): Promise<void> {
    if (!this.account) return;
    const contact = await getContact(this.account.id, peerUserId);
    const transport = this.getBestTransportForPeer(peerUserId, !!contact?.bluetoothOnly);
    if (!transport) return;
    const queued = await listQueuedMessagesForPeer(this.account.id, peerUserId);

    for (const msg of queued) {
      if (msg.kind === 'text') {
        await this.transmitChatMessage(msg, contact?.peerPublicKeyJwk, transport);
      } else if (msg.fileId) {
        const stored = await getStoredFile(msg.fileId);
        if (stored) {
          await this.transmitFileChunks(
            msg,
            stored.blob,
            stored.sha256,
            transport,
            contact?.peerPublicKeyJwk
          );
        }
      }
      await updateMessageStatus(msg.id, 'sent');
      this.emit('onMessageStatusChanged', msg.id);
    }
  }

  async flushRelayPacketsToPeers(): Promise<number> {
    if (!this.account || !this.relayEnabled) return 0;
    const activePeers = Array.from(this.discoveredPeers.values()).filter((p) => p.connected);
    if (activePeers.length === 0) return 0;
    const packets = await listActiveRelayPackets(this.account.id);
    let forwarded = 0;
    for (const pkt of packets) {
      if (pkt.hopCount < pkt.maxHops) {
        await this.sendWirePacket({
          kind: 'relay_packet',
          packet: pkt,
          senderUserId: this.account.id,
        });
        await incrementPacketForwarded(pkt.packetId, 1);
        forwarded += 1;
      }
    }
    if (forwarded > 0) {
      this.emit('onRelayUpdated');
    }
    return forwarded;
  }

  private async transmitChatMessage(
    msg: ChatMessage,
    peerPubKeyJwk: JsonWebKey | undefined,
    transport: TransportKind
  ) {
    if (!this.account) return;
    let iv: string | undefined;
    let ciphertext: string | undefined;
    let plaintextFallback: string | undefined;

    if (peerPubKeyJwk && msg.text) {
      const aesKey = await derivePeerAesKey(this.account.ecdhPrivateKeyJwk, peerPubKeyJwk);
      const enc = await encryptWithPeerKey(msg.text, aesKey);
      iv = enc.iv;
      ciphertext = enc.ciphertext;
    } else {
      plaintextFallback = msg.text;
    }

    const pkt: WirePacket = {
      kind: 'chat_message',
      messageId: msg.id,
      fromUserId: this.account.id,
      toUserId: msg.peerUserId,
      msgKind: msg.kind,
      iv,
      ciphertext,
      plaintextFallback,
      durationSec: msg.durationSec,
      createdAt: msg.createdAt,
      transport,
    };
    await this.sendWirePacket(pkt, transport);
  }

  private async transmitFileChunks(
    msg: ChatMessage,
    blob: Blob,
    plainSha256: string,
    transport: TransportKind,
    peerPubKeyJwk?: JsonWebKey
  ) {
    if (!this.account) return;
    const transferId = generateSecureId();
    const rawBuf = await blob.arrayBuffer();
    let wireBuf = rawBuf;
    let fileIv: string | undefined;
    let fileEncrypted = false;
    let wireSha256 = plainSha256;

    if (peerPubKeyJwk) {
      const aesKey = await derivePeerAesKey(this.account.ecdhPrivateKeyJwk, peerPubKeyJwk);
      const enc = await encryptBytesWithPeerKey(rawBuf, aesKey);
      wireBuf = enc.ciphertext;
      fileIv = enc.iv;
      fileEncrypted = true;
      wireSha256 = await sha256Hex(wireBuf);
    }

    const totalChunks = Math.max(1, Math.ceil(wireBuf.byteLength / FILE_CHUNK_SIZE));

    this.emit('onTransferProgress', {
      transferId,
      fileName: msg.fileName || 'file',
      totalBytes: wireBuf.byteLength,
      transferredBytes: 0,
      direction: 'send',
      status: 'active',
    });

    await this.sendWirePacket(
      {
        kind: 'file_start',
        transferId,
        messageId: msg.id,
        fromUserId: this.account.id,
        toUserId: msg.peerUserId,
        fileName: msg.fileName || 'file',
        fileMime: msg.fileMime || 'application/octet-stream',
        fileSize: wireBuf.byteLength,
        totalChunks,
        sha256: wireSha256,
        fileIv,
        fileEncrypted,
        msgKind: msg.kind,
        durationSec: msg.durationSec,
        createdAt: msg.createdAt,
        transport,
      },
      transport
    );

    for (let i = 0; i < totalChunks; i++) {
      const start = i * FILE_CHUNK_SIZE;
      const slice = wireBuf.slice(start, Math.min(wireBuf.byteLength, start + FILE_CHUNK_SIZE));
      await this.sendWirePacket(
        {
          kind: 'file_chunk',
          transferId,
          fromUserId: this.account.id,
          toUserId: msg.peerUserId,
          index: i,
          dataBase64: arrayBufferToBase64(slice),
        },
        transport
      );
      this.emit('onTransferProgress', {
        transferId,
        fileName: msg.fileName || 'file',
        totalBytes: wireBuf.byteLength,
        transferredBytes: Math.min(wireBuf.byteLength, start + slice.byteLength),
        direction: 'send',
        status: 'active',
      });
    }

    await this.sendWirePacket(
      {
        kind: 'file_end',
        transferId,
        fromUserId: this.account.id,
        toUserId: msg.peerUserId,
      },
      transport
    );

    this.emit('onTransferProgress', {
      transferId,
      fileName: msg.fileName || 'file',
      totalBytes: wireBuf.byteLength,
      transferredBytes: wireBuf.byteLength,
      direction: 'send',
      status: 'completed',
    });
  }

  private async handleWirePacket(packet: WirePacket, transport: TransportKind) {
    if (!this.account) return;

    if (packet.kind === 'presence_ping') {
      if (packet.userId === this.account.id) return;
      this.discoveredPeers.set(packet.peerId, {
        peerId: packet.peerId,
        peerUserId: packet.userId,
        fullName: packet.fullName,
        username: packet.username,
        deviceName: packet.deviceName,
        transport,
        publicKeyJwk: packet.publicKeyJwk,
        lastSeenAt: Date.now(),
        connected: true,
        signalNote:
          transport === 'broadcast'
            ? 'Local browser peer channel'
            : transport === 'webrtc'
            ? 'WebRTC peer-to-peer'
            : 'Bluetooth GATT',
      });
      this.emit('onPeersUpdated');

      // Reply with pong
      const pong: WirePacket = {
        kind: 'presence_pong',
        peerId: this.localPeerId,
        userId: this.account.id,
        fullName: this.account.fullName,
        username: this.account.username,
        deviceName: this.deviceName,
        publicKeyJwk: this.account.ecdhPublicKeyJwk,
        targetPeerId: packet.peerId,
        timestamp: Date.now(),
      };
      await this.sendWirePacket(pong, transport);

      // If already a saved contact, flush queued messages & relay packets
      const existingContact = await getContact(this.account.id, packet.userId);
      if (existingContact) {
        await savePairedContact({
          ownerUserId: this.account.id,
          peerUserId: packet.userId,
          fullName: packet.fullName,
          username: packet.username,
          peerPublicKeyJwk: packet.publicKeyJwk,
          deviceName: packet.deviceName,
          transport,
        });
        await this.flushQueuedMessagesForPeer(packet.userId);
        await this.flushRelayPacketsToPeers();
      }
      return;
    }

    if (packet.kind === 'presence_pong') {
      if (packet.userId === this.account.id) return;
      if (packet.targetPeerId && packet.targetPeerId !== this.localPeerId) return;
      this.discoveredPeers.set(packet.peerId, {
        peerId: packet.peerId,
        peerUserId: packet.userId,
        fullName: packet.fullName,
        username: packet.username,
        deviceName: packet.deviceName,
        transport,
        publicKeyJwk: packet.publicKeyJwk,
        lastSeenAt: Date.now(),
        connected: true,
        signalNote:
          transport === 'broadcast'
            ? 'Local browser peer channel'
            : transport === 'webrtc'
            ? 'WebRTC peer-to-peer'
            : 'Bluetooth GATT',
      });
      this.emit('onPeersUpdated');
      return;
    }

    if (packet.kind === 'pair_request') {
      if (packet.toUserId !== this.account.id) return;
      if (isUserBlocked(this.account.id, packet.fromUserId)) return;
      const req: PairingRequest = {
        id: packet.requestId,
        fromUserId: packet.fromUserId,
        fromName: packet.fromName,
        fromUsername: packet.fromUsername,
        fromDeviceName: packet.fromDeviceName,
        fromPublicKeyJwk: packet.fromPublicKeyJwk,
        toUserId: packet.toUserId,
        transport,
        createdAt: packet.createdAt,
        status: 'pending',
      };
      this.incomingRequests.set(req.id, req);
      this.emit('onPairingRequest', req);
      return;
    }

    if (packet.kind === 'pair_response') {
      if (packet.toUserId !== this.account.id) return;
      if (packet.accepted) {
        await savePairedContact({
          ownerUserId: this.account.id,
          peerUserId: packet.fromUserId,
          fullName: packet.fromName,
          username: packet.fromUsername,
          peerPublicKeyJwk: packet.fromPublicKeyJwk,
          deviceName: packet.fromDeviceName,
          transport,
        });
        await this.flushQueuedMessagesForPeer(packet.fromUserId);
        await this.flushRelayPacketsToPeers();
      }
      this.emit('onPairingResolved', packet.fromUserId, packet.accepted);
      return;
    }

    if (packet.kind === 'chat_message') {
      if (packet.toUserId !== this.account.id) return;
      if (isUserBlocked(this.account.id, packet.fromUserId)) return;
      const contact = await getContact(this.account.id, packet.fromUserId);
      let text = packet.plaintextFallback || '';
      let encrypted = false;
      if (packet.iv && packet.ciphertext && contact?.peerPublicKeyJwk) {
        try {
          const aesKey = await derivePeerAesKey(
            this.account.ecdhPrivateKeyJwk,
            contact.peerPublicKeyJwk
          );
          text = await decryptWithPeerKey(packet.iv, packet.ciphertext, aesKey);
          encrypted = true;
        } catch {
          text = '[Encrypted message could not be decrypted]';
        }
      }

      const msg: ChatMessage = {
        id: packet.messageId,
        ownerUserId: this.account.id,
        contactId: `${this.account.id}::${packet.fromUserId}`,
        peerUserId: packet.fromUserId,
        senderUserId: packet.fromUserId,
        kind: packet.msgKind,
        text,
        durationSec: packet.durationSec,
        encrypted,
        transport,
        status: 'delivered',
        createdAt: packet.createdAt,
        deliveredAt: Date.now(),
      };
      await saveMessage(msg);
      this.emit('onMessageReceived', msg);

      // Send delivery ACK
      await this.sendWirePacket(
        {
          kind: 'delivery_ack',
          messageId: packet.messageId,
          fromUserId: this.account.id,
          toUserId: packet.fromUserId,
          ackType: 'delivered',
          timestamp: Date.now(),
        },
        transport
      );
      return;
    }

    if (packet.kind === 'delivery_ack') {
      if (packet.toUserId !== this.account.id) return;
      await updateMessageStatus(packet.messageId, packet.ackType, packet.timestamp);
      this.emit('onMessageStatusChanged', packet.messageId);
      return;
    }

    if (packet.kind === 'file_start') {
      if (packet.toUserId !== this.account.id) return;
      if (isUserBlocked(this.account.id, packet.fromUserId)) return;
      this.incomingFiles.set(packet.transferId, {
        transferId: packet.transferId,
        messageId: packet.messageId,
        fromUserId: packet.fromUserId,
        fileName: packet.fileName,
        fileMime: packet.fileMime,
        fileSize: packet.fileSize,
        totalChunks: packet.totalChunks,
        sha256: packet.sha256,
        fileIv: packet.fileIv,
        fileEncrypted: packet.fileEncrypted,
        msgKind: packet.msgKind,
        durationSec: packet.durationSec,
        createdAt: packet.createdAt,
        transport,
        chunks: new Array<string>(packet.totalChunks),
        receivedCount: 0,
      });
      this.emit('onTransferProgress', {
        transferId: packet.transferId,
        fileName: packet.fileName,
        totalBytes: packet.fileSize,
        transferredBytes: 0,
        direction: 'receive',
        status: 'active',
      });
      return;
    }

    if (packet.kind === 'file_chunk') {
      if (packet.toUserId !== this.account.id) return;
      const buf = this.incomingFiles.get(packet.transferId);
      if (!buf) return;
      buf.chunks[packet.index] = packet.dataBase64;
      buf.receivedCount += 1;
      const approxBytes = Math.min(buf.fileSize, buf.receivedCount * FILE_CHUNK_SIZE);
      this.emit('onTransferProgress', {
        transferId: buf.transferId,
        fileName: buf.fileName,
        totalBytes: buf.fileSize,
        transferredBytes: approxBytes,
        direction: 'receive',
        status: 'active',
      });
      return;
    }

    if (packet.kind === 'file_end') {
      if (packet.toUserId !== this.account.id) return;
      const buf = this.incomingFiles.get(packet.transferId);
      if (!buf) return;
      this.incomingFiles.delete(packet.transferId);

      const parts = buf.chunks.map((c) => base64ToUint8Array(c || ''));
      const wireBlob = new Blob(parts.map((p) => p.buffer as ArrayBuffer), { type: buf.fileMime });
      const wireBuf = await wireBlob.arrayBuffer();
      const actualSha = await sha256Hex(wireBuf);
      if (actualSha !== buf.sha256) {
        this.emit('onTransferProgress', {
          transferId: buf.transferId,
          fileName: buf.fileName,
          totalBytes: buf.fileSize,
          transferredBytes: buf.fileSize,
          direction: 'receive',
          status: 'failed',
        });
        return;
      }

      const contact = await getContact(this.account.id, buf.fromUserId);
      let finalBlob = wireBlob;
      let fileEncrypted = false;
      if (buf.fileEncrypted && buf.fileIv && contact?.peerPublicKeyJwk) {
        try {
          const aesKey = await derivePeerAesKey(
            this.account.ecdhPrivateKeyJwk,
            contact.peerPublicKeyJwk
          );
          const plainBuf = await decryptBytesWithPeerKey(buf.fileIv, wireBuf, aesKey);
          finalBlob = new Blob([plainBuf], { type: buf.fileMime });
          fileEncrypted = true;
        } catch {
          this.emit('onTransferProgress', {
            transferId: buf.transferId,
            fileName: buf.fileName,
            totalBytes: buf.fileSize,
            transferredBytes: buf.fileSize,
            direction: 'receive',
            status: 'failed',
          });
          return;
        }
      }

      const savedFile = await saveFileToStore({
        ownerUserId: this.account.id,
        contactId: `${this.account.id}::${buf.fromUserId}`,
        peerName: contact?.fullName,
        direction: 'received',
        name: buf.fileName,
        mimeType: buf.fileMime,
        blob: finalBlob,
      });

      const msg: ChatMessage = {
        id: buf.messageId,
        ownerUserId: this.account.id,
        contactId: `${this.account.id}::${buf.fromUserId}`,
        peerUserId: buf.fromUserId,
        senderUserId: buf.fromUserId,
        kind: buf.msgKind,
        fileId: savedFile.id,
        fileName: savedFile.name,
        fileMime: savedFile.mimeType,
        fileSize: savedFile.size,
        durationSec: buf.durationSec,
        encrypted: fileEncrypted,
        transport: buf.transport,
        status: 'delivered',
        createdAt: buf.createdAt,
        deliveredAt: Date.now(),
      };
      await saveMessage(msg);
      this.emit('onMessageReceived', msg);
      this.emit('onTransferProgress', {
        transferId: buf.transferId,
        fileName: buf.fileName,
        totalBytes: buf.fileSize,
        transferredBytes: buf.fileSize,
        direction: 'receive',
        status: 'completed',
      });

      await this.sendWirePacket(
        {
          kind: 'delivery_ack',
          messageId: buf.messageId,
          fromUserId: this.account.id,
          toUserId: buf.fromUserId,
          ackType: 'delivered',
          timestamp: Date.now(),
        },
        buf.transport
      );
      return;
    }

    if (packet.kind === 'relay_packet') {
      if (packet.senderUserId === this.account.id) return;
      const { accepted, packet: storedPkt } = await acceptIncomingRelayPacket(
        this.account.id,
        this.account.username,
        packet.packet
      );
      if (!accepted || !storedPkt) return;

      if (storedPkt.type === 'emergency') {
        try {
          const rawAlert = JSON.parse(storedPkt.payloadJson) as EmergencyAlert;
          const incomingAlert: EmergencyAlert = {
            ...rawAlert,
            id: storedPkt.packetId,
            ownerUserId: this.account.id,
            direction: storedPkt.hopCount > 1 ? 'relayed' : 'incoming',
            status: 'forwarded',
            hopCount: storedPkt.hopCount,
            relayedBy: storedPkt.relayedBy,
          };
          await saveIncomingEmergencyAlert(incomingAlert);
          this.emit('onEmergencyReceived', incomingAlert);
        } catch {
          // Ignore invalid emergency payload
        }
      }

      if (this.relayEnabled && storedPkt.hopCount < storedPkt.maxHops) {
        await this.sendWirePacket({
          kind: 'relay_packet',
          packet: storedPkt,
          senderUserId: this.account.id,
        });
        await incrementPacketForwarded(storedPkt.packetId, 1);
      }
      this.emit('onRelayUpdated');
    }
  }
}

export const peerTransport = new PeerTransportManager();
