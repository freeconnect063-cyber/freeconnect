import React, { useState } from 'react';
import { ArrowLeft, Eye, EyeOff, KeyRound } from 'lucide-react';
import { loginWithCredentials, recoverAccountWithKey } from '../account/accountStore';
import { FuturisticBackdrop } from '../components/FuturisticBackdrop';
import { FreeConnectLogo } from '../components/Logo';
import { ThemeToggle } from '../components/ThemeToggle';
import { useI18n } from '../services/i18n';
import type { UserAccount, UserSession } from '../types';

interface LoginPageProps {
  initialIdentifier?: string;
  onBack: () => void;
  onLoggedIn: (account: UserAccount, session: UserSession) => void;
  onGoRegister: () => void;
}

export const LoginPage: React.FC<LoginPageProps> = ({
  initialIdentifier = '',
  onBack,
  onLoggedIn,
  onGoRegister,
}) => {
  const { t } = useI18n();
  const [mode, setMode] = useState<'login' | 'recover'>('login');
  const [identifier, setIdentifier] = useState(initialIdentifier);
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);

  const [recoveryKey, setRecoveryKey] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    setBusy(true);
    try {
      const { account, session } = await loginWithCredentials(identifier, password);
      onLoggedIn(account, session);
    } catch {
      setError(t('invalidCredentials'));
    } finally {
      setBusy(false);
    }
  };

  const handleRecover = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    setBusy(true);
    try {
      await recoverAccountWithKey(identifier, recoveryKey, newPassword);
      setSuccess(t('passwordResetSuccess'));
      setMode('login');
      setPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Recovery failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative min-h-screen px-4 py-8 text-slate-900 dark:text-slate-100">
      <FuturisticBackdrop animated />
      <div className="relative z-10 mx-auto max-w-md">
        <div className="mb-6 flex items-center justify-between">
          <button
            type="button"
            onClick={mode === 'recover' ? () => setMode('login') : onBack}
            className="inline-flex min-h-[44px] items-center gap-2 text-sm font-medium text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>{t('back')}</span>
          </button>
          <div className="flex items-center gap-2.5">
            <ThemeToggle />
            <FreeConnectLogo variant="full" size="sm" />
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-white/90 p-6 backdrop-blur-xl dark:border-blue-500/25 dark:bg-[#0A1633]/85 sm:p-8">
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            {mode === 'login' ? t('loginTitle') : t('recoveryTitle')}
          </h1>

          {error && (
            <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              {error}
            </div>
          )}
          {success && (
            <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
              {success}
            </div>
          )}

          {mode === 'login' ? (
            <form onSubmit={(e) => void handleLogin(e)} className="mt-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t('loginIdentifier')}
                </label>
                <input
                  type="text"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="+8801712345678 / username"
                  required
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t('password')}
                </label>
                <div className="relative mt-1.5">
                  <input
                    type={showPass ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 pr-12 text-sm text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass(!showPass)}
                    aria-label={showPass ? t('hidePassword') : t('showPassword')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-slate-500"
                  >
                    {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="min-h-[48px] w-full rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-50"
              >
                {t('login')}
              </button>

              <div className="flex flex-col gap-2 pt-2 text-center">
                <button
                  type="button"
                  onClick={() => {
                    setMode('recover');
                    setError('');
                  }}
                  className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                >
                  {t('forgotPassword')}
                </button>
                <button
                  type="button"
                  onClick={onGoRegister}
                  className="text-xs font-medium text-slate-600 hover:underline dark:text-slate-400"
                >
                  {t('createAccount')}
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={(e) => void handleRecover(e)} className="mt-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t('loginIdentifier')}
                </label>
                <input
                  type="text"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  required
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t('recoveryKeyInput')}
                </label>
                <input
                  type="text"
                  value={recoveryKey}
                  onChange={(e) => setRecoveryKey(e.target.value)}
                  placeholder="XXXX-XXXX-XXXX-XXXX-..."
                  required
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t('newPassword')}
                </label>
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                  minLength={8}
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white hover:bg-blue-700"
              >
                <KeyRound className="h-4 w-4" />
                <span>{t('resetPassword')}</span>
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
