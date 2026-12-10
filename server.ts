import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { IncomingMessage } from 'node:http';
import path from 'node:path';
import type { Duplex } from 'node:stream';
import express from 'express';
import type { Request, Response } from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import { registerPairChatAndAdminRoutes } from './pairChatServer.ts';

interface EncryptedSnapshotEnvelope {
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

interface StoredVaultRecord {
  vaultId: string;
  authHashHex: string;
  version: number;
  updatedAt: number;
  envelope: EncryptedSnapshotEnvelope | null;
}

interface OnlinePeerSocket {
  ws: WebSocket;
  vaultId: string;
  deviceId: string;
  deviceName: string;
  publicKeyJwk: Record<string, unknown> | null;
  connectedAt: number;
}

const PORT = Number(process.env.PORT) || 3000;
const HEX_64_RE = /^[a-f0-9]{64}$/;
const DEVICE_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;
const MAX_VAULTS = 200;
const MAX_CIPHERTEXT_CHARS = 10 * 1024 * 1024; // 10 MB cap per encrypted snapshot

const DATA_DIR = path.resolve(process.cwd(), '.data');
const VAULT_STORE_FILE = path.resolve(DATA_DIR, 'cloud-snapshots.json');

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function timingSafeHexEqual(aHex: string, bHex: string): boolean {
  if (!HEX_64_RE.test(aHex) || !HEX_64_RE.test(bHex)) return false;
  const a = Buffer.from(aHex, 'hex');
  const b = Buffer.from(bHex, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function sanitizeLabel(input: unknown, maxLen = 80): string {
  if (typeof input !== 'string') return 'FreeConnect Device';
  return input.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, maxLen) || 'FreeConnect Device';
}

function loadVaultStore(): Map<string, StoredVaultRecord> {
  const map = new Map<string, StoredVaultRecord>();
  try {
    if (!VAULT_STORE_FILE.startsWith(DATA_DIR + path.sep)) return map;
    if (!fs.existsSync(VAULT_STORE_FILE)) return map;
    const raw = fs.readFileSync(VAULT_STORE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, StoredVaultRecord>;
    if (parsed && typeof parsed === 'object') {
      for (const [k, v] of Object.entries(parsed)) {
        if (HEX_64_RE.test(k) && v && HEX_64_RE.test(v.authHashHex)) {
          map.set(k, v);
        }
      }
    }
  } catch {
    // Start clean if local vault store cannot be parsed
  }
  return map;
}

function persistVaultStore(vaults: Map<string, StoredVaultRecord>) {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!VAULT_STORE_FILE.startsWith(DATA_DIR + path.sep)) return;
    const obj: Record<string, StoredVaultRecord> = {};
    for (const [k, v] of vaults.entries()) {
      obj[k] = v;
    }
    fs.writeFileSync(VAULT_STORE_FILE, JSON.stringify(obj), 'utf8');
  } catch {
    // Best-effort persistence
  }
}

function verifyOrRegisterVaultAuth(
  vaults: Map<string, StoredVaultRecord>,
  vaultId: string,
  authToken: string
): { ok: boolean; vault?: StoredVaultRecord; error?: string } {
  if (!HEX_64_RE.test(vaultId) || !HEX_64_RE.test(authToken)) {
    return { ok: false, error: 'Invalid vault identifier or credentials.' };
  }
  const incomingHash = sha256Hex(authToken);
  const existing = vaults.get(vaultId);
  if (!existing) {
    if (vaults.size >= MAX_VAULTS) {
      // Evict oldest vault without active peers
      let oldestKey: string | null = null;
      let oldestTs = Infinity;
      for (const [k, v] of vaults.entries()) {
        if (v.updatedAt < oldestTs) {
          oldestTs = v.updatedAt;
          oldestKey = k;
        }
      }
      if (oldestKey) vaults.delete(oldestKey);
    }
    const created: StoredVaultRecord = {
      vaultId,
      authHashHex: incomingHash,
      version: 0,
      updatedAt: Date.now(),
      envelope: null,
    };
    vaults.set(vaultId, created);
    persistVaultStore(vaults);
    return { ok: true, vault: created };
  }

  if (!timingSafeHexEqual(existing.authHashHex, incomingHash)) {
    return { ok: false, error: 'Vault authentication mismatch. Check your E2E sync passphrase.' };
  }
  return { ok: true, vault: existing };
}

function validateEnvelope(raw: unknown): raw is EncryptedSnapshotEnvelope {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Record<string, unknown>;
  if (obj.app !== 'FreeConnect') return false;
  if (obj.format !== 'freeconnect-e2e-cloud-snapshot-v1') return false;
  if (obj.kdf !== 'PBKDF2-SHA256') return false;
  if (typeof obj.iterations !== 'number' || obj.iterations < 100000) return false;
  if (typeof obj.salt !== 'string' || obj.salt.length < 16 || obj.salt.length > 128) return false;
  if (typeof obj.iv !== 'string' || obj.iv.length < 12 || obj.iv.length > 64) return false;
  if (
    typeof obj.ciphertext !== 'string' ||
    obj.ciphertext.length < 16 ||
    obj.ciphertext.length > MAX_CIPHERTEXT_CHARS
  ) {
    return false;
  }
  if (typeof obj.snapshotSha256 !== 'string' || !HEX_64_RE.test(obj.snapshotSha256)) {
    return false;
  }
  if (typeof obj.sourceDeviceId !== 'string' || !DEVICE_ID_RE.test(obj.sourceDeviceId)) {
    return false;
  }
  return true;
}

function extractBearer(req: Request): string {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return '';
  return header.slice(7).trim();
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '12mb' }));

  const { handlePairUpgrade } = registerPairChatAndAdminRoutes(app);

  const vaults = loadVaultStore();
  const rooms = new Map<string, Map<string, OnlinePeerSocket>>();

  const broadcastRoomState = (vaultId: string) => {
    const room = rooms.get(vaultId);
    if (!room) return;
    const devices = Array.from(room.values()).map((peer) => ({
      deviceId: peer.deviceId,
      deviceName: peer.deviceName,
      publicKeyJwk: peer.publicKeyJwk,
      connectedAt: peer.connectedAt,
    }));
    const vault = vaults.get(vaultId);
    const snapshotMeta = vault?.envelope
      ? {
          version: vault.version,
          updatedAt: vault.updatedAt,
          snapshotSha256: vault.envelope.snapshotSha256,
          contactCount: vault.envelope.contactCount,
          messageCount: vault.envelope.messageCount,
          attachmentCount: vault.envelope.attachmentCount,
          sourceDeviceId: vault.envelope.sourceDeviceId,
          sourceDeviceName: vault.envelope.sourceDeviceName,
        }
      : null;

    const payload = JSON.stringify({
      type: 'room_state',
      devices,
      snapshotMeta,
    });

    for (const peer of room.values()) {
      if (peer.ws.readyState === WebSocket.OPEN) {
        peer.ws.send(payload);
      }
    }
  };

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.get('/api/cloud-sync/snapshot/:vaultId', (req: Request, res: Response) => {
    const vaultId = String(req.params.vaultId || '');
    const authToken = extractBearer(req);
    const auth = verifyOrRegisterVaultAuth(vaults, vaultId, authToken);
    if (!auth.ok || !auth.vault) {
      res.status(401).json({ error: auth.error || 'Unauthorized' });
      return;
    }

    if (!auth.vault.envelope) {
      res.json({
        exists: false,
        version: 0,
        updatedAt: auth.vault.updatedAt,
        envelope: null,
      });
      return;
    }

    res.json({
      exists: true,
      version: auth.vault.version,
      updatedAt: auth.vault.updatedAt,
      envelope: auth.vault.envelope,
    });
  });

  app.post('/api/cloud-sync/snapshot/:vaultId', (req: Request, res: Response) => {
    const vaultId = String(req.params.vaultId || '');
    const authToken = extractBearer(req);
    const auth = verifyOrRegisterVaultAuth(vaults, vaultId, authToken);
    if (!auth.ok || !auth.vault) {
      res.status(401).json({ error: auth.error || 'Unauthorized' });
      return;
    }

    const body = req.body as { envelope?: unknown } | undefined;
    if (!body || !validateEnvelope(body.envelope)) {
      res.status(400).json({ error: 'Invalid encrypted snapshot envelope.' });
      return;
    }

    const cleanEnvelope: EncryptedSnapshotEnvelope = {
      app: 'FreeConnect',
      format: 'freeconnect-e2e-cloud-snapshot-v1',
      kdf: 'PBKDF2-SHA256',
      iterations: Number(body.envelope.iterations),
      salt: body.envelope.salt,
      iv: body.envelope.iv,
      ciphertext: body.envelope.ciphertext,
      snapshotSha256: body.envelope.snapshotSha256,
      contactCount: Math.max(0, Number(body.envelope.contactCount) || 0),
      messageCount: Math.max(0, Number(body.envelope.messageCount) || 0),
      attachmentCount: Math.max(0, Number(body.envelope.attachmentCount) || 0),
      sourceDeviceId: body.envelope.sourceDeviceId,
      sourceDeviceName: sanitizeLabel(body.envelope.sourceDeviceName),
      createdAt: Number(body.envelope.createdAt) || Date.now(),
    };

    auth.vault.version += 1;
    auth.vault.updatedAt = Date.now();
    auth.vault.envelope = cleanEnvelope;
    persistVaultStore(vaults);
    broadcastRoomState(vaultId);

    res.json({
      ok: true,
      version: auth.vault.version,
      updatedAt: auth.vault.updatedAt,
      snapshotSha256: cleanEnvelope.snapshotSha256,
    });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 256 * 1024,
  });

  wss.on('connection', (ws: WebSocket) => {
    let activePeer: OnlinePeerSocket | null = null;

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString('utf8')) as Record<string, unknown>;
        if (msg.type === 'join') {
          const vaultId = String(msg.vaultId || '');
          const authToken = String(msg.authToken || '');
          const deviceId = String(msg.deviceId || '');
          if (!DEVICE_ID_RE.test(deviceId)) {
            ws.send(JSON.stringify({ type: 'error', message: 'Invalid device ID.' }));
            ws.close();
            return;
          }
          const auth = verifyOrRegisterVaultAuth(vaults, vaultId, authToken);
          if (!auth.ok) {
            ws.send(JSON.stringify({ type: 'error', message: auth.error || 'Unauthorized.' }));
            ws.close();
            return;
          }

          let room = rooms.get(vaultId);
          if (!room) {
            room = new Map();
            rooms.set(vaultId, room);
          }

          const existing = room.get(deviceId);
          if (existing && existing.ws !== ws) {
            existing.ws.close();
          }

          const pubJwk =
            msg.publicKeyJwk && typeof msg.publicKeyJwk === 'object'
              ? (msg.publicKeyJwk as Record<string, unknown>)
              : null;

          activePeer = {
            ws,
            vaultId,
            deviceId,
            deviceName: sanitizeLabel(msg.deviceName),
            publicKeyJwk: pubJwk,
            connectedAt: Date.now(),
          };
          room.set(deviceId, activePeer);
          broadcastRoomState(vaultId);
          return;
        }

        if (msg.type === 'signal') {
          if (!activePeer) {
            ws.send(JSON.stringify({ type: 'error', message: 'Not authenticated in sync room.' }));
            return;
          }
          const targetDeviceId = String(msg.targetDeviceId || '');
          const signalType = String(msg.signalType || '');
          if (!['offer', 'answer', 'ice', 'sync_ping'].includes(signalType)) {
            return;
          }
          const room = rooms.get(activePeer.vaultId);
          const target = room?.get(targetDeviceId);
          if (!target || target.ws.readyState !== WebSocket.OPEN) {
            ws.send(
              JSON.stringify({
                type: 'signal_error',
                targetDeviceId,
                message: 'Target device is not currently online.',
              })
            );
            return;
          }

          target.ws.send(
            JSON.stringify({
              type: 'signal',
              fromDeviceId: activePeer.deviceId,
              fromDeviceName: activePeer.deviceName,
              fromPublicKeyJwk: activePeer.publicKeyJwk,
              signalType,
              payload: msg.payload ?? null,
            })
          );
        }
      } catch {
        // Ignore malformed WebSocket frames
      }
    });

    ws.on('close', () => {
      if (!activePeer) return;
      const room = rooms.get(activePeer.vaultId);
      if (room) {
        const cur = room.get(activePeer.deviceId);
        if (cur && cur.ws === ws) {
          room.delete(activePeer.deviceId);
        }
        if (room.size === 0) {
          rooms.delete(activePeer.vaultId);
        } else {
          broadcastRoomState(activePeer.vaultId);
        }
      }
      activePeer = null;
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    app.get(['/dev-sw.js', '/sw.js'], (_req: Request, res: Response) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.send(`
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
      .then(() => self.registration.unregister())
      .then(() => self.clients.matchAll({ type: 'window', includeUncontrolled: true }))
      .then((clients) => clients.forEach((client) => client.navigate(client.url)))
  );
});
`);
    });

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: {
          server,
          path: '/__vite_ws',
        },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);

    server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      if (req.url && req.url.startsWith('/ws/cloud-sync')) {
        wss.handleUpgrade(req, socket, head, (ws) => {
          wss.emit('connection', ws, req);
        });
      } else if (req.url && req.url.startsWith('/ws/pair-chat')) {
        handlePairUpgrade(req, socket, head);
      }
    });
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.use((_req: Request, res: Response) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });

    server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      if (req.url && req.url.startsWith('/ws/cloud-sync')) {
        wss.handleUpgrade(req, socket, head, (ws) => {
          wss.emit('connection', ws, req);
        });
      } else if (req.url && req.url.startsWith('/ws/pair-chat')) {
        handlePairUpgrade(req, socket, head);
      } else {
        socket.destroy();
      }
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`FreeConnect server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
