import { dbDelete, dbGet, dbGetByIndex, dbPut } from '../storage/db';
import type { ContactRecord, TransportKind } from '../types';

export function makeContactId(ownerUserId: string, peerUserId: string): string {
  return `${ownerUserId}::${peerUserId}`;
}

export async function listContacts(ownerUserId: string): Promise<ContactRecord[]> {
  const rows = await dbGetByIndex<ContactRecord>('contacts', 'ownerUserId', ownerUserId);
  return rows.sort((a, b) => b.lastConnectedAt - a.lastConnectedAt);
}

export async function getContact(ownerUserId: string, peerUserId: string): Promise<ContactRecord | undefined> {
  return dbGet<ContactRecord>('contacts', makeContactId(ownerUserId, peerUserId));
}

export async function savePairedContact(input: {
  ownerUserId: string;
  peerUserId: string;
  fullName: string;
  username: string;
  phoneNumber?: string;
  avatarDataUrl?: string;
  peerPublicKeyJwk?: JsonWebKey;
  deviceName?: string;
  transport: TransportKind;
  bluetoothOnly?: boolean;
}): Promise<ContactRecord> {
  const id = makeContactId(input.ownerUserId, input.peerUserId);
  const existing = await dbGet<ContactRecord>('contacts', id);
  const now = Date.now();

  const record: ContactRecord = {
    id,
    ownerUserId: input.ownerUserId,
    peerUserId: input.peerUserId,
    fullName: input.fullName,
    username: input.username,
    phoneNumber: input.phoneNumber ?? existing?.phoneNumber,
    avatarDataUrl: input.avatarDataUrl ?? existing?.avatarDataUrl,
    peerPublicKeyJwk: input.peerPublicKeyJwk ?? existing?.peerPublicKeyJwk,
    deviceName: input.deviceName ?? existing?.deviceName,
    preferredTransport: input.transport,
    bluetoothOnly:
      input.bluetoothOnly !== undefined ? input.bluetoothOnly : (existing?.bluetoothOnly ?? false),
    isEmergencyContact: existing?.isEmergencyContact ?? false,
    pairedAt: existing?.pairedAt ?? now,
    lastConnectedAt: now,
  };

  await dbPut('contacts', record);
  return record;
}

export async function setContactBluetoothOnly(
  ownerUserId: string,
  peerUserId: string,
  bluetoothOnly: boolean
): Promise<ContactRecord | undefined> {
  const id = makeContactId(ownerUserId, peerUserId);
  const existing = await dbGet<ContactRecord>('contacts', id);
  if (!existing) return undefined;
  const updated: ContactRecord = {
    ...existing,
    bluetoothOnly,
    preferredTransport: bluetoothOnly ? 'bluetooth' : existing.preferredTransport,
  };
  await dbPut('contacts', updated);
  return updated;
}

export async function toggleEmergencyContact(
  ownerUserId: string,
  peerUserId: string
): Promise<ContactRecord | undefined> {
  const id = makeContactId(ownerUserId, peerUserId);
  const existing = await dbGet<ContactRecord>('contacts', id);
  if (!existing) return undefined;
  const updated: ContactRecord = {
    ...existing,
    isEmergencyContact: !existing.isEmergencyContact,
  };
  await dbPut('contacts', updated);
  return updated;
}

export async function removeContact(ownerUserId: string, peerUserId: string): Promise<void> {
  await dbDelete('contacts', makeContactId(ownerUserId, peerUserId));
}

export function listBlockedUserIds(ownerUserId: string): string[] {
  try {
    const raw = localStorage.getItem(`fc_blocked_users_${ownerUserId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export function isUserBlocked(ownerUserId: string, peerUserId: string): boolean {
  return listBlockedUserIds(ownerUserId).includes(peerUserId);
}

export function blockUser(ownerUserId: string, peerUserId: string): void {
  const current = listBlockedUserIds(ownerUserId);
  if (!current.includes(peerUserId)) {
    localStorage.setItem(`fc_blocked_users_${ownerUserId}`, JSON.stringify([...current, peerUserId]));
  }
}

export function unblockUser(ownerUserId: string, peerUserId: string): void {
  const next = listBlockedUserIds(ownerUserId).filter((id) => id !== peerUserId);
  localStorage.setItem(`fc_blocked_users_${ownerUserId}`, JSON.stringify(next));
}

