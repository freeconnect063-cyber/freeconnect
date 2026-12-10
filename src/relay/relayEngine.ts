import { dbDelete, dbGet, dbGetByIndex, dbPut } from '../storage/db';
import { generateSecureId } from '../security/crypto';
import type { RelayPacket } from '../types';

const DEFAULT_MAX_HOPS = 4;
const DEFAULT_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

export async function hasSeenPacket(ownerUserId: string, packetId: string): Promise<boolean> {
  const key = `${ownerUserId}::${packetId}`;
  const found = await dbGet<{ key: string; seenAt: number }>('seenPackets', key);
  return !!found;
}

export async function markPacketSeen(ownerUserId: string, packetId: string): Promise<void> {
  const key = `${ownerUserId}::${packetId}`;
  await dbPut('seenPackets', { key, seenAt: Date.now() });
}

export async function createRelayPacket(input: {
  ownerUserId: string;
  type: 'emergency' | 'direct_message';
  originUserId: string;
  originName: string;
  originUsername: string;
  targetUserId?: string;
  payloadJson: string;
  maxHops?: number;
  ttlMs?: number;
}): Promise<RelayPacket> {
  const now = Date.now();
  const packet: RelayPacket = {
    packetId: generateSecureId(),
    ownerUserId: input.ownerUserId,
    type: input.type,
    originUserId: input.originUserId,
    originName: input.originName,
    originUsername: input.originUsername,
    targetUserId: input.targetUserId,
    payloadJson: input.payloadJson,
    hopCount: 0,
    maxHops: input.maxHops ?? DEFAULT_MAX_HOPS,
    relayedBy: [input.originUsername],
    createdAt: now,
    expiresAt: now + (input.ttlMs ?? DEFAULT_TTL_MS),
    forwardedCount: 0,
  };
  await markPacketSeen(input.ownerUserId, packet.packetId);
  await dbPut('relayPackets', packet);
  return packet;
}

export async function acceptIncomingRelayPacket(
  ownerUserId: string,
  myUsername: string,
  incoming: RelayPacket
): Promise<{ accepted: boolean; packet?: RelayPacket }> {
  const now = Date.now();
  if (incoming.expiresAt <= now) {
    return { accepted: false };
  }
  if (incoming.hopCount >= incoming.maxHops) {
    return { accepted: false };
  }
  if (await hasSeenPacket(ownerUserId, incoming.packetId)) {
    return { accepted: false };
  }

  await markPacketSeen(ownerUserId, incoming.packetId);
  const stored: RelayPacket = {
    ...incoming,
    ownerUserId,
    hopCount: incoming.hopCount + 1,
    relayedBy: incoming.relayedBy.includes(myUsername)
      ? incoming.relayedBy
      : [...incoming.relayedBy, myUsername],
  };
  await dbPut('relayPackets', stored);
  return { accepted: true, packet: stored };
}

export async function listActiveRelayPackets(ownerUserId: string): Promise<RelayPacket[]> {
  const now = Date.now();
  const all = await dbGetByIndex<RelayPacket>('relayPackets', 'ownerUserId', ownerUserId);
  const active: RelayPacket[] = [];
  for (const pkt of all) {
    if (pkt.expiresAt <= now) {
      await dbDelete('relayPackets', pkt.packetId);
    } else {
      active.push(pkt);
    }
  }
  return active.sort((a, b) => b.createdAt - a.createdAt);
}

export async function incrementPacketForwarded(packetId: string, countDelta = 1): Promise<void> {
  const pkt = await dbGet<RelayPacket>('relayPackets', packetId);
  if (!pkt) return;
  await dbPut('relayPackets', {
    ...pkt,
    forwardedCount: pkt.forwardedCount + countDelta,
  });
}

export async function purgeExpiredRelayPackets(ownerUserId: string): Promise<number> {
  const now = Date.now();
  const all = await dbGetByIndex<RelayPacket>('relayPackets', 'ownerUserId', ownerUserId);
  let removed = 0;
  for (const pkt of all) {
    if (pkt.expiresAt <= now) {
      await dbDelete('relayPackets', pkt.packetId);
      removed += 1;
    }
  }
  return removed;
}
