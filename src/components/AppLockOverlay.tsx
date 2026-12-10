import React, { useState } from 'react';
import { Fingerprint, KeyRound, Lock } from 'lucide-react';
import { verifyAccountPassword } from '../account/accountStore';
import { verifyPlatformBiometric } from '../security/webauthn';
import { saveUserSettings, verifyAppLockPassword } from '../settings/settingsStore';
import { useI18n } from '../services/i18n';
import type { UserSettings } from '../types';
import { FuturisticBackdrop } from './FuturisticBackdrop';
import { FreeConnectLogo } from './Logo';

interface AppLockOverlayProps {
  userId: string;
  settings: UserSettings;
  onUnlock: () => void;
  onSettingsUpdated: (next: UserSettings) => void;
}

export const AppLockOverlay: React.FC<AppLockOverlayProps> = ({
  userId,
  settings,
  onUnlock,
  onSettingsUpdated,
}) => {
  const { t } = useI18n();
  const [password, setPassword] = useState('');
  const [accountPassword, setAccountPassword] = useState('');
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const canBiometric =
    (settings.appLock.mode === 'biometric' || settings.appLock.mode === 'both') &&
    !!settings.appLock.webauthnCredentialId;

  const canPassword =
    (settings.appLock.mode === 'password' || settings.appLock.mode === 'both') &&
    !!settings.appLock.passwordHash;

  const handlePasswordUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const ok = await verifyAppLockPassword(settings, password);
      if (ok) {
        setPassword('');
        onUnlock();
      } else {
        setError(t('invalidCredentials'));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleBiometricUnlock = async () => {
    if (!settings.appLock.webauthnCredentialId) return;
    setError('');
    setBusy(true);
    try {
      const ok = await verifyPlatformBiometric(settings.appLock.webauthnCredentialId);
      if (ok) onUnlock();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Biometric authentication failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const ok = await verifyAccountPassword(userId, accountPassword);
      if (!ok) {
        setError(t('invalidCredentials'));
        return;
      }
      const next = await saveUserSettings({
        ...settings,
        appLock: {
          ...settings.appLock,
          enabled: false,
        },
      });
      onSettingsUpdated(next);
      onUnlock();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-md">
      <FuturisticBackdrop animated={false} />
      <div className="relative z-10 w-full max-w-md rounded-2xl border border-slate-200/80 bg-white/95 p-6 shadow-2xl backdrop-blur-xl dark:border-blue-500/30 dark:bg-[#0A1633]/92">
        <div className="flex flex-col items-center text-center">
          <FreeConnectLogo variant="full" size="md" />
          <div className="mt-4 inline-flex h-10 w-10 items-center justify-center rounded-full bg-blue-50 text-blue-600 dark:bg-blue-950/70 dark:text-cyan-400">
            <Lock className="h-5 w-5" />
          </div>
          <h2 className="mt-3 text-xl font-bold text-slate-900 dark:text-white">
            {t('appLockedTitle')}
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {t('appLockedSubtitle')}
          </p>
        </div>

        {error && (
          <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
            {error}
          </div>
        )}

        {!recoveryMode ? (
          <div className="mt-6 space-y-4">
            {canBiometric && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleBiometricUnlock()}
                className="flex min-h-[48px] w-full items-center justify-center gap-2.5 rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-50"
              >
                <Fingerprint className="h-5 w-5" />
                <span>{t('unlockWithBiometric')}</span>
              </button>
            )}

            {canPassword && (
              <form onSubmit={(e) => void handlePasswordUnlock(e)} className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t('unlockWithPassword')}
                  </label>
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    autoFocus={!canBiometric}
                    className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3 text-sm text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-700"
                >
                  <KeyRound className="h-4 w-4" />
                  <span>{t('confirm')}</span>
                </button>
              </form>
            )}

            <button
              type="button"
              onClick={() => {
                setRecoveryMode(true);
                setError('');
              }}
              className="w-full py-2 text-center text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
            >
              {t('forgotAppLock')}
            </button>
          </div>
        ) : (
          <form onSubmit={(e) => void handleRecovery(e)} className="mt-6 space-y-3">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              {t('password')} ({t('sectionAccount')})
            </label>
            <input
              type="password"
              value={accountPassword}
              onChange={(e) => setAccountPassword(e.target.value)}
              required
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3 text-sm text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setRecoveryMode(false)}
                className="min-h-[44px] flex-1 rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 dark:border-slate-700 dark:text-slate-200"
              >
                {t('cancel')}
              </button>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[44px] flex-1 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
              >
                {t('disableAppLock')}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
