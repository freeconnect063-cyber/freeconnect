import { dbDelete, dbGet, dbGetAll, dbGetByIndex, dbPut } from '../storage/db';
import {
  generateIdentityKeyPair,
  generateRecoveryKey,
  generateSalt,
  generateSecureId,
  hashSecret,
  verifySecret,
} from '../security/crypto';
import type { UserAccount, UserSession } from '../types';

const CURRENT_SESSION_KEY = 'freeconnect_current_session_id';

function detectDeviceLabel(): string {
  const ua = navigator.userAgent;
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Android/i.test(ua)) return 'Android Device';
  if (/Mac OS X/i.test(ua)) return 'Mac Desktop';
  if (/Windows/i.test(ua)) return 'Windows Desktop';
  if (/Linux/i.test(ua)) return 'Linux Desktop';
  return 'Web Browser';
}

export async function isUsernameAvailable(username: string): Promise<boolean> {
  const normalized = username.trim().toLowerCase();
  const accounts = await dbGetAll<UserAccount>('accounts');
  return !accounts.some((a) => a.username.toLowerCase() === normalized);
}

export async function isPhoneRegistered(phoneNumber: string): Promise<boolean> {
  const normalized = phoneNumber.trim();
  const accounts = await dbGetAll<UserAccount>('accounts');
  return accounts.some((a) => a.phoneNumber === normalized);
}

export async function registerAccount(input: {
  fullName: string;
  username: string;
  phoneNumber: string;
  password: string;
  avatarDataUrl?: string;
}): Promise<{ account: UserAccount; recoveryKey: string }> {
  const fullName = input.fullName.trim();
  const username = input.username.trim().toLowerCase();
  const phoneNumber = input.phoneNumber.trim();

  if (fullName.length < 2) throw new Error('Full name must be at least 2 characters.');
  if (!/^[a-z0-9_]{3,24}$/.test(username)) {
    throw new Error('Username must be 3-24 characters (lowercase letters, numbers, underscores).');
  }
  if (input.password.length < 8) {
    throw new Error('Password must be at least 8 characters.');
  }
  if (!(await isUsernameAvailable(username))) {
    throw new Error('Username is already taken.');
  }
  if (await isPhoneRegistered(phoneNumber)) {
    throw new Error('Phone number is already registered.');
  }

  const passwordSalt = generateSalt(16);
  const passwordHash = await hashSecret(input.password, passwordSalt);

  const recoveryKey = generateRecoveryKey();
  const recoveryKeySalt = generateSalt(16);
  const recoveryKeyHash = await hashSecret(recoveryKey, recoveryKeySalt);

  const keys = await generateIdentityKeyPair();
  const now = Date.now();

  const account: UserAccount = {
    id: generateSecureId(),
    fullName,
    username,
    phoneNumber,
    avatarDataUrl: input.avatarDataUrl,
    passwordHash,
    passwordSalt,
    recoveryKeyHash,
    recoveryKeySalt,
    ecdhPublicKeyJwk: keys.publicKeyJwk,
    ecdhPrivateKeyJwk: keys.privateKeyJwk,
    createdAt: now,
    updatedAt: now,
  };

  await dbPut('accounts', account);
  return { account, recoveryKey };
}

export async function loginWithCredentials(
  identifier: string,
  password: string
): Promise<{ account: UserAccount; session: UserSession }> {
  const query = identifier.trim().toLowerCase();
  const accounts = await dbGetAll<UserAccount>('accounts');
  const account = accounts.find(
    (a) => a.username.toLowerCase() === query || a.phoneNumber.toLowerCase() === query
  );

  if (!account) {
    throw new Error('INVALID_CREDENTIALS');
  }

  const valid = await verifySecret(password, account.passwordSalt, account.passwordHash);
  if (!valid) {
    throw new Error('INVALID_CREDENTIALS');
  }

  const now = Date.now();
  const session: UserSession = {
    id: generateSecureId(),
    userId: account.id,
    deviceLabel: detectDeviceLabel(),
    userAgent: navigator.userAgent.slice(0, 120),
    createdAt: now,
    lastActiveAt: now,
  };

  await dbPut('sessions', session);
  sessionStorage.setItem(CURRENT_SESSION_KEY, session.id);
  localStorage.setItem(CURRENT_SESSION_KEY, session.id);

  return { account, session };
}

export async function getActiveSessionAccount(): Promise<{
  account: UserAccount;
  session: UserSession;
} | null> {
  const sessionId =
    sessionStorage.getItem(CURRENT_SESSION_KEY) || localStorage.getItem(CURRENT_SESSION_KEY);
  if (!sessionId) return null;

  const session = await dbGet<UserSession>('sessions', sessionId);
  if (!session) {
    sessionStorage.removeItem(CURRENT_SESSION_KEY);
    localStorage.removeItem(CURRENT_SESSION_KEY);
    return null;
  }

  const account = await dbGet<UserAccount>('accounts', session.userId);
  if (!account) {
    await dbDelete('sessions', sessionId);
    sessionStorage.removeItem(CURRENT_SESSION_KEY);
    localStorage.removeItem(CURRENT_SESSION_KEY);
    return null;
  }

  const updatedSession: UserSession = { ...session, lastActiveAt: Date.now() };
  await dbPut('sessions', updatedSession);
  return { account, session: updatedSession };
}

export async function logoutCurrentSession(): Promise<void> {
  const sessionId =
    sessionStorage.getItem(CURRENT_SESSION_KEY) || localStorage.getItem(CURRENT_SESSION_KEY);
  if (sessionId) {
    await dbDelete('sessions', sessionId);
  }
  sessionStorage.removeItem(CURRENT_SESSION_KEY);
  localStorage.removeItem(CURRENT_SESSION_KEY);
}

export async function listUserSessions(userId: string): Promise<UserSession[]> {
  const currentId =
    sessionStorage.getItem(CURRENT_SESSION_KEY) || localStorage.getItem(CURRENT_SESSION_KEY);
  const sessions = await dbGetByIndex<UserSession>('sessions', 'userId', userId);
  return sessions
    .map((s) => ({ ...s, isCurrent: s.id === currentId }))
    .sort((a, b) => b.lastActiveAt - a.lastActiveAt);
}

export async function revokeSession(sessionId: string): Promise<void> {
  await dbDelete('sessions', sessionId);
  const currentId =
    sessionStorage.getItem(CURRENT_SESSION_KEY) || localStorage.getItem(CURRENT_SESSION_KEY);
  if (currentId === sessionId) {
    sessionStorage.removeItem(CURRENT_SESSION_KEY);
    localStorage.removeItem(CURRENT_SESSION_KEY);
  }
}

export async function updateUserProfile(
  userId: string,
  updates: { fullName?: string; username?: string; avatarDataUrl?: string | undefined }
): Promise<UserAccount> {
  const account = await dbGet<UserAccount>('accounts', userId);
  if (!account) throw new Error('Account not found.');

  let nextUsername = account.username;
  if (updates.username !== undefined) {
    const candidate = updates.username.trim().toLowerCase();
    if (!/^[a-z0-9_]{3,24}$/.test(candidate)) {
      throw new Error('Username must be 3-24 characters (lowercase letters, numbers, underscores).');
    }
    if (candidate !== account.username && !(await isUsernameAvailable(candidate))) {
      throw new Error('Username is already taken.');
    }
    nextUsername = candidate;
  }

  const nextFullName = updates.fullName !== undefined ? updates.fullName.trim() : account.fullName;
  if (nextFullName.length < 2) throw new Error('Full name must be at least 2 characters.');

  const updated: UserAccount = {
    ...account,
    fullName: nextFullName,
    username: nextUsername,
    avatarDataUrl: 'avatarDataUrl' in updates ? updates.avatarDataUrl : account.avatarDataUrl,
    updatedAt: Date.now(),
  };

  await dbPut('accounts', updated);
  return updated;
}

export async function changeUserPassword(
  userId: string,
  currentPassword: string,
  newPassword: string
): Promise<void> {
  const account = await dbGet<UserAccount>('accounts', userId);
  if (!account) throw new Error('Account not found.');
  const valid = await verifySecret(currentPassword, account.passwordSalt, account.passwordHash);
  if (!valid) throw new Error('Current password is incorrect.');
  if (newPassword.length < 8) throw new Error('New password must be at least 8 characters.');

  const passwordSalt = generateSalt(16);
  const passwordHash = await hashSecret(newPassword, passwordSalt);
  await dbPut('accounts', {
    ...account,
    passwordSalt,
    passwordHash,
    updatedAt: Date.now(),
  });
}

export async function recoverAccountWithKey(
  identifier: string,
  recoveryKey: string,
  newPassword: string
): Promise<void> {
  const query = identifier.trim().toLowerCase();
  const accounts = await dbGetAll<UserAccount>('accounts');
  const account = accounts.find(
    (a) => a.username.toLowerCase() === query || a.phoneNumber.toLowerCase() === query
  );
  if (!account) throw new Error('Account not found.');

  const valid = await verifySecret(
    recoveryKey.trim().toUpperCase(),
    account.recoveryKeySalt,
    account.recoveryKeyHash
  );
  if (!valid) throw new Error('Invalid account recovery key.');
  if (newPassword.length < 8) throw new Error('New password must be at least 8 characters.');

  const passwordSalt = generateSalt(16);
  const passwordHash = await hashSecret(newPassword, passwordSalt);
  await dbPut('accounts', {
    ...account,
    passwordSalt,
    passwordHash,
    updatedAt: Date.now(),
  });
}

export async function verifyAccountPassword(userId: string, password: string): Promise<boolean> {
  const account = await dbGet<UserAccount>('accounts', userId);
  if (!account) return false;
  return verifySecret(password, account.passwordSalt, account.passwordHash);
}

export async function regenerateRecoveryKey(userId: string, password: string): Promise<string> {
  const account = await dbGet<UserAccount>('accounts', userId);
  if (!account) throw new Error('Account not found.');
  const valid = await verifySecret(password, account.passwordSalt, account.passwordHash);
  if (!valid) throw new Error('Password is incorrect.');

  const newKey = generateRecoveryKey();
  const recoveryKeySalt = generateSalt(16);
  const recoveryKeyHash = await hashSecret(newKey, recoveryKeySalt);
  await dbPut('accounts', {
    ...account,
    recoveryKeySalt,
    recoveryKeyHash,
    updatedAt: Date.now(),
  });
  return newKey;
}

export async function deleteUserAccount(userId: string, password: string): Promise<void> {
  const account = await dbGet<UserAccount>('accounts', userId);
  if (!account) throw new Error('Account not found.');
  const valid = await verifySecret(password, account.passwordSalt, account.passwordHash);
  if (!valid) throw new Error('Password is incorrect.');

  // Delete scoped user data
  const sessions = await dbGetByIndex<UserSession>('sessions', 'userId', userId);
  for (const s of sessions) await dbDelete('sessions', s.id);

  const contacts = await dbGetByIndex<{ id: string }>('contacts', 'ownerUserId', userId);
  for (const c of contacts) await dbDelete('contacts', c.id);

  const messages = await dbGetByIndex<{ id: string }>('messages', 'ownerUserId', userId);
  for (const m of messages) await dbDelete('messages', m.id);

  const files = await dbGetByIndex<{ id: string }>('files', 'ownerUserId', userId);
  for (const f of files) await dbDelete('files', f.id);

  const emergencies = await dbGetByIndex<{ id: string }>('emergencies', 'ownerUserId', userId);
  for (const e of emergencies) await dbDelete('emergencies', e.id);

  const relays = await dbGetByIndex<{ packetId: string }>('relayPackets', 'ownerUserId', userId);
  for (const r of relays) await dbDelete('relayPackets', r.packetId);

  await dbDelete('settings', userId);
  await dbDelete('accounts', userId);

  sessionStorage.removeItem(CURRENT_SESSION_KEY);
  localStorage.removeItem(CURRENT_SESSION_KEY);
}
