import { dbGetByIndex, dbPut } from '../storage/db';
import { generateSecureId } from '../security/crypto';
import type { EmergencyAlert, EmergencyCategory, EmergencySeverity } from '../types';

export async function listEmergencyAlerts(ownerUserId: string): Promise<EmergencyAlert[]> {
  const rows = await dbGetByIndex<EmergencyAlert>('emergencies', 'ownerUserId', ownerUserId);
  return rows.sort((a, b) => b.createdAt - a.createdAt);
}

export async function createEmergencyBroadcastRecord(input: {
  ownerUserId: string;
  originUserId: string;
  originName: string;
  originUsername: string;
  category: EmergencyCategory;
  severity: EmergencySeverity;
  message: string;
  coordinates?: { latitude: number; longitude: number; accuracy?: number };
  forwardedToPeers: number;
}): Promise<EmergencyAlert> {
  const now = Date.now();
  const alert: EmergencyAlert = {
    id: generateSecureId(),
    ownerUserId: input.ownerUserId,
    originUserId: input.originUserId,
    originName: input.originName,
    originUsername: input.originUsername,
    category: input.category,
    severity: input.severity,
    message: input.message.trim(),
    coordinates: input.coordinates,
    direction: 'outgoing',
    status: input.forwardedToPeers > 0 ? 'broadcast' : 'queued',
    hopCount: 0,
    maxHops: 4,
    relayedBy: [input.originUsername],
    forwardedToPeers: input.forwardedToPeers,
    createdAt: now,
    expiresAt: now + 12 * 60 * 60 * 1000,
  };
  await dbPut('emergencies', alert);
  return alert;
}

export async function saveIncomingEmergencyAlert(alert: EmergencyAlert): Promise<void> {
  await dbPut('emergencies', alert);
}

export async function getCurrentGeolocation(): Promise<{
  latitude: number;
  longitude: number;
  accuracy?: number;
}> {
  if (!navigator.geolocation) {
    throw new Error('Geolocation is not supported on this browser.');
  }
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          latitude: Number(pos.coords.latitude.toFixed(6)),
          longitude: Number(pos.coords.longitude.toFixed(6)),
          accuracy: Math.round(pos.coords.accuracy),
        });
      },
      (err) => {
        reject(new Error(err.message || 'Location permission denied.'));
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
    );
  });
}
