import { dbGet, dbPut } from '../storage/db';
import { generateSalt, hashSecret, verifySecret } from '../security/crypto';

export interface OTPRequestResult {
  success: boolean;
  mode: 'webhook' | 'local_unconfigured';
  expiresAt: number;
  cooldownUntil: number;
  localChallengeCode?: string; // Only populated when NO SMS provider is configured, clearly labeled as local verification challenge
  message: string;
}

export interface OTPVerifyResult {
  verified: boolean;
  reason?: 'expired' | 'invalid' | 'locked' | 'not_found';
  attemptsRemaining?: number;
  lockedUntil?: number;
}

export interface SMSProviderConfig {
  webhookUrl: string;
  customHeaderName?: string;
}

interface StoredOTPState {
  phoneNumber: string;
  otpHash: string;
  otpSalt: string;
  expiresAt: number;
  attempts: number;
  lockedUntil: number;
  requestTimestamps: number[];
  lastRequestedAt: number;
  mode: 'webhook' | 'local_unconfigured';
}

const OTP_TTL_MS = 5 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_REQUESTS_WINDOW_MS = 15 * 60 * 1000;
const MAX_REQUESTS_PER_WINDOW = 5;
const MAX_VERIFY_ATTEMPTS = 5;
const LOCKOUT_MS = 10 * 60 * 1000;
const SMS_CONFIG_KEY = 'freeconnect_sms_gateway_config';

export interface OTPProvider {
  requestOTP(phoneNumber: string): Promise<OTPRequestResult>;
  verifyOTP(phoneNumber: string, code: string): Promise<OTPVerifyResult>;
}

export function getSMSProviderConfig(): SMSProviderConfig | null {
  try {
    const raw = localStorage.getItem(SMS_CONFIG_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SMSProviderConfig;
    if (!parsed.webhookUrl || !parsed.webhookUrl.startsWith('https://')) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveSMSProviderConfig(config: SMSProviderConfig | null): void {
  if (!config || !config.webhookUrl.trim()) {
    localStorage.removeItem(SMS_CONFIG_KEY);
    return;
  }
  const url = config.webhookUrl.trim();
  if (!url.startsWith('https://')) {
    throw new Error('SMS gateway webhook URL must use HTTPS.');
  }
  localStorage.setItem(SMS_CONFIG_KEY, JSON.stringify({
    webhookUrl: url,
    customHeaderName: config.customHeaderName?.trim() || undefined,
  }));
}

function generateSixDigitCode(): string {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(100000 + (arr[0] % 900000));
}

export class FreeConnectOTPService implements OTPProvider {
  async requestOTP(phoneNumber: string): Promise<OTPRequestResult> {
    const now = Date.now();
    const existing = await dbGet<StoredOTPState>('otpState', phoneNumber);

    if (existing) {
      if (existing.lockedUntil > now) {
        throw new Error(`TOO_MANY_ATTEMPTS:${existing.lockedUntil}`);
      }
      if (now - existing.lastRequestedAt < RESEND_COOLDOWN_MS) {
        const waitUntil = existing.lastRequestedAt + RESEND_COOLDOWN_MS;
        throw new Error(`COOLDOWN:${waitUntil}`);
      }
      const recentRequests = existing.requestTimestamps.filter(
        (ts) => now - ts < MAX_REQUESTS_WINDOW_MS
      );
      if (recentRequests.length >= MAX_REQUESTS_PER_WINDOW) {
        throw new Error('RATE_LIMITED');
      }
    }

    const code = generateSixDigitCode();
    const salt = generateSalt(16);
    const otpHash = await hashSecret(code, salt);
    const expiresAt = now + OTP_TTL_MS;
    const cooldownUntil = now + RESEND_COOLDOWN_MS;

    const recent = (existing?.requestTimestamps || []).filter(
      (ts) => now - ts < MAX_REQUESTS_WINDOW_MS
    );
    recent.push(now);

    const smsConfig = getSMSProviderConfig();

    if (smsConfig) {
      const response = await fetch(smsConfig.webhookUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          phoneNumber,
          code,
          app: 'FreeConnect',
          expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
        }),
      });

      if (!response.ok) {
        throw new Error(`SMS_GATEWAY_ERROR:${response.status}`);
      }

      await dbPut<StoredOTPState>('otpState', {
        phoneNumber,
        otpHash,
        otpSalt: salt,
        expiresAt,
        attempts: 0,
        lockedUntil: 0,
        requestTimestamps: recent,
        lastRequestedAt: now,
        mode: 'webhook',
      });

      return {
        success: true,
        mode: 'webhook',
        expiresAt,
        cooldownUntil,
        message: 'OTP dispatched via configured SMS gateway.',
      };
    }

    // No external SMS provider configured: never pretend an SMS was sent.
    await dbPut<StoredOTPState>('otpState', {
      phoneNumber,
      otpHash,
      otpSalt: salt,
      expiresAt,
      attempts: 0,
      lockedUntil: 0,
      requestTimestamps: recent,
      lastRequestedAt: now,
      mode: 'local_unconfigured',
    });

    return {
      success: true,
      mode: 'local_unconfigured',
      expiresAt,
      cooldownUntil,
      localChallengeCode: code,
      message: 'No external SMS provider configured. Local verification challenge generated.',
    };
  }

  async verifyOTP(phoneNumber: string, code: string): Promise<OTPVerifyResult> {
    const now = Date.now();
    const record = await dbGet<StoredOTPState>('otpState', phoneNumber);
    if (!record) {
      return { verified: false, reason: 'not_found' };
    }
    if (record.lockedUntil > now) {
      return { verified: false, reason: 'locked', lockedUntil: record.lockedUntil };
    }
    if (record.expiresAt < now) {
      return { verified: false, reason: 'expired' };
    }

    const valid = await verifySecret(code.trim(), record.otpSalt, record.otpHash);
    if (valid) {
      // Clear OTP hash after successful verification so it cannot be replayed
      await dbPut<StoredOTPState>('otpState', {
        ...record,
        otpHash: '',
        expiresAt: 0,
        attempts: 0,
      });
      return { verified: true };
    }

    const nextAttempts = record.attempts + 1;
    const lockedUntil = nextAttempts >= MAX_VERIFY_ATTEMPTS ? now + LOCKOUT_MS : 0;
    await dbPut<StoredOTPState>('otpState', {
      ...record,
      attempts: nextAttempts,
      lockedUntil,
    });

    if (lockedUntil > 0) {
      return { verified: false, reason: 'locked', lockedUntil };
    }

    return {
      verified: false,
      reason: 'invalid',
      attemptsRemaining: MAX_VERIFY_ATTEMPTS - nextAttempts,
    };
  }
}

export const otpService = new FreeConnectOTPService();
