import crypto from 'node:crypto';
import fs from 'node:fs';
import type { IncomingMessage } from 'node:http';
import path from 'node:path';
import type { Duplex } from 'node:stream';
import type { Express, Request, Response } from 'express';
import { WebSocket, WebSocketServer } from 'ws';

interface PublicProfileRecord {
  userId: string;
  fullName: string;
  username: string;
  publicKeyJwk: Record<string, unknown>;
  publicKeyThumbprint: string;
  deviceLabel: string;
  registeredAt: number;
  lastSeenAt: number;
}

interface PairingCodeRecord {
  code: string;
  ownerUserId: string;
  createdAt: number;
  expiresAt: number;
  ttlMinutes: number;
  status: 'active' | 'claimed' | 'expired' | 'cancelled';
  claimedByUserId?: string;
}

interface PairRequestRecord {
  requestId: string;
  code: string;
  fromUserId: string;
  fromName: string;
  fromUsername: string;
  fromDeviceLabel: string;
  fromPublicKeyJwk: Record<string, unknown>;
  toUserId: string;
  toName: string;
  toUsername: string;
  nonceB: string;
  createdAt: number;
  expiresAt: number;
  status: 'pending' | 'accepted' | 'declined' | 'expired';
}

interface PairSessionServerRecord {
  sessionId: string;
  code: string;
  peerAUserId: string;
  peerAName: string;
  peerAUsername: string;
  peerAPublicKeyJwk: Record<string, unknown>;
  peerBUserId: string;
  peerBName: string;
  peerBUsername: string;
  peerBPublicKeyJwk: Record<string, unknown>;
  nonceA: string;
  nonceB: string;
  peerAConfirmed: boolean;
  peerBConfirmed: boolean;
  peerATag?: string;
  peerBTag?: string;
  transportMode: 'bluetooth' | 'webrtc';
  pairingStatus: 'verifying' | 'active' | 'ended';
  technicalStatus: string;
  startedAt?: number;
  endedAt?: number;
  createdAt: number;
}

interface PrivacyReportRecord {
  reportId: string;
  reportedUsername: string;
  reason: string;
  createdAt: number;
}

interface AdminAuthStored {
  saltHex: string;
  hashHex: string;
  claimedAt: number;
}

interface PersistedPairStore {
  profiles: Record<string, PublicProfileRecord>;
  codes: Record<string, PairingCodeRecord>;
  requests: Record<string, PairRequestRecord>;
  sessions: Record<string, PairSessionServerRecord>;
  reports: PrivacyReportRecord[];
  stats: {
    totalPairingCodesIssued: number;
    rejectedCodeAttempts: number;
  };
}

const DATA_DIR = path.resolve(process.cwd(), '.data');
const PAIR_STORE_FILE = path.resolve(DATA_DIR, 'pair-chat-store.json');
const ADMIN_AUTH_FILE = path.resolve(DATA_DIR, 'admin-auth.json');

const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const PAIR_CODE_RE = /^FC-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}$/;
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{8,80}$/;

function sanitizeText(val: unknown, maxLen = 80): string {
  if (typeof val !== 'string') return '';
  return val.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, maxLen);
}

function canonicalThumbprint(jwk: Record<string, unknown>): string {
  const minimal = {
    crv: String(jwk.crv || ''),
    kty: String(jwk.kty || ''),
    x: String(jwk.x || ''),
    y: String(jwk.y || ''),
  };
  return crypto.createHash('sha256').update(JSON.stringify(minimal), 'utf8').digest('hex');
}

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

function timingSafeStrEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function generateSecurePairCode(existingActive: Set<string>): string {
  for (let attempt = 0; attempt < 25; attempt++) {
    const bytes = crypto.randomBytes(8);
    let chars = '';
    for (let i = 0; i < 8; i++) {
      chars += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    }
    const candidate = `FC-${chars.slice(0, 4)}-${chars.slice(4, 8)}`;
    if (!existingActive.has(candidate)) {
      return candidate;
    }
  }
  const extra = crypto.randomBytes(8);
  let chars = '';
  for (let i = 0; i < 8; i++) {
    chars += CODE_ALPHABET[extra[i] % CODE_ALPHABET.length];
  }
  return `FC-${chars.slice(0, 4)}-${chars.slice(4, 8)}`;
}

function loadStore(): PersistedPairStore {
  const empty: PersistedPairStore = {
    profiles: {},
    codes: {},
    requests: {},
    sessions: {},
    reports: [],
    stats: {
      totalPairingCodesIssued: 0,
      rejectedCodeAttempts: 0,
    },
  };
  try {
    if (!PAIR_STORE_FILE.startsWith(DATA_DIR + path.sep)) return empty;
    if (!fs.existsSync(PAIR_STORE_FILE)) return empty;
    const raw = fs.readFileSync(PAIR_STORE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedPairStore>;
    return {
      profiles: parsed.profiles || {},
      codes: parsed.codes || {},
      requests: parsed.requests || {},
      sessions: parsed.sessions || {},
      reports: Array.isArray(parsed.reports) ? parsed.reports : [],
      stats: {
        totalPairingCodesIssued: Number(parsed.stats?.totalPairingCodesIssued) || 0,
        rejectedCodeAttempts: Number(parsed.stats?.rejectedCodeAttempts) || 0,
      },
    };
  } catch {
    return empty;
  }
}

function saveStore(store: PersistedPairStore) {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    if (!PAIR_STORE_FILE.startsWith(DATA_DIR + path.sep)) return;
    fs.writeFileSync(PAIR_STORE_FILE, JSON.stringify(store), 'utf8');
  } catch {
    // Best-effort local persistence
  }
}

function loadAdminAuth(): AdminAuthStored | null {
  try {
    if (!ADMIN_AUTH_FILE.startsWith(DATA_DIR + path.sep)) return null;
    if (!fs.existsSync(ADMIN_AUTH_FILE)) return null;
    const parsed = JSON.parse(fs.readFileSync(ADMIN_AUTH_FILE, 'utf8')) as AdminAuthStored;
    if (parsed && parsed.saltHex && parsed.hashHex) return parsed;
  } catch {
    // Ignore
  }
  return null;
}

function saveAdminAuth(record: AdminAuthStored) {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!ADMIN_AUTH_FILE.startsWith(DATA_DIR + path.sep)) return;
  fs.writeFileSync(ADMIN_AUTH_FILE, JSON.stringify(record), 'utf8');
}

function scryptHash(password: string, saltHex: string): Promise<string> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, Buffer.from(saltHex, 'hex'), 64, (err, derived) => {
      if (err) reject(err);
      else resolve(derived.toString('hex'));
    });
  });
}

function extractBearer(req: Request): string {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return '';
  return header.slice(7).trim();
}

export function registerPairChatAndAdminRoutes(app: Express): {
  handlePairUpgrade: (req: IncomingMessage, socket: Duplex, head: Buffer) => void;
} {
  const store = loadStore();
  const userTokens = new Map<string, string>(); // token -> userId
  const adminTokens = new Map<string, number>(); // token -> expiresAt
  const liveSockets = new Map<string, WebSocket>(); // userId -> ws

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 256 * 1024,
  });

  const pushToUser = (userId: string, event: Record<string, unknown>) => {
    const ws = liveSockets.get(userId);
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(event));
    }
  };

  const expireStaleEntities = () => {
    const now = Date.now();
    let changed = false;
    for (const c of Object.values(store.codes)) {
      if (c.status === 'active' && now >= c.expiresAt) {
        c.status = 'expired';
        changed = true;
      }
    }
    for (const r of Object.values(store.requests)) {
      if (r.status === 'pending' && now >= r.expiresAt) {
        r.status = 'expired';
        changed = true;
      }
    }
    if (changed) saveStore(store);
  };

  const requireUserToken = (req: Request, res: Response): string | null => {
    const token = extractBearer(req);
    const userId = userTokens.get(token);
    if (!userId) {
      res.status(401).json({ error: 'Authentication required for Pair Chat.' });
      return null;
    }
    return userId;
  };

  const requireAdminToken = (req: Request, res: Response): boolean => {
    const token = extractBearer(req);
    const exp = adminTokens.get(token);
    if (!exp || Date.now() > exp) {
      if (exp) adminTokens.delete(token);
      res.status(401).json({ error: 'Administrator authentication required.' });
      return false;
    }
    return true;
  };

  // ------------------------------------------------------------------
  // PAIR CHAT REST ENDPOINTS (Strict Zero-Private-Message-Content Policy)
  // ------------------------------------------------------------------

  app.post('/api/pair-chat/register', (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const userId = sanitizeText(body.userId, 80);
    const fullName = sanitizeText(body.fullName, 80);
    const username = sanitizeText(body.username, 40).toLowerCase();
    const deviceLabel = sanitizeText(body.deviceLabel, 60) || 'FreeConnect Device';
    const pubJwk =
      body.publicKeyJwk && typeof body.publicKeyJwk === 'object'
        ? (body.publicKeyJwk as Record<string, unknown>)
        : null;

    if (!SAFE_ID_RE.test(userId) || fullName.length < 2 || !username || !pubJwk || !pubJwk.x || !pubJwk.y) {
      res.status(400).json({ error: 'Invalid public profile payload.' });
      return;
    }

    const thumbprint = canonicalThumbprint(pubJwk);
    const existing = store.profiles[userId];
    if (existing && existing.publicKeyThumbprint !== thumbprint) {
      res.status(403).json({ error: 'Identity public key mismatch for registered user.' });
      return;
    }

    const now = Date.now();
    store.profiles[userId] = {
      userId,
      fullName,
      username,
      publicKeyJwk: { kty: pubJwk.kty, crv: pubJwk.crv, x: pubJwk.x, y: pubJwk.y },
      publicKeyThumbprint: thumbprint,
      deviceLabel,
      registeredAt: existing?.registeredAt || now,
      lastSeenAt: now,
    };
    saveStore(store);

    const token = crypto.randomBytes(32).toString('hex');
    userTokens.set(token, userId);

    res.json({ pairToken: token, registeredAccounts: Object.keys(store.profiles).length });
  });

  app.post('/api/pair-chat/code/create', (req: Request, res: Response) => {
    const userId = requireUserToken(req, res);
    if (!userId) return;
    expireStaleEntities();

    const body = (req.body || {}) as Record<string, unknown>;
    const ttlMinutes = Math.min(30, Math.max(1, Number(body.ttlMinutes) || 10));

    // Cancel previous active codes belonging to this user to prevent duplicate active codes
    const activeCodes = new Set<string>();
    for (const c of Object.values(store.codes)) {
      if (c.status === 'active') {
        if (c.ownerUserId === userId) {
          c.status = 'cancelled';
        } else {
          activeCodes.add(c.code);
        }
      }
    }

    const code = generateSecurePairCode(activeCodes);
    const now = Date.now();
    const record: PairingCodeRecord = {
      code,
      ownerUserId: userId,
      createdAt: now,
      expiresAt: now + ttlMinutes * 60 * 1000,
      ttlMinutes,
      status: 'active',
    };
    store.codes[code] = record;
    store.stats.totalPairingCodesIssued += 1;
    saveStore(store);

    res.json({ code: record });
  });

  app.post('/api/pair-chat/code/cancel', (req: Request, res: Response) => {
    const userId = requireUserToken(req, res);
    if (!userId) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const code = sanitizeText(body.code, 20).toUpperCase();
    const rec = store.codes[code];
    if (rec && rec.ownerUserId === userId && rec.status === 'active') {
      rec.status = 'cancelled';
      saveStore(store);
    }
    res.json({ ok: true });
  });

  app.post('/api/pair-chat/code/verify', (req: Request, res: Response) => {
    const userId = requireUserToken(req, res);
    if (!userId) return;
    expireStaleEntities();

    const body = (req.body || {}) as Record<string, unknown>;
    const code = sanitizeText(body.code, 24).toUpperCase();
    if (!PAIR_CODE_RE.test(code)) {
      store.stats.rejectedCodeAttempts += 1;
      saveStore(store);
      res.status(400).json({ error: 'Invalid pairing code format. Expected FC-XXXX-YYYY.' });
      return;
    }

    const rec = store.codes[code];
    if (!rec) {
      store.stats.rejectedCodeAttempts += 1;
      saveStore(store);
      res.status(404).json({ error: 'Pairing code not found.' });
      return;
    }
    if (rec.status === 'expired' || Date.now() >= rec.expiresAt) {
      rec.status = 'expired';
      store.stats.rejectedCodeAttempts += 1;
      saveStore(store);
      res.status(410).json({ error: 'This pairing code has expired.' });
      return;
    }
    if (rec.status === 'claimed') {
      store.stats.rejectedCodeAttempts += 1;
      saveStore(store);
      res.status(409).json({ error: 'This pairing code has already been used.' });
      return;
    }
    if (rec.status === 'cancelled') {
      store.stats.rejectedCodeAttempts += 1;
      saveStore(store);
      res.status(410).json({ error: 'This pairing code was cancelled by its owner.' });
      return;
    }
    if (rec.ownerUserId === userId) {
      res.status(400).json({ error: 'You cannot pair with your own pairing code.' });
      return;
    }

    const owner = store.profiles[rec.ownerUserId];
    if (!owner) {
      res.status(404).json({ error: 'Code owner profile is unavailable.' });
      return;
    }

    const ownerOnline = liveSockets.has(owner.userId);
    res.json({
      partner: {
        code: rec.code,
        ownerUserId: owner.userId,
        fullName: owner.fullName,
        username: owner.username,
        deviceLabel: owner.deviceLabel,
        ownerPublicKeyJwk: owner.publicKeyJwk,
        ownerOnline,
        expiresAt: rec.expiresAt,
      },
    });
  });

  app.post('/api/pair-chat/request', (req: Request, res: Response) => {
    const userId = requireUserToken(req, res);
    if (!userId) return;
    expireStaleEntities();

    const body = (req.body || {}) as Record<string, unknown>;
    const code = sanitizeText(body.code, 24).toUpperCase();
    const nonceB = sanitizeText(body.nonceB, 80);

    const rec = store.codes[code];
    if (!rec || rec.status !== 'active' || Date.now() >= rec.expiresAt) {
      store.stats.rejectedCodeAttempts += 1;
      saveStore(store);
      res.status(400).json({ error: 'Pairing code is invalid, expired, or already used.' });
      return;
    }
    if (rec.ownerUserId === userId) {
      res.status(400).json({ error: 'Cannot send a pairing request to yourself.' });
      return;
    }
    if (nonceB.length < 16) {
      res.status(400).json({ error: 'Missing cryptographic challenge nonce.' });
      return;
    }

    const fromProfile = store.profiles[userId];
    const toProfile = store.profiles[rec.ownerUserId];
    if (!fromProfile || !toProfile) {
      res.status(404).json({ error: 'User profile not found.' });
      return;
    }

    // Enforce single-use on request submission
    rec.status = 'claimed';
    rec.claimedByUserId = userId;

    const now = Date.now();
    const requestRecord: PairRequestRecord = {
      requestId: `preq_${crypto.randomBytes(12).toString('hex')}`,
      code: rec.code,
      fromUserId: fromProfile.userId,
      fromName: fromProfile.fullName,
      fromUsername: fromProfile.username,
      fromDeviceLabel: fromProfile.deviceLabel,
      fromPublicKeyJwk: fromProfile.publicKeyJwk,
      toUserId: toProfile.userId,
      toName: toProfile.fullName,
      toUsername: toProfile.username,
      nonceB,
      createdAt: now,
      expiresAt: now + 5 * 60 * 1000, // pending requests expire safely after 5 min
      status: 'pending',
    };
    store.requests[requestRecord.requestId] = requestRecord;
    saveStore(store);

    pushToUser(toProfile.userId, { type: 'pair_request_received', request: requestRecord });
    res.json({ request: requestRecord });
  });

  app.post('/api/pair-chat/request/respond', (req: Request, res: Response) => {
    const userId = requireUserToken(req, res);
    if (!userId) return;
    expireStaleEntities();

    const body = (req.body || {}) as Record<string, unknown>;
    const requestId = sanitizeText(body.requestId, 80);
    const accept = Boolean(body.accept);
    const nonceA = sanitizeText(body.nonceA, 80);
    const transportMode = body.transportMode === 'bluetooth' ? 'bluetooth' : 'webrtc';

    const reqRec = store.requests[requestId];
    if (!reqRec || reqRec.toUserId !== userId) {
      res.status(404).json({ error: 'Pairing request not found.' });
      return;
    }
    if (reqRec.status !== 'pending') {
      res.status(409).json({ error: `Pairing request is already ${reqRec.status}.` });
      return;
    }
    if (Date.now() >= reqRec.expiresAt) {
      reqRec.status = 'expired';
      saveStore(store);
      res.status(410).json({ error: 'Pairing request expired.' });
      return;
    }

    if (!accept) {
      reqRec.status = 'declined';
      saveStore(store);
      pushToUser(reqRec.fromUserId, {
        type: 'pair_request_declined',
        requestId: reqRec.requestId,
        byName: reqRec.toName,
        byUsername: reqRec.toUsername,
      });
      res.json({ accepted: false });
      return;
    }

    if (nonceA.length < 16) {
      res.status(400).json({ error: 'Missing acceptance challenge nonce.' });
      return;
    }

    const profileA = store.profiles[reqRec.toUserId];
    const profileB = store.profiles[reqRec.fromUserId];
    if (!profileA || !profileB) {
      res.status(404).json({ error: 'Participant profiles not found.' });
      return;
    }

    reqRec.status = 'accepted';
    const session: PairSessionServerRecord = {
      sessionId: `psess_${crypto.randomBytes(12).toString('hex')}`,
      code: reqRec.code,
      peerAUserId: profileA.userId,
      peerAName: profileA.fullName,
      peerAUsername: profileA.username,
      peerAPublicKeyJwk: profileA.publicKeyJwk,
      peerBUserId: profileB.userId,
      peerBName: profileB.fullName,
      peerBUsername: profileB.username,
      peerBPublicKeyJwk: profileB.publicKeyJwk,
      nonceA,
      nonceB: reqRec.nonceB,
      peerAConfirmed: false,
      peerBConfirmed: false,
      transportMode,
      pairingStatus: 'verifying',
      technicalStatus: 'Awaiting mutual cryptographic challenge-response verification',
      createdAt: Date.now(),
    };
    store.sessions[session.sessionId] = session;
    saveStore(store);

    pushToUser(profileB.userId, { type: 'pair_session_created', session });
    pushToUser(profileA.userId, { type: 'pair_session_created', session });

    res.json({ accepted: true, session });
  });

  app.post('/api/pair-chat/session/confirm', (req: Request, res: Response) => {
    const userId = requireUserToken(req, res);
    if (!userId) return;

    const body = (req.body || {}) as Record<string, unknown>;
    const sessionId = sanitizeText(body.sessionId, 80);
    const verificationTag = sanitizeText(body.verificationTag, 80);
    const transportMode = body.transportMode === 'bluetooth' ? 'bluetooth' : 'webrtc';

    const session = store.sessions[sessionId];
    if (!session || (session.peerAUserId !== userId && session.peerBUserId !== userId)) {
      res.status(404).json({ error: 'Pairing session not found.' });
      return;
    }
    if (session.pairingStatus === 'ended') {
      res.status(409).json({ error: 'This pairing session has already ended.' });
      return;
    }
    if (verificationTag.length < 16) {
      res.status(400).json({ error: 'Cryptographic challenge-response tag is required.' });
      return;
    }

    if (session.peerAUserId === userId) {
      session.peerAConfirmed = true;
      session.peerATag = verificationTag;
    } else {
      session.peerBConfirmed = true;
      session.peerBTag = verificationTag;
    }

    if (session.peerAConfirmed && session.peerBConfirmed) {
      if (!session.peerATag || !session.peerBTag || !timingSafeStrEqual(session.peerATag, session.peerBTag)) {
        session.pairingStatus = 'ended';
        session.endedAt = Date.now();
        session.technicalStatus = 'Key confirmation mismatch — aborted for security';
        saveStore(store);
        pushToUser(session.peerAUserId, { type: 'pair_session_updated', session });
        pushToUser(session.peerBUserId, { type: 'pair_session_updated', session });
        res.status(403).json({ error: 'Cryptographic verification mismatch between peers.' });
        return;
      }

      session.pairingStatus = 'active';
      session.transportMode = transportMode;
      session.startedAt = session.startedAt || Date.now();
      session.technicalStatus =
        transportMode === 'bluetooth'
          ? 'Verified · Bluetooth LE GATT ready'
          : 'Verified · WebRTC P2P channel connecting';
    } else {
      session.technicalStatus = 'Waiting for partner verification confirmation';
    }

    saveStore(store);
    pushToUser(session.peerAUserId, { type: 'pair_session_updated', session });
    pushToUser(session.peerBUserId, { type: 'pair_session_updated', session });

    res.json({ session });
  });

  app.post('/api/pair-chat/session/end', (req: Request, res: Response) => {
    const userId = requireUserToken(req, res);
    if (!userId) return;

    const body = (req.body || {}) as Record<string, unknown>;
    const sessionId = sanitizeText(body.sessionId, 80);
    const reason = sanitizeText(body.reason, 80) || 'Disconnected by user';
    const session = store.sessions[sessionId];
    if (!session || (session.peerAUserId !== userId && session.peerBUserId !== userId)) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }

    session.pairingStatus = 'ended';
    session.endedAt = Date.now();
    session.technicalStatus = reason;
    saveStore(store);

    pushToUser(session.peerAUserId, { type: 'pair_session_updated', session });
    pushToUser(session.peerBUserId, { type: 'pair_session_updated', session });
    res.json({ session });
  });

  app.get('/api/pair-chat/inbox', (req: Request, res: Response) => {
    const userId = requireUserToken(req, res);
    if (!userId) return;
    expireStaleEntities();

    const pendingRequests = Object.values(store.requests).filter(
      (r) => r.toUserId === userId && r.status === 'pending'
    );
    const outgoingRequests = Object.values(store.requests).filter(
      (r) => r.fromUserId === userId && r.status === 'pending'
    );
    const sessions = Object.values(store.sessions)
      .filter((s) => s.peerAUserId === userId || s.peerBUserId === userId)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 30);
    const activeCode =
      Object.values(store.codes).find((c) => c.ownerUserId === userId && c.status === 'active') ||
      null;

    res.json({ activeCode, pendingRequests, outgoingRequests, sessions });
  });

  app.post('/api/pair-chat/report', (req: Request, res: Response) => {
    const userId = requireUserToken(req, res);
    if (!userId) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const reportedUsername = sanitizeText(body.reportedUsername, 40).toLowerCase();
    const reason = sanitizeText(body.reason, 120) || 'Suspicious pairing behavior';
    if (!reportedUsername) {
      res.status(400).json({ error: 'Reported username required.' });
      return;
    }
    // Never accept message or file contents in reports
    store.reports.unshift({
      reportId: `rep_${crypto.randomBytes(8).toString('hex')}`,
      reportedUsername,
      reason,
      createdAt: Date.now(),
    });
    if (store.reports.length > 100) store.reports.length = 100;
    saveStore(store);
    res.json({ ok: true });
  });

  // ------------------------------------------------------------------
  // ADMIN CONTROL CENTER ENDPOINTS (Metadata & Aggregate Stats ONLY)
  // ------------------------------------------------------------------

  app.get('/api/admin/auth-status', (_req: Request, res: Response) => {
    const envPass = (process.env.ADMIN_PASSCODE || '').trim();
    const stored = loadAdminAuth();
    res.json({
      envConfigured: envPass.length > 0,
      claimed: !!stored,
    });
  });

  app.post('/api/admin/claim', async (req: Request, res: Response) => {
    const envPass = (process.env.ADMIN_PASSCODE || '').trim();
    if (envPass.length > 0) {
      res.status(403).json({ error: 'Admin passcode is configured via environment variables.' });
      return;
    }
    if (loadAdminAuth()) {
      res.status(409).json({ error: 'Admin passcode has already been claimed.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const passcode = typeof body.passcode === 'string' ? body.passcode.trim() : '';
    if (passcode.length < 8) {
      res.status(400).json({ error: 'Admin passcode must be at least 8 characters.' });
      return;
    }

    const saltHex = crypto.randomBytes(16).toString('hex');
    const hashHex = await scryptHash(passcode, saltHex);
    saveAdminAuth({ saltHex, hashHex, claimedAt: Date.now() });

    const token = crypto.randomBytes(32).toString('hex');
    adminTokens.set(token, Date.now() + 12 * 60 * 60 * 1000);
    res.json({ adminToken: token });
  });

  app.post('/api/admin/login', async (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const passcode = typeof body.passcode === 'string' ? body.passcode.trim() : '';
    if (!passcode) {
      res.status(400).json({ error: 'Passcode is required.' });
      return;
    }

    const envPass = (process.env.ADMIN_PASSCODE || '').trim();
    let valid = false;

    if (envPass.length > 0) {
      valid = timingSafeStrEqual(sha256Hex(passcode), sha256Hex(envPass));
    } else {
      const stored = loadAdminAuth();
      if (!stored) {
        res.status(400).json({ error: 'Admin access has not been claimed yet.' });
        return;
      }
      const computed = await scryptHash(passcode, stored.saltHex);
      valid = timingSafeStrEqual(computed, stored.hashHex);
    }

    if (!valid) {
      res.status(401).json({ error: 'Incorrect administrator passcode.' });
      return;
    }

    const token = crypto.randomBytes(32).toString('hex');
    adminTokens.set(token, Date.now() + 12 * 60 * 60 * 1000);
    res.json({ adminToken: token });
  });

  app.post('/api/admin/logout', (req: Request, res: Response) => {
    const token = extractBearer(req);
    if (token) adminTokens.delete(token);
    res.json({ ok: true });
  });

  app.get('/api/admin/overview', (req: Request, res: Response) => {
    if (!requireAdminToken(req, res)) return;
    expireStaleEntities();

    const allSessions = Object.values(store.sessions);
    const successful = allSessions.filter((s) => s.startedAt !== undefined);
    const active = allSessions.filter((s) => s.pairingStatus === 'active');

    let bluetoothSessions = 0;
    let webrtcSessions = 0;
    let totalDurationMs = 0;
    let durationCount = 0;
    const now = Date.now();

    for (const s of successful) {
      if (s.transportMode === 'bluetooth') bluetoothSessions += 1;
      else webrtcSessions += 1;
      if (s.startedAt) {
        totalDurationMs += Math.max(0, (s.endedAt || now) - s.startedAt);
        durationCount += 1;
      }
    }

    // Strictly metadata ONLY: no messages, files, photos, videos, voice, or keys exist or are returned
    const connections = allSessions
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 50)
      .map((s) => ({
        sessionId: s.sessionId,
        peerAUsername: s.peerAUsername,
        peerBUsername: s.peerBUsername,
        transportMode: s.transportMode,
        pairingStatus: s.pairingStatus,
        technicalStatus: s.technicalStatus,
        startedAt: s.startedAt ?? null,
        endedAt: s.endedAt ?? null,
      }));

    res.json({
      totalRegisteredAccounts: Object.keys(store.profiles).length,
      totalSuccessfulPairings: successful.length,
      currentlyActiveConnections: active.length,
      totalPairingCodesIssued: store.stats.totalPairingCodesIssued,
      rejectedCodeAttempts: store.stats.rejectedCodeAttempts,
      usageStats: {
        totalPairSessions: allSessions.length,
        bluetoothSessions,
        webrtcSessions,
        averageDurationSec:
          durationCount > 0 ? Math.round(totalDurationMs / durationCount / 1000) : 0,
      },
      connections,
      reports: store.reports.slice(0, 30),
    });
  });

  // ------------------------------------------------------------------
  // REAL-TIME PAIR CHAT SIGNALING WEBSOCKET (/ws/pair-chat)
  // ------------------------------------------------------------------

  wss.on('connection', (ws: WebSocket) => {
    let authedUserId: string | null = null;

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString('utf8')) as Record<string, unknown>;
        if (msg.type === 'join') {
          const token = String(msg.pairToken || '');
          const tokenUserId = userTokens.get(token);
          if (!tokenUserId) {
            ws.send(JSON.stringify({ type: 'error', message: 'Invalid Pair Chat session token.' }));
            ws.close();
            return;
          }
          authedUserId = tokenUserId;
          const prev = liveSockets.get(authedUserId);
          if (prev && prev !== ws) prev.close();
          liveSockets.set(authedUserId, ws);
          if (store.profiles[authedUserId]) {
            store.profiles[authedUserId].lastSeenAt = Date.now();
          }
          ws.send(JSON.stringify({ type: 'joined', userId: authedUserId }));
          return;
        }

        if (msg.type === 'rtc_signal') {
          if (!authedUserId) return;
          const targetUserId = String(msg.targetUserId || '');
          const sessionId = sanitizeText(msg.sessionId, 80);
          const signalType = String(msg.signalType || '');
          if (!['offer', 'answer', 'ice'].includes(signalType)) return;

          // Verify caller and target actually share a verified/active PairSession
          const session = store.sessions[sessionId];
          if (!session || session.pairingStatus === 'ended') return;
          const isParticipant =
            (session.peerAUserId === authedUserId && session.peerBUserId === targetUserId) ||
            (session.peerBUserId === authedUserId && session.peerAUserId === targetUserId);
          if (!isParticipant) return;

          pushToUser(targetUserId, {
            type: 'rtc_signal',
            fromUserId: authedUserId,
            sessionId,
            signalType,
            payload: msg.payload ?? null,
          });
        }
      } catch {
        // Ignore malformed WS message
      }
    });

    ws.on('close', () => {
      if (authedUserId && liveSockets.get(authedUserId) === ws) {
        liveSockets.delete(authedUserId);
      }
      authedUserId = null;
    });
  });

  const handlePairUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  };

  return { handlePairUpgrade };
}
