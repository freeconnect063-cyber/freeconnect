import React, { useEffect, useState } from 'react';
import {
  BatteryCharging,
  Bluetooth,
  Fingerprint,
  Globe,
  HardDrive,
  KeyRound,
  Lock,
  LogOut,
  Moon,
  Shield,
  Sun,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  changeUserPassword,
  deleteUserAccount,
  listUserSessions,
  regenerateRecoveryKey,
  revokeSession,
  updateUserProfile,
} from '../account/accountStore';
import { ChatBackupPanel } from '../components/ChatBackupPanel';
import { CloudSnapshotSyncPanel } from '../components/CloudSnapshotSyncPanel';
import { PWAInstallButton } from '../components/PWAInstallButton';
import { purgeExpiredRelayPackets } from '../relay/relayEngine';
import { checkWebAuthnCapability, registerPlatformBiometric } from '../security/webauthn';
import { useI18n } from '../services/i18n';
import { getPlatformCapabilities } from '../services/platform';
import { useTheme } from '../services/theme';
import {
  saveUserSettings,
  setAppLockPassword,
  setPersonalChatPin,
} from '../settings/settingsStore';
import { formatBytes, getStorageEstimate } from '../storage/fileManager';
import type {
  AppLockMode,
  AutoLockTimeout,
  ContactRecord,
  Language,
  ThemeMode,
  UserAccount,
  UserSession,
  UserSettings,
} from '../types';

interface SettingsPageProps {
  account: UserAccount;
  settings: UserSettings;
  contacts: ContactRecord[];
  onAccountUpdated: (acc: UserAccount) => void;
  onSettingsUpdated: (next: UserSettings) => void;
  onDataImported: () => void;
  onLogout: () => void;
  onAccountDeleted: () => void;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({
  account,
  settings,
  contacts,
  onAccountUpdated,
  onSettingsUpdated,
  onDataImported,
  onLogout,
  onAccountDeleted,
}) => {
  const { setLanguage, t } = useI18n();
  const { setTheme } = useTheme();
  const cap = getPlatformCapabilities();

  const [fullName, setFullName] = useState(account.fullName);
  const [username, setUsername] = useState(account.username);
  const [currPass, setCurrPass] = useState('');
  const [newPass, setNewPass] = useState('');

  // App Lock & Chat PIN
  const [appLockPass, setAppLockPass] = useState('');
  const [chatPinInput, setChatPinInput] = useState('');
  const [biometricCap, setBiometricCap] = useState<{
    supported: boolean;
    platformAuthenticatorAvailable: boolean;
    reason?: string;
  } | null>(null);

  // Recovery & Delete
  const [recoveryPass, setRecoveryPass] = useState('');
  const [newRecoveryKey, setNewRecoveryKey] = useState('');
  const [deletePass, setDeletePass] = useState('');

  // Sessions & Storage
  const [sessions, setSessions] = useState<UserSession[]>([]);
  const [storageInfo, setStorageInfo] = useState<{ usedBytes: number; quotaBytes: number } | null>(
    null
  );

  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    void checkWebAuthnCapability().then(setBiometricCap);
    void listUserSessions(account.id).then(setSessions);
    void getStorageEstimate().then(setStorageInfo);
  }, [account.id]);

  const showOk = (msg: string) => {
    setError('');
    setFeedback(msg);
  };

  const showErr = (err: unknown, fallback: string) => {
    setFeedback('');
    setError(err instanceof Error ? err.message : fallback);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const updated = await updateUserProfile(account.id, { fullName, username });
      onAccountUpdated(updated);
      showOk('Profile updated.');
    } catch (err) {
      showErr(err, 'Unable to update profile.');
    }
  };

  const handleAvatarChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result === 'string') {
        const updated = await updateUserProfile(account.id, { avatarDataUrl: reader.result });
        onAccountUpdated(updated);
        showOk('Profile picture updated.');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await changeUserPassword(account.id, currPass, newPass);
      setCurrPass('');
      setNewPass('');
      showOk('Account password changed.');
    } catch (err) {
      showErr(err, 'Unable to change password.');
    }
  };

  const handleLanguageChange = async (lang: Language) => {
    setLanguage(lang);
    const next = await saveUserSettings({ ...settings, language: lang });
    onSettingsUpdated(next);
  };

  const handleThemeChange = async (theme: ThemeMode) => {
    setTheme(theme);
    const next = await saveUserSettings({ ...settings, theme });
    onSettingsUpdated(next);
  };

  const handleToggleAppLock = async () => {
    if (!settings.appLock.enabled) {
      if (
        settings.appLock.mode === 'password' &&
        !settings.appLock.passwordHash
      ) {
        setError('Set an App Lock password first.');
        return;
      }
      if (
        settings.appLock.mode === 'biometric' &&
        !settings.appLock.webauthnCredentialId
      ) {
        setError('Register Face ID / Biometrics first.');
        return;
      }
      if (
        settings.appLock.mode === 'both' &&
        (!settings.appLock.passwordHash || !settings.appLock.webauthnCredentialId)
      ) {
        setError('Set an App Lock password and register Biometrics first.');
        return;
      }
    }
    const next = await saveUserSettings({
      ...settings,
      appLock: { ...settings.appLock, enabled: !settings.appLock.enabled },
    });
    onSettingsUpdated(next);
    showOk(next.appLock.enabled ? 'App Lock enabled.' : 'App Lock disabled.');
  };

  const handleSaveAppLockPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const next = await setAppLockPassword(settings, appLockPass);
      setAppLockPass('');
      onSettingsUpdated(next);
      showOk('App Lock password saved.');
    } catch (err) {
      showErr(err, 'Invalid App Lock password.');
    }
  };

  const handleEnrollBiometrics = async () => {
    try {
      const cred = await registerPlatformBiometric(
        account.id,
        account.username,
        account.fullName
      );
      const next = await saveUserSettings({
        ...settings,
        appLock: {
          ...settings.appLock,
          webauthnCredentialId: cred.credentialId,
          webauthnUserHandle: cred.userHandle,
        },
      });
      onSettingsUpdated(next);
      showOk('Platform biometric passkey registered.');
    } catch (err) {
      showErr(err, 'Biometric registration failed.');
    }
  };

  const handleSaveChatPin = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const next = await setPersonalChatPin(settings, chatPinInput);
      setChatPinInput('');
      onSettingsUpdated(next);
      showOk('Personal Chat PIN saved.');
    } catch (err) {
      showErr(err, 'Invalid Chat PIN.');
    }
  };

  const handleToggleChatLockContact = async (contactId: string) => {
    if (!settings.chatPin.pinHash) {
      setError('Set a Personal Chat PIN first.');
      return;
    }
    const exists = settings.chatPin.lockedContactIds.includes(contactId);
    const lockedContactIds = exists
      ? settings.chatPin.lockedContactIds.filter((id) => id !== contactId)
      : [...settings.chatPin.lockedContactIds, contactId];
    const next = await saveUserSettings({
      ...settings,
      chatPin: { ...settings.chatPin, enabled: true, lockedContactIds },
    });
    onSettingsUpdated(next);
  };

  const handleRevokeSession = async (sessionId: string) => {
    await revokeSession(sessionId);
    const list = await listUserSessions(account.id);
    setSessions(list);
    showOk('Session revoked.');
  };

  const handleRegenerateRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const key = await regenerateRecoveryKey(account.id, recoveryPass);
      setNewRecoveryKey(key);
      setRecoveryPass('');
      showOk('New recovery key generated. Store it safely.');
    } catch (err) {
      showErr(err, 'Could not regenerate recovery key.');
    }
  };

  const handlePurgeExpired = async () => {
    const count = await purgeExpiredRelayPackets(account.id);
    const est = await getStorageEstimate();
    setStorageInfo(est);
    showOk(`Purged ${count} expired relay packet(s).`);
  };

  const handleDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await deleteUserAccount(account.id, deletePass);
      onAccountDeleted();
    } catch (err) {
      showErr(err, 'Incorrect password.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
          {t('settingsTitle')}
        </h2>
        <PWAInstallButton />
      </div>

      {feedback && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
          {feedback}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </div>
      )}

      {/* 1. Account Information & Edit Profile */}
      <section className="rounded-2xl border border-slate-200/80 bg-white/88 p-6 backdrop-blur-md dark:border-blue-500/20 dark:bg-[#0A1633]/82">
        <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
          {t('sectionAccount')}
        </h3>
        <div className="mt-4 flex flex-wrap items-center gap-4">
          {account.avatarDataUrl ? (
            <img
              src={account.avatarDataUrl}
              alt={account.fullName}
              className="h-14 w-14 rounded-full object-cover"
              referrerPolicy="no-referrer"
            />
          ) : (
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-blue-100 text-base font-bold text-blue-700 dark:bg-blue-950 dark:text-blue-300">
              {account.fullName.slice(0, 2).toUpperCase()}
            </div>
          )}
          <div>
            <p className="text-sm font-semibold">{account.phoneNumber}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t('lastConnected')}:{' '}
              {account.lastConnectedAt
                ? new Date(account.lastConnectedAt).toLocaleString()
                : new Date(account.updatedAt).toLocaleString()}
            </p>
            <label className="mt-1.5 inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400">
              <Upload className="h-3.5 w-3.5" />
              <span>{t('uploadPhoto')}</span>
              <input type="file" accept="image/*" onChange={handleAvatarChange} className="hidden" />
            </label>
          </div>
        </div>

        <form onSubmit={(e) => void handleSaveProfile(e)} className="mt-5 grid gap-3 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              {t('fullName')}
            </label>
            <input
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              {t('username')}
            </label>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))}
              className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 font-mono text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>
          <div className="sm:col-span-2">
            <button
              type="submit"
              className="min-h-[44px] rounded-xl bg-blue-600 px-5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
            >
              {t('editProfile')}
            </button>
          </div>
        </form>

        <form
          onSubmit={(e) => void handleChangePassword(e)}
          className="mt-6 grid gap-3 border-t border-slate-100 pt-5 dark:border-slate-800 sm:grid-cols-2"
        >
          <input
            type="password"
            value={currPass}
            onChange={(e) => setCurrPass(e.target.value)}
            placeholder={t('currentPassword')}
            required
            className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          />
          <input
            type="password"
            value={newPass}
            onChange={(e) => setNewPass(e.target.value)}
            placeholder={t('newPassword')}
            required
            minLength={8}
            className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          />
          <div className="sm:col-span-2">
            <button
              type="submit"
              className="min-h-[44px] rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
            >
              {t('changePassword')}
            </button>
          </div>
        </form>
      </section>

      {/* 2. Privacy & Security (App Lock, Biometrics, Auto-Lock, Chat PIN, Sessions) */}
      <section className="rounded-2xl border border-slate-200/80 bg-white/88 p-6 backdrop-blur-md dark:border-blue-500/20 dark:bg-[#0A1633]/82 space-y-6">
        <div className="flex items-center gap-2 text-blue-600 dark:text-blue-400">
          <Shield className="h-5 w-5" />
          <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
            {t('sectionPrivacy')}
          </h3>
        </div>

        {/* App Lock Toggle & Mode */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-semibold">{t('appLockTitle')}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {settings.appLock.enabled ? 'Enabled' : 'Disabled'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleToggleAppLock()}
            className={`min-h-[44px] rounded-xl px-4 py-2 text-xs font-semibold ${
              settings.appLock.enabled
                ? 'bg-red-600 text-white hover:bg-red-700'
                : 'bg-blue-600 text-white hover:bg-blue-700'
            }`}
          >
            {settings.appLock.enabled ? t('disableAppLock') : t('enableAppLock')}
          </button>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              {t('appLockMode')}
            </label>
            <select
              value={settings.appLock.mode}
              onChange={(e) =>
                void saveUserSettings({
                  ...settings,
                  appLock: { ...settings.appLock, mode: e.target.value as AppLockMode },
                }).then(onSettingsUpdated)
              }
              className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              <option value="password">{t('modePassword')}</option>
              <option value="biometric">{t('modeBiometric')}</option>
              <option value="both">{t('modeBoth')}</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              {t('autoLockLabel')}
            </label>
            <select
              value={settings.appLock.autoLockMs}
              onChange={(e) =>
                void saveUserSettings({
                  ...settings,
                  appLock: {
                    ...settings.appLock,
                    autoLockMs: Number(e.target.value) as AutoLockTimeout,
                  },
                }).then(onSettingsUpdated)
              }
              className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              <option value={0}>{t('autoLockImmediate')}</option>
              <option value={60000}>{t('autoLock1m')}</option>
              <option value={300000}>{t('autoLock5m')}</option>
              <option value={900000}>{t('autoLock15m')}</option>
              <option value={-1}>{t('autoLockNever')}</option>
            </select>
          </div>
        </div>

        {/* App Lock Password */}
        <form onSubmit={(e) => void handleSaveAppLockPassword(e)} className="flex flex-col gap-2 sm:flex-row">
          <input
            type="password"
            value={appLockPass}
            onChange={(e) => setAppLockPass(e.target.value)}
            placeholder={
              settings.appLock.passwordHash
                ? t('changeAppLockPassword')
                : t('setAppLockPassword')
            }
            minLength={4}
            required
            className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          />
          <button
            type="submit"
            className="min-h-[44px] rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white dark:bg-blue-600"
          >
            {settings.appLock.passwordHash ? t('changeAppLockPassword') : t('setAppLockPassword')}
          </button>
        </form>

        {/* Biometrics / WebAuthn */}
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-800/50">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="flex items-center gap-2 text-sm font-semibold">
                <Fingerprint className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                <span>{t('enrollBiometrics')}</span>
              </p>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                {biometricCap?.platformAuthenticatorAvailable
                  ? settings.appLock.webauthnCredentialId
                    ? 'Platform biometric passkey enrolled.'
                    : 'Platform authenticator (Face ID / Touch ID / Windows Hello / Android Biometrics) is available.'
                  : biometricCap?.reason || 'Checking device biometric capability...'}
              </p>
            </div>
            <button
              type="button"
              disabled={!biometricCap?.platformAuthenticatorAvailable}
              onClick={() => void handleEnrollBiometrics()}
              className="min-h-[44px] rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
            >
              {t('enrollBiometrics')}
            </button>
          </div>
        </div>

        {/* Personal Chat PIN & Secure Chat Lock */}
        <div className="border-t border-slate-100 pt-5 dark:border-slate-800 space-y-3">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <Lock className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            <span>{t('personalChatPinTitle')}</span>
          </p>
          <form onSubmit={(e) => void handleSaveChatPin(e)} className="flex flex-col gap-2 sm:flex-row">
            <input
              type="password"
              inputMode="numeric"
              value={chatPinInput}
              onChange={(e) => setChatPinInput(e.target.value)}
              placeholder={t('setChatPin')}
              pattern="\d{4,8}"
              required
              className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 font-mono text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <button
              type="submit"
              className="min-h-[44px] rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white dark:bg-blue-600"
            >
              {t('save')}
            </button>
          </form>

          {contacts.length > 0 && (
            <div className="space-y-1.5 pt-2">
              {contacts.map((c) => {
                const locked = settings.chatPin.lockedContactIds.includes(c.id);
                return (
                  <div key={c.id} className="flex items-center justify-between py-1 text-xs">
                    <span>
                      {c.fullName} (@{c.username})
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleToggleChatLockContact(c.id)}
                      className={`rounded-lg px-3 py-1.5 font-semibold ${
                        locked
                          ? 'bg-blue-600 text-white'
                          : 'border border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {locked ? 'Locked' : 'Unlocked'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Account Session Management */}
        <div className="border-t border-slate-100 pt-5 dark:border-slate-800 space-y-3">
          <p className="text-sm font-semibold">{t('sessionManagement')}</p>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {sessions.map((s) => (
              <div key={s.id} className="flex items-center justify-between py-2.5 text-xs">
                <div>
                  <p className="font-semibold">
                    {s.deviceLabel} {s.isCurrent ? `(${t('currentSessionTag')})` : ''}
                  </p>
                  <p className="text-slate-500 tabular-nums">
                    {new Date(s.lastActiveAt).toLocaleString()}
                  </p>
                </div>
                {!s.isCurrent && (
                  <button
                    type="button"
                    onClick={() => void handleRevokeSession(s.id)}
                    className="rounded-lg border border-red-200 px-3 py-1.5 font-medium text-red-600 hover:bg-red-50 dark:border-red-900"
                  >
                    {t('revokeSession')}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 3. Chats — Export, Import & E2E Cloud / WebRTC Snapshot Sync */}
      <ChatBackupPanel
        account={account}
        contacts={contacts}
        onDataImported={() => {
          void getStorageEstimate().then(setStorageInfo);
          onDataImported();
        }}
      />

      <CloudSnapshotSyncPanel
        account={account}
        onDataSynced={() => {
          void getStorageEstimate().then(setStorageInfo);
          onDataImported();
        }}
      />

      {/* 4. Language & Theme */}
      <section className="rounded-2xl border border-slate-200/80 bg-white/88 p-6 backdrop-blur-md dark:border-blue-500/20 dark:bg-[#0A1633]/82 space-y-5">
        <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
          {t('sectionAppearance')}
        </h3>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <p className="mb-2 flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-400">
              <Globe className="h-4 w-4" />
              <span>{t('language')}</span>
            </p>
            <div className="flex gap-2">
              {(['en', 'bn'] as Language[]).map((lang) => (
                <button
                  key={lang}
                  type="button"
                  onClick={() => void handleLanguageChange(lang)}
                  className={`min-h-[44px] flex-1 rounded-xl border text-xs font-semibold ${
                    settings.language === lang
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : 'border-slate-200 text-slate-700 dark:border-slate-700 dark:text-slate-200'
                  }`}
                >
                  {lang === 'en' ? t('english') : t('bangla')}
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="mb-2 text-xs font-medium text-slate-600 dark:text-slate-400">Theme</p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void handleThemeChange('light')}
                className={`flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl border text-xs font-semibold ${
                  settings.theme === 'light'
                    ? 'border-blue-600 bg-blue-600 text-white'
                    : 'border-slate-200 text-slate-700 dark:border-slate-700 dark:text-slate-200'
                }`}
              >
                <Sun className="h-4 w-4" />
                <span>{t('themeLight')}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleThemeChange('dark')}
                className={`flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl border text-xs font-semibold ${
                  settings.theme === 'dark'
                    ? 'border-blue-600 bg-blue-600 text-white'
                    : 'border-slate-200 text-slate-700 dark:border-slate-700 dark:text-slate-200'
                }`}
              >
                <Moon className="h-4 w-4" />
                <span>{t('themeDark')}</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 4. Bluetooth, Battery Saving & Storage */}
      <section className="rounded-2xl border border-slate-200/80 bg-white/88 p-6 backdrop-blur-md dark:border-blue-500/20 dark:bg-[#0A1633]/82 space-y-5">
        <div className="flex items-center gap-2 text-blue-600 dark:text-blue-400">
          <Bluetooth className="h-5 w-5" />
          <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
            {t('sectionConnectivity')}
          </h3>
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Web Bluetooth: {cap.webBluetoothSupported ? 'Supported' : cap.webBluetoothReason}
        </p>

        <label className="flex items-center justify-between gap-4 py-1 text-sm">
          <span>{t('relayModeToggle')}</span>
          <input
            type="checkbox"
            checked={settings.relayEnabled}
            onChange={(e) =>
              void saveUserSettings({ ...settings, relayEnabled: e.target.checked }).then(
                onSettingsUpdated
              )
            }
            className="h-5 w-5 accent-blue-600"
          />
        </label>

        <div className="border-t border-slate-100 pt-5 dark:border-slate-800 space-y-3">
          <div className="flex items-center gap-2 text-blue-600 dark:text-blue-400">
            <BatteryCharging className="h-5 w-5" />
            <h4 className="font-display text-sm font-bold text-slate-900 dark:text-white">
              {t('sectionBattery')}
            </h4>
          </div>
          <label className="flex items-center justify-between gap-4 text-sm">
            <span>{t('batterySavingToggle')}</span>
            <input
              type="checkbox"
              checked={settings.batterySaving}
              onChange={(e) =>
                void saveUserSettings({
                  ...settings,
                  batterySaving: e.target.checked,
                  manualScanOnly: e.target.checked ? true : settings.manualScanOnly,
                  reduceAnimations: e.target.checked ? true : settings.reduceAnimations,
                }).then(onSettingsUpdated)
              }
              className="h-5 w-5 accent-blue-600"
            />
          </label>
          <label className="flex items-center justify-between gap-4 text-sm">
            <span>{t('manualScanToggle')}</span>
            <input
              type="checkbox"
              checked={settings.manualScanOnly}
              onChange={(e) =>
                void saveUserSettings({ ...settings, manualScanOnly: e.target.checked }).then(
                  onSettingsUpdated
                )
              }
              className="h-5 w-5 accent-blue-600"
            />
          </label>
          <label className="flex items-center justify-between gap-4 text-sm">
            <span>{t('reduceAnimationsToggle')}</span>
            <input
              type="checkbox"
              checked={settings.reduceAnimations}
              onChange={(e) =>
                void saveUserSettings({ ...settings, reduceAnimations: e.target.checked }).then(
                  onSettingsUpdated
                )
              }
              className="h-5 w-5 accent-blue-600"
            />
          </label>
        </div>

        <div className="border-t border-slate-100 pt-5 dark:border-slate-800 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2 text-sm">
            <HardDrive className="h-4 w-4 text-slate-500" />
            <span>
              {t('storageUsed')}:{' '}
              <span className="font-mono tabular-nums">
                {storageInfo ? formatBytes(storageInfo.usedBytes) : '—'}
              </span>
            </span>
          </div>
          <button
            type="button"
            onClick={() => void handlePurgeExpired()}
            className="min-h-[40px] rounded-xl border border-slate-200 px-4 py-2 text-xs font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            Purge Expired Relay Packets
          </button>
        </div>
      </section>

      {/* 5. Recovery Key, Logout & Delete Account */}
      <section className="rounded-2xl border border-slate-200/80 bg-white/88 p-6 backdrop-blur-md dark:border-blue-500/20 dark:bg-[#0A1633]/82 space-y-5">
        <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
          {t('sectionDanger')}
        </h3>

        <form onSubmit={(e) => void handleRegenerateRecovery(e)} className="flex flex-col gap-2 sm:flex-row">
          <input
            type="password"
            value={recoveryPass}
            onChange={(e) => setRecoveryPass(e.target.value)}
            placeholder={t('password')}
            required
            className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          />
          <button
            type="submit"
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            <KeyRound className="h-4 w-4" />
            <span>Regenerate Recovery Key</span>
          </button>
        </form>

        {newRecoveryKey && (
          <div className="rounded-xl border border-blue-200 bg-blue-50 p-3 font-mono text-xs break-all dark:border-blue-900 dark:bg-blue-950/40">
            {newRecoveryKey}
          </div>
        )}

        <div className="flex flex-wrap gap-3 border-t border-slate-100 pt-5 dark:border-slate-800">
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700"
          >
            <LogOut className="h-4 w-4" />
            <span>{t('logout')}</span>
          </button>
        </div>

        <form
          onSubmit={(e) => void handleDeleteAccount(e)}
          className="rounded-xl border border-red-200 bg-red-50/70 p-4 dark:border-red-900/60 dark:bg-red-950/30 space-y-3"
        >
          <p className="text-xs font-medium text-red-800 dark:text-red-300">
            {t('deleteAccountWarning')}
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="password"
              value={deletePass}
              onChange={(e) => setDeletePass(e.target.value)}
              placeholder={t('password')}
              required
              className="min-h-[44px] flex-1 rounded-xl border border-red-200 bg-white px-3.5 text-sm text-slate-900 dark:border-red-900 dark:bg-slate-900 dark:text-white"
            />
            <button
              type="submit"
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-red-600 px-5 py-2 text-xs font-semibold text-white hover:bg-red-700"
            >
              <Trash2 className="h-4 w-4" />
              <span>{t('deleteAccount')}</span>
            </button>
          </div>
        </form>
      </section>
    </div>
  );
};
