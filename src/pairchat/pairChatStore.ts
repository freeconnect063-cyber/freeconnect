import {
  isUserBlocked,
  savePairedContact,
} from '../contacts/contactStore';
import { peerTransport } from '../messaging/peerTransport';
import {
  computePairVerificationChallenge,
  generateSalt,
} from '../security/crypto';
import { getPlatformCapabilities } from '../services/platform';
import type {
  DiscoveredPeer,
  PairCodeInfo,
  PairCodeRequestItem,
  PairingHistoryEntry,
  PairSessionRecord,
  UserAccount,
  VerifiedPartnerInfo,
} from '../types';

export interface PairChallengeData {
  safetyCode: string;
  verificationPhrase: string;
  verificationTag: string;
}

export interface PairChatState {
  registered: boolean;
  wsConnected: boolean;
  activeCode: PairCodeInfo | null;
  pendingRequests: PairCodeRequestItem[];
  outgoingRequests: PairCodeRequestItem[];
  sessions: PairSessionRecord[];
  challenges: Record<string, PairChallengeData>;
  history: PairingHistoryEntry[];
  lastDeclinedNotice: { byName: string; byUsername: string; at: number } | null;
  error: string | null;
}

type StateListener = (state: PairChatState) => void;

const STUN_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

function randomHexNonce(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function historyStorageKey(userId: string): string {
  return `fc_pair_history_${userId}`;
}

function loadHistory(userId: string): PairingHistoryEntry[] {
  try {
    const raw = localStorage.getItem(historyStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PairingHistoryEntry[]) : [];
  } catch {
    return [];
  }
}

function saveHistory(userId: string, entries: PairingHistoryEntry[]) {
  try {
    localStorage.setItem(historyStorageKey(userId), JSON.stringify(entries.slice(0, 80)));
  } catch {
    // Best effort
  }
}

export class PairChatManager {
  private account: UserAccount | null = null;
  private pairToken: string | null = null;
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private pollTimer: number | null = null;
  private stopped = true;
  private rtcPeers = new Map<string, RTCPeerConnection>();
  private rtcInitiatedSessions = new Set<string>();
  private pendingIce = new Map<string, RTCIceCandidateInit[]>();
  private listeners = new Set<StateListener>();

  private state: PairChatState = {
    registered: false,
    wsConnected: false,
    activeCode: null,
    pendingRequests: [],
    outgoingRequests: [],
    sessions: [],
    challenges: {},
    history: [],
    lastDeclinedNotice: null,
    error: null,
  };

  getState(): PairChatState {
    return this.state;
  }

  subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private setState(patch: Partial<PairChatState>) {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) {
      l(this.state);
    }
  }

  private getPartnerInfo(session: PairSessionRecord): {
    partnerUserId: string;
    partnerName: string;
    partnerUsername: string;
    partnerPubKey: JsonWebKey;
  } | null {
    if (!this.account) return null;
    if (session.peerAUserId === this.account.id) {
      return {
        partnerUserId: session.peerBUserId,
        partnerName: session.peerBName,
        partnerUsername: session.peerBUsername,
        partnerPubKey: session.peerBPublicKeyJwk,
      };
    }
    if (session.peerBUserId === this.account.id) {
      return {
        partnerUserId: session.peerAUserId,
        partnerName: session.peerAName,
        partnerUsername: session.peerAUsername,
        partnerPubKey: session.peerAPublicKeyJwk,
      };
    }
    return null;
  }

  private async ensureChallengeForSession(
    session: PairSessionRecord
  ): Promise<PairChallengeData | null> {
    if (!this.account) return null;
    if (this.state.challenges[session.sessionId]) {
      return this.state.challenges[session.sessionId];
    }
    const partner = this.getPartnerInfo(session);
    if (!partner) return null;
    const challenge = await computePairVerificationChallenge(
      this.account.ecdhPrivateKeyJwk,
      partner.partnerPubKey,
      session.sessionId,
      session.nonceA,
      session.nonceB
    );
    this.setState({
      challenges: {
        ...this.state.challenges,
        [session.sessionId]: challenge,
      },
    });
    return challenge;
  }

  private upsertHistoryForSession(session: PairSessionRecord, safetyCode?: string) {
    if (!this.account) return;
    const partner = this.getPartnerInfo(session);
    if (!partner) return;

    const current = [...this.state.history];
    const idx = current.findIndex((h) => h.sessionId === session.sessionId);
    const status: PairingHistoryEntry['status'] =
      session.pairingStatus === 'active' ? 'active' : 'disconnected';

    if (idx >= 0) {
      current[idx] = {
        ...current[idx],
        transportMode: session.transportMode,
        status,
        safetyCode: safetyCode || current[idx].safetyCode,
        endedAt: session.endedAt ?? current[idx].endedAt,
      };
    } else if (session.pairingStatus === 'active' || session.endedAt) {
      current.unshift({
        id: `hist_${session.sessionId}`,
        sessionId: session.sessionId,
        peerUserId: partner.partnerUserId,
        peerName: partner.partnerName,
        peerUsername: partner.partnerUsername,
        transportMode: session.transportMode,
        status,
        safetyCode,
        startedAt: session.startedAt || session.createdAt,
        endedAt: session.endedAt,
      });
    }

    saveHistory(this.account.id, current);
    this.setState({ history: current });
  }

  async start(account: UserAccount) {
    this.stop();
    this.account = account;
    this.stopped = false;

    const history = loadHistory(account.id);
    this.setState({
      history,
      error: null,
      lastDeclinedNotice: null,
    });

    await this.registerAndConnect();

    // Periodic light refresh when online so missed WS frames self-heal
    this.pollTimer = window.setInterval(() => {
      if (!this.stopped && this.pairToken && navigator.onLine) {
        void this.refreshInbox();
      }
    }, 15000);
  }

  stop() {
    this.stopped = true;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }
    for (const pc of this.rtcPeers.values()) {
      try {
        pc.close();
      } catch {
        // Ignore close errors
      }
    }
    this.rtcPeers.clear();
    this.rtcInitiatedSessions.clear();
    this.pendingIce.clear();
    this.pairToken = null;
    this.account = null;
    this.setState({
      registered: false,
      wsConnected: false,
      activeCode: null,
      pendingRequests: [],
      outgoingRequests: [],
      sessions: [],
      challenges: {},
      history: [],
      lastDeclinedNotice: null,
      error: null,
    });
  }

  async registerAndConnect(): Promise<boolean> {
    if (!this.account || this.stopped) return false;
    try {
      const cap = getPlatformCapabilities();
      const res = await fetch('/api/pair-chat/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: this.account.id,
          fullName: this.account.fullName,
          username: this.account.username,
          publicKeyJwk: this.account.ecdhPublicKeyJwk,
          deviceLabel: `${cap.os} · ${cap.browserName}`,
        }),
      });
      if (!res.ok) {
        return false;
      }
      const data = (await res.json()) as { pairToken: string };
      this.pairToken = data.pairToken;
      this.setState({ registered: true, error: null });
      this.openWebSocket();
      await this.refreshInbox();
      return true;
    } catch {
      // Offline launch: stay usable locally without throwing
      this.setState({ registered: false, wsConnected: false });
      return false;
    }
  }

  private openWebSocket() {
    if (this.stopped || !this.pairToken) return;
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.close();
    }

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws/pair-chat`);
    this.ws = ws;

    ws.onopen = () => {
      if (this.pairToken) {
        ws.send(JSON.stringify({ type: 'join', pairToken: this.pairToken }));
      }
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as Record<string, unknown>;
        void this.handleWsEvent(msg);
      } catch {
        // Ignore malformed event
      }
    };

    ws.onclose = () => {
      this.setState({ wsConnected: false });
      if (!this.stopped && this.pairToken) {
        this.reconnectTimer = window.setTimeout(() => {
          this.openWebSocket();
        }, 3500);
      }
    };
  }

  private async handleWsEvent(msg: Record<string, unknown>) {
    if (!this.account) return;

    if (msg.type === 'joined') {
      this.setState({ wsConnected: true });
      await this.refreshInbox();
      return;
    }

    if (msg.type === 'pair_request_received') {
      const req = msg.request as PairCodeRequestItem;
      if (isUserBlocked(this.account.id, req.fromUserId)) {
        return;
      }
      const exists = this.state.pendingRequests.some((r) => r.requestId === req.requestId);
      if (!exists) {
        this.setState({
          pendingRequests: [req, ...this.state.pendingRequests],
        });
      }
      return;
    }

    if (msg.type === 'pair_request_declined') {
      const requestId = String(msg.requestId || '');
      this.setState({
        outgoingRequests: this.state.outgoingRequests.filter((r) => r.requestId !== requestId),
        lastDeclinedNotice: {
          byName: String(msg.byName || 'Partner'),
          byUsername: String(msg.byUsername || ''),
          at: Date.now(),
        },
      });
      return;
    }

    if (msg.type === 'pair_session_created' || msg.type === 'pair_session_updated') {
      const session = msg.session as PairSessionRecord;
      await this.syncSessionSideEffects(session);
      return;
    }

    if (msg.type === 'rtc_signal') {
      await this.handleIncomingRtcSignal(
        String(msg.fromUserId || ''),
        String(msg.sessionId || ''),
        String(msg.signalType || ''),
        msg.payload
      );
    }
  }

  private async syncSessionSideEffects(session: PairSessionRecord) {
    if (!this.account) return;
    const nextSessions = [
      session,
      ...this.state.sessions.filter((s) => s.sessionId !== session.sessionId),
    ].sort((a, b) => b.createdAt - a.createdAt);

    // Clear active code or matching request once session moves forward
    const remainingPending = this.state.pendingRequests.filter((r) => r.code !== session.code);
    const remainingOutgoing = this.state.outgoingRequests.filter((r) => r.code !== session.code);
    const nextActiveCode =
      this.state.activeCode?.code === session.code ? null : this.state.activeCode;

    this.setState({
      sessions: nextSessions,
      pendingRequests: remainingPending,
      outgoingRequests: remainingOutgoing,
      activeCode: nextActiveCode,
    });

    const challenge = await this.ensureChallengeForSession(session);
    const partner = this.getPartnerInfo(session);

    if (session.pairingStatus === 'active' && partner) {
      await savePairedContact({
        ownerUserId: this.account.id,
        peerUserId: partner.partnerUserId,
        fullName: partner.partnerName,
        username: partner.partnerUsername,
        peerPublicKeyJwk: partner.partnerPubKey,
        deviceName: `${partner.partnerName} (Pair Chat)`,
        transport: session.transportMode,
        bluetoothOnly: session.transportMode === 'bluetooth',
      });
      this.upsertHistoryForSession(session, challenge?.safetyCode);

      if (
        session.transportMode === 'webrtc' &&
        session.peerAUserId === this.account.id &&
        !this.rtcInitiatedSessions.has(session.sessionId) &&
        !isUserBlocked(this.account.id, partner.partnerUserId)
      ) {
        this.rtcInitiatedSessions.add(session.sessionId);
        void this.initiateWebRtcOffer(session, partner);
      }
    } else if (session.pairingStatus === 'ended' && partner) {
      peerTransport.disconnectPeer(partner.partnerUserId);
      const pc = this.rtcPeers.get(session.sessionId);
      if (pc) {
        try {
          pc.close();
        } catch {
          // Ignore
        }
        this.rtcPeers.delete(session.sessionId);
      }
      this.upsertHistoryForSession(session, challenge?.safetyCode);
    }
  }

  private async initiateWebRtcOffer(
    session: PairSessionRecord,
    partner: {
      partnerUserId: string;
      partnerName: string;
      partnerUsername: string;
      partnerPubKey: JsonWebKey;
    }
  ) {
    if (!this.account || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    if (session.transportMode !== 'webrtc') return;

    const pc = new RTCPeerConnection(STUN_CONFIG);
    this.rtcPeers.set(session.sessionId, pc);

    const dc = pc.createDataChannel('freeconnect-pair', { ordered: true });
    peerTransport.attachExternalWebRTCChannel(
      session.sessionId,
      {
        peerUserId: partner.partnerUserId,
        fullName: partner.partnerName,
        username: partner.partnerUsername,
        deviceName: partner.partnerName,
        publicKeyJwk: partner.partnerPubKey,
      },
      pc,
      dc
    );

    pc.onicecandidate = (ev) => {
      if (ev.candidate && this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(
          JSON.stringify({
            type: 'rtc_signal',
            targetUserId: partner.partnerUserId,
            sessionId: session.sessionId,
            signalType: 'ice',
            payload: ev.candidate,
          })
        );
      }
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);

    this.ws.send(
      JSON.stringify({
        type: 'rtc_signal',
        targetUserId: partner.partnerUserId,
        sessionId: session.sessionId,
        signalType: 'offer',
        payload: pc.localDescription,
      })
    );
  }

  private async handleIncomingRtcSignal(
    fromUserId: string,
    sessionId: string,
    signalType: string,
    payload: unknown
  ) {
    if (!this.account || isUserBlocked(this.account.id, fromUserId)) return;
    const session = this.state.sessions.find((s) => s.sessionId === sessionId);
    if (!session || session.pairingStatus === 'ended' || session.transportMode !== 'webrtc') {
      return;
    }
    const partner = this.getPartnerInfo(session);
    if (!partner || partner.partnerUserId !== fromUserId) return;

    if (signalType === 'offer') {
      const existing = this.rtcPeers.get(sessionId);
      if (existing) {
        try {
          existing.close();
        } catch {
          // Ignore
        }
      }
      const pc = new RTCPeerConnection(STUN_CONFIG);
      this.rtcPeers.set(sessionId, pc);

      pc.ondatachannel = (event) => {
        peerTransport.attachExternalWebRTCChannel(
          session.sessionId,
          {
            peerUserId: partner.partnerUserId,
            fullName: partner.partnerName,
            username: partner.partnerUsername,
            deviceName: partner.partnerName,
            publicKeyJwk: partner.partnerPubKey,
          },
          pc,
          event.channel
        );
      };

      pc.onicecandidate = (ev) => {
        if (ev.candidate && this.ws && this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(
            JSON.stringify({
              type: 'rtc_signal',
              targetUserId: fromUserId,
              sessionId,
              signalType: 'ice',
              payload: ev.candidate,
            })
          );
        }
      };

      await pc.setRemoteDescription(new RTCSessionDescription(payload as RTCSessionDescriptionInit));
      const queuedIce = this.pendingIce.get(sessionId) || [];
      this.pendingIce.delete(sessionId);
      for (const c of queuedIce) {
        await pc.addIceCandidate(new RTCIceCandidate(c));
      }

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      this.ws?.send(
        JSON.stringify({
          type: 'rtc_signal',
          targetUserId: fromUserId,
          sessionId,
          signalType: 'answer',
          payload: pc.localDescription,
        })
      );
      return;
    }

    if (signalType === 'answer') {
      const pc = this.rtcPeers.get(sessionId);
      if (!pc) return;
      await pc.setRemoteDescription(new RTCSessionDescription(payload as RTCSessionDescriptionInit));
      const queuedIce = this.pendingIce.get(sessionId) || [];
      this.pendingIce.delete(sessionId);
      for (const c of queuedIce) {
        await pc.addIceCandidate(new RTCIceCandidate(c));
      }
      return;
    }

    if (signalType === 'ice' && payload) {
      const pc = this.rtcPeers.get(sessionId);
      if (!pc || !pc.remoteDescription) {
        const q = this.pendingIce.get(sessionId) || [];
        q.push(payload as RTCIceCandidateInit);
        this.pendingIce.set(sessionId, q);
      } else {
        await pc.addIceCandidate(new RTCIceCandidate(payload as RTCIceCandidateInit));
      }
    }
  }

  private async authedFetch(url: string, init?: RequestInit): Promise<Response> {
    if (!this.pairToken) {
      const ok = await this.registerAndConnect();
      if (!ok || !this.pairToken) {
        throw new Error('Pair Chat signaling server is unreachable right now.');
      }
    }
    const headers = new Headers(init?.headers || {});
    headers.set('Authorization', `Bearer ${this.pairToken}`);
    if (init?.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    let res = await fetch(url, { ...init, headers });
    if (res.status === 401) {
      const reauthed = await this.registerAndConnect();
      if (reauthed && this.pairToken) {
        headers.set('Authorization', `Bearer ${this.pairToken}`);
        res = await fetch(url, { ...init, headers });
      }
    }
    return res;
  }

  async refreshInbox() {
    if (!this.account || !this.pairToken) return;
    try {
      const res = await this.authedFetch('/api/pair-chat/inbox');
      if (!res.ok) return;
      const data = (await res.json()) as {
        activeCode: PairCodeInfo | null;
        pendingRequests: PairCodeRequestItem[];
        outgoingRequests: PairCodeRequestItem[];
        sessions: PairSessionRecord[];
      };

      const filteredPending = data.pendingRequests.filter(
        (r) => !isUserBlocked(this.account!.id, r.fromUserId)
      );

      this.setState({
        activeCode: data.activeCode,
        pendingRequests: filteredPending,
        outgoingRequests: data.outgoingRequests,
        sessions: data.sessions,
      });

      for (const s of data.sessions) {
        await this.syncSessionSideEffects(s);
      }
    } catch {
      // Offline / unreachable
    }
  }

  async createPairingCode(ttlMinutes = 10): Promise<PairCodeInfo> {
    const res = await this.authedFetch('/api/pair-chat/code/create', {
      method: 'POST',
      body: JSON.stringify({ ttlMinutes }),
    });
    const data = (await res.json()) as { code?: PairCodeInfo; error?: string };
    if (!res.ok || !data.code) {
      throw new Error(data.error || 'Could not generate pairing code.');
    }
    this.setState({ activeCode: data.code, error: null });
    return data.code;
  }

  async cancelPairingCode(): Promise<void> {
    if (!this.state.activeCode) return;
    const code = this.state.activeCode.code;
    await this.authedFetch('/api/pair-chat/code/cancel', {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
    this.setState({ activeCode: null });
  }

  async verifyPartnerCode(rawCode: string): Promise<VerifiedPartnerInfo> {
    if (!this.account) throw new Error('Not signed in.');
    const normalized = rawCode.trim().toUpperCase();
    const res = await this.authedFetch('/api/pair-chat/code/verify', {
      method: 'POST',
      body: JSON.stringify({ code: normalized }),
    });
    const data = (await res.json()) as { partner?: VerifiedPartnerInfo; error?: string };
    if (!res.ok || !data.partner) {
      throw new Error(data.error || 'Invalid pairing code.');
    }
    if (isUserBlocked(this.account.id, data.partner.ownerUserId)) {
      throw new Error('This user is in your local block list.');
    }
    return data.partner;
  }

  async submitPairRequest(code: string): Promise<PairCodeRequestItem> {
    const nonceB = `${randomHexNonce(16)}_${generateSalt(4)}`;
    const res = await this.authedFetch('/api/pair-chat/request', {
      method: 'POST',
      body: JSON.stringify({ code: code.trim().toUpperCase(), nonceB }),
    });
    const data = (await res.json()) as { request?: PairCodeRequestItem; error?: string };
    if (!res.ok || !data.request) {
      throw new Error(data.error || 'Could not send pairing request.');
    }
    this.setState({
      outgoingRequests: [data.request, ...this.state.outgoingRequests],
      lastDeclinedNotice: null,
    });
    return data.request;
  }

  async respondToPairRequest(
    requestId: string,
    accept: boolean,
    transportMode: 'bluetooth' | 'webrtc' = 'webrtc'
  ): Promise<PairSessionRecord | null> {
    const nonceA = accept ? `${randomHexNonce(16)}_${generateSalt(4)}` : '';
    const res = await this.authedFetch('/api/pair-chat/request/respond', {
      method: 'POST',
      body: JSON.stringify({ requestId, accept, nonceA, transportMode }),
    });
    const data = (await res.json()) as {
      accepted?: boolean;
      session?: PairSessionRecord;
      error?: string;
    };
    if (!res.ok) {
      throw new Error(data.error || 'Failed to respond to pairing request.');
    }

    this.setState({
      pendingRequests: this.state.pendingRequests.filter((r) => r.requestId !== requestId),
    });

    if (data.session) {
      await this.syncSessionSideEffects(data.session);
      return data.session;
    }
    return null;
  }

  async confirmSessionChallenge(
    sessionId: string,
    transportMode: 'bluetooth' | 'webrtc'
  ): Promise<PairSessionRecord> {
    const session = this.state.sessions.find((s) => s.sessionId === sessionId);
    if (!session) throw new Error('Session not found.');
    const challenge = await this.ensureChallengeForSession(session);
    if (!challenge) throw new Error('Could not compute cryptographic challenge.');

    const res = await this.authedFetch('/api/pair-chat/session/confirm', {
      method: 'POST',
      body: JSON.stringify({
        sessionId,
        verificationTag: challenge.verificationTag,
        transportMode,
      }),
    });
    const data = (await res.json()) as { session?: PairSessionRecord; error?: string };
    if (!res.ok || !data.session) {
      throw new Error(data.error || 'Mutual verification failed.');
    }
    await this.syncSessionSideEffects(data.session);
    return data.session;
  }

  async connectBluetoothForPartner(): Promise<DiscoveredPeer | null> {
    const caps = getPlatformCapabilities();
    if (!caps.webBluetoothSupported) {
      throw new Error(caps.webBluetoothReason || 'Web Bluetooth is not supported on this browser.');
    }
    return peerTransport.connectBluetoothPeer();
  }

  async endPairSession(sessionId: string, peerUserId: string, reason = 'Disconnected by user') {
    peerTransport.disconnectPeer(peerUserId);
    const pc = this.rtcPeers.get(sessionId);
    if (pc) {
      try {
        pc.close();
      } catch {
        // Ignore
      }
      this.rtcPeers.delete(sessionId);
    }
    try {
      const res = await this.authedFetch('/api/pair-chat/session/end', {
        method: 'POST',
        body: JSON.stringify({ sessionId, reason }),
      });
      if (res.ok) {
        const data = (await res.json()) as { session: PairSessionRecord };
        await this.syncSessionSideEffects(data.session);
        return;
      }
    } catch {
      // Update locally even if offline
    }

    if (this.account) {
      const updatedHistory = this.state.history.map((h) =>
        h.sessionId === sessionId
          ? { ...h, status: 'disconnected' as const, endedAt: Date.now() }
          : h
      );
      saveHistory(this.account.id, updatedHistory);
      this.setState({ history: updatedHistory });
    }
  }

  async reconnectPartner(
    peerUserId: string,
    transportMode: 'bluetooth' | 'webrtc',
    activeSessionId?: string
  ): Promise<string> {
    if (transportMode === 'bluetooth') {
      const peer = await this.connectBluetoothForPartner();
      return peer
        ? `Bluetooth GATT connected to ${peer.deviceName}.`
        : 'Bluetooth device prompt closed.';
    }
    if (activeSessionId) {
      const session = this.state.sessions.find(
        (s) => s.sessionId === activeSessionId && s.pairingStatus === 'active'
      );
      if (session) {
        const partner = this.getPartnerInfo(session);
        if (partner) {
          this.rtcInitiatedSessions.delete(session.sessionId);
          await this.initiateWebRtcOffer(session, partner);
          return `Re-establishing WebRTC P2P channel with @${partner.partnerUsername}...`;
        }
      }
    }
    throw new Error(
      'Previous Pair Chat session ended. Generate or enter a new pairing code to start a fresh verified session, or use Nearby Devices manual WebRTC when completely offline.'
    );
  }

  async reportPartner(reportedUsername: string, reason: string): Promise<void> {
    const res = await this.authedFetch('/api/pair-chat/report', {
      method: 'POST',
      body: JSON.stringify({ reportedUsername, reason }),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error || 'Could not submit report.');
    }
  }

  deleteHistoryEntry(entryId: string) {
    if (!this.account) return;
    const next = this.state.history.filter((h) => h.id !== entryId);
    saveHistory(this.account.id, next);
    this.setState({ history: next });
  }

  clearLastDeclinedNotice() {
    this.setState({ lastDeclinedNotice: null });
  }
}

export const pairChatManager = new PairChatManager();
