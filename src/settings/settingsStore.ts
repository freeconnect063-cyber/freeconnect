import { dbGet, dbPut } from '../storage/db';
import { generateSalt, hashSecret, verifySecret } from '../security/crypto';
import type { Language, ThemeMode, UserSettings } from '../types';

const PREF_LANG_KEY = 'freeconnect_language';
const PREF_THEME_KEY = 'freeconnect_theme';

export function getSavedLanguage(): Language {
  const raw = localStorage.getItem(PREF_LANG_KEY);
  return raw === 'bn' ? 'bn' : 'en';
}

export function setSavedLanguage(lang: Language): void {
  localStorage.setItem(PREF_LANG_KEY, lang);
}

export function getSavedTheme(): ThemeMode {
  const raw = localStorage.getItem(PREF_THEME_KEY);
  if (raw === 'dark' || raw === 'light') return raw;
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

export function applyThemeToDocument(theme: ThemeMode): void {
  localStorage.setItem(PREF_THEME_KEY, theme);
  if (theme === 'dark') {
    document.documentElement.classList.add('dark');
  } else {
    document.documentElement.classList.remove('dark');
  }
}

export function getDefaultSettings(userId: string): UserSettings {
  return {
    userId,
    theme: getSavedTheme(),
    language: getSavedLanguage(),
    batterySaving: false,
    manualScanOnly: false,
    reduceAnimations: false,
    relayEnabled: true,
    bluetoothAutoAdvertiseName: true,
    appLock: {
      enabled: false,
      mode: 'password',
      autoLockMs: 300000,
    },
    chatPin: {
      enabled: false,
      lockedContactIds: [],
    },
  };
}

export async function getUserSettings(userId: string): Promise<UserSettings> {
  const existing = await dbGet<UserSettings>('settings', userId);
  if (!existing) {
    const def = getDefaultSettings(userId);
    await dbPut('settings', def);
    return def;
  }
  return existing;
}

export async function saveUserSettings(settings: UserSettings): Promise<UserSettings> {
  await dbPut('settings', settings);
  applyThemeToDocument(settings.theme);
  setSavedLanguage(settings.language);
  if (settings.reduceAnimations || settings.batterySaving) {
    document.documentElement.classList.add('reduce-motion');
  } else {
    document.documentElement.classList.remove('reduce-motion');
  }
  return settings;
}

export async function setAppLockPassword(
  settings: UserSettings,
  password: string
): Promise<UserSettings> {
  if (password.length < 4) throw new Error('App Lock password must be at least 4 characters.');
  const salt = generateSalt(16);
  const hash = await hashSecret(password, salt);
  const next: UserSettings = {
    ...settings,
    appLock: {
      ...settings.appLock,
      passwordHash: hash,
      passwordSalt: salt,
    },
  };
  return saveUserSettings(next);
}

export async function verifyAppLockPassword(
  settings: UserSettings,
  password: string
): Promise<boolean> {
  if (!settings.appLock.passwordHash || !settings.appLock.passwordSalt) return false;
  return verifySecret(password, settings.appLock.passwordSalt, settings.appLock.passwordHash);
}

export async function setPersonalChatPin(
  settings: UserSettings,
  pin: string
): Promise<UserSettings> {
  if (!/^\d{4,8}$/.test(pin)) {
    throw new Error('Personal Chat PIN must be 4 to 8 digits.');
  }
  const salt = generateSalt(16);
  const hash = await hashSecret(pin, salt);
  const next: UserSettings = {
    ...settings,
    chatPin: {
      ...settings.chatPin,
      enabled: true,
      pinHash: hash,
      pinSalt: salt,
    },
  };
  return saveUserSettings(next);
}

export async function verifyPersonalChatPin(
  settings: UserSettings,
  pin: string
): Promise<boolean> {
  if (!settings.chatPin.pinHash || !settings.chatPin.pinSalt) return false;
  return verifySecret(pin, settings.chatPin.pinSalt, settings.chatPin.pinHash);
}
