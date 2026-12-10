import React, { useEffect, useState } from 'react';
import { ArrowLeft, Check, Copy, Eye, EyeOff, KeyRound, ShieldAlert, Upload } from 'lucide-react';
import {
  isPhoneRegistered,
  isUsernameAvailable,
  registerAccount,
} from '../account/accountStore';
import {
  getSMSProviderConfig,
  otpService,
  saveSMSProviderConfig,
} from '../auth/otpProvider';
import { FuturisticBackdrop } from '../components/FuturisticBackdrop';
import { FreeConnectLogo } from '../components/Logo';
import { ThemeToggle } from '../components/ThemeToggle';
import { useI18n } from '../services/i18n';

interface RegisterPageProps {
  onBack: () => void;
  onRegisteredGoLogin: (prefillIdentifier: string) => void;
}

const COUNTRY_CODES = [
  { code: '+880', label: 'BD (+880)' },
  { code: '+1', label: 'US/CA (+1)' },
  { code: '+44', label: 'UK (+44)' },
  { code: '+91', label: 'IN (+91)' },
  { code: '+971', label: 'AE (+971)' },
  { code: '+65', label: 'SG (+65)' },
  { code: '+60', label: 'MY (+60)' },
  { code: '+966', label: 'SA (+966)' },
  { code: '+49', label: 'DE (+49)' },
  { code: '+61', label: 'AU (+61)' },
];

export const RegisterPage: React.FC<RegisterPageProps> = ({
  onBack,
  onRegisteredGoLogin,
}) => {
  const { t } = useI18n();
  const [step, setStep] = useState<'phone' | 'otp' | 'profile' | 'recovery'>('phone');

  // Step 1 & 2 state
  const [countryCode, setCountryCode] = useState('+880');
  const [phoneDigits, setPhoneDigits] = useState('');
  const [otpInput, setOtpInput] = useState('');
  const [otpMode, setOtpMode] = useState<'webhook' | 'local_unconfigured' | null>(null);
  const [localChallenge, setLocalChallenge] = useState<string | undefined>();
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [nowTick, setNowTick] = useState(Date.now());
  const [showGatewayConfig, setShowGatewayConfig] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState(() => getSMSProviderConfig()?.webhookUrl || '');

  // Step 3 state
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [avatarDataUrl, setAvatarDataUrl] = useState<string | undefined>();

  // Step 4 state
  const [recoveryKey, setRecoveryKey] = useState('');
  const [copiedKey, setCopiedKey] = useState(false);

  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (cooldownUntil <= Date.now()) return;
    const id = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, [cooldownUntil]);

  const fullPhone = `${countryCode}${phoneDigits.replace(/[^0-9]/g, '')}`;
  const cooldownSec = Math.max(0, Math.ceil((cooldownUntil - nowTick) / 1000));

  const handleSaveGateway = () => {
    setError('');
    setInfo('');
    try {
      saveSMSProviderConfig(webhookUrl.trim() ? { webhookUrl } : null);
      setInfo(webhookUrl.trim() ? 'SMS gateway saved.' : 'SMS gateway cleared.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid webhook URL.');
    }
  };

  const handleRequestOTP = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setError('');
    setInfo('');
    const cleanedDigits = phoneDigits.replace(/[^0-9]/g, '');
    if (cleanedDigits.length < 6 || cleanedDigits.length > 15) {
      setError('Enter a valid phone number (6-15 digits).');
      return;
    }

    setBusy(true);
    try {
      if (await isPhoneRegistered(fullPhone)) {
        setError('This phone number is already registered.');
        return;
      }
      const res = await otpService.requestOTP(fullPhone);
      setOtpMode(res.mode);
      setLocalChallenge(res.localChallengeCode);
      setCooldownUntil(res.cooldownUntil);
      setStep('otp');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to request verification code.';
      if (msg.startsWith('COOLDOWN:')) {
        const ts = Number(msg.split(':')[1]);
        setCooldownUntil(ts);
        setError(t('otpCooldownError'));
      } else if (msg === 'RATE_LIMITED') {
        setError(t('otpRateLimitError'));
      } else if (msg.startsWith('TOO_MANY_ATTEMPTS:')) {
        setError(t('otpLockedError'));
      } else {
        setError(msg);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOTP = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const result = await otpService.verifyOTP(fullPhone, otpInput);
      if (result.verified) {
        setStep('profile');
        return;
      }
      if (result.reason === 'expired') setError(t('otpExpiredError'));
      else if (result.reason === 'locked') setError(t('otpLockedError'));
      else if (result.reason === 'invalid') {
        setError(`${t('otpInvalidError')} ${result.attemptsRemaining ?? 0}`);
      } else {
        setError('Verification session not found. Request a new code.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleAvatarUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Please select a valid image file.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setAvatarDataUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (password.length < 8) {
      setError(t('passwordMinLength'));
      return;
    }
    if (password !== confirmPassword) {
      setError(t('passwordsMismatch'));
      return;
    }

    setBusy(true);
    try {
      if (!(await isUsernameAvailable(username))) {
        setError('Username is already taken.');
        return;
      }
      const { recoveryKey: generatedKey } = await registerAccount({
        fullName,
        username,
        phoneNumber: fullPhone,
        password,
        avatarDataUrl,
      });
      setRecoveryKey(generatedKey);
      setStep('recovery');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Account creation failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleCopyKey = async () => {
    try {
      await navigator.clipboard.writeText(recoveryKey);
      setCopiedKey(true);
      setTimeout(() => setCopiedKey(false), 2000);
    } catch {
      // Fallback ignored
    }
  };

  return (
    <div className="relative min-h-screen px-4 py-8 text-slate-900 dark:text-slate-100">
      <FuturisticBackdrop animated />
      <div className="relative z-10 mx-auto max-w-lg">
        <div className="mb-6 flex items-center justify-between">
          <button
            type="button"
            onClick={step === 'phone' ? onBack : () => setStep('phone')}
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
            {t('regTitle')}
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span className={step === 'phone' ? 'font-semibold text-blue-600 dark:text-blue-400' : ''}>
              1. {t('regStep1')}
            </span>
            <span aria-hidden="true">·</span>
            <span className={step === 'otp' ? 'font-semibold text-blue-600 dark:text-blue-400' : ''}>
              2. {t('regStep2')}
            </span>
            <span aria-hidden="true">·</span>
            <span className={step === 'profile' ? 'font-semibold text-blue-600 dark:text-blue-400' : ''}>
              3. {t('regStep3')}
            </span>
            <span aria-hidden="true">·</span>
            <span className={step === 'recovery' ? 'font-semibold text-blue-600 dark:text-blue-400' : ''}>
              4. {t('regStep4')}
            </span>
          </div>

          {error && (
            <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              {error}
            </div>
          )}
          {info && (
            <div className="mt-4 rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-xs font-medium text-blue-800 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-200">
              {info}
            </div>
          )}

          {step === 'phone' && (
            <form onSubmit={(e) => void handleRequestOTP(e)} className="mt-6 space-y-5">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-300">
                {t('smsProviderNotice')}
              </div>

              <div className="grid grid-cols-12 gap-3">
                <div className="col-span-5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t('countryCode')}
                  </label>
                  <select
                    value={countryCode}
                    onChange={(e) => setCountryCode(e.target.value)}
                    className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  >
                    {COUNTRY_CODES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="col-span-7">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t('phoneNumber')}
                  </label>
                  <input
                    type="tel"
                    inputMode="numeric"
                    value={phoneDigits}
                    onChange={(e) => setPhoneDigits(e.target.value)}
                    placeholder="1712345678"
                    required
                    className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 font-mono text-sm text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => setShowGatewayConfig(!showGatewayConfig)}
                  className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                >
                  {t('configureSmsGateway')}
                </button>
                {showGatewayConfig && (
                  <div className="mt-3 space-y-2.5 rounded-xl border border-slate-200 p-3.5 dark:border-slate-700">
                    <input
                      type="url"
                      value={webhookUrl}
                      onChange={(e) => setWebhookUrl(e.target.value)}
                      placeholder={t('smsWebhookPlaceholder')}
                      className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={handleSaveGateway}
                        className="min-h-[36px] rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white dark:bg-blue-600"
                      >
                        {t('saveGateway')}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setWebhookUrl('');
                          saveSMSProviderConfig(null);
                          setInfo('SMS gateway cleared.');
                        }}
                        className="min-h-[36px] rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium dark:border-slate-700"
                      >
                        {t('clearGateway')}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={busy}
                className="min-h-[48px] w-full rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-50"
              >
                {t('sendOtp')}
              </button>
            </form>
          )}

          {step === 'otp' && (
            <form onSubmit={(e) => void handleVerifyOTP(e)} className="mt-6 space-y-5">
              <p className="text-sm text-slate-600 dark:text-slate-300">
                {t('phoneNumber')}: <span className="font-mono font-semibold">{fullPhone}</span>
              </p>

              {otpMode === 'local_unconfigured' && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-900/60 dark:bg-amber-950/40">
                  <div className="flex items-start gap-2.5">
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
                    <div className="text-xs leading-relaxed text-amber-900 dark:text-amber-200">
                      <p className="font-semibold">{t('noSmsConfiguredTitle')}</p>
                      <p className="mt-1">{t('noSmsConfiguredBody')}</p>
                      {localChallenge && (
                        <p className="mt-2 font-medium">
                          {t('localChallengeLabel')}:{' '}
                          <span className="font-mono text-sm font-bold tracking-widest">
                            {localChallenge}
                          </span>
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t('otpCodeLabel')}
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={otpInput}
                  onChange={(e) => setOtpInput(e.target.value)}
                  placeholder="000000"
                  required
                  className="mt-1.5 min-h-[48px] w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-center font-mono text-lg tracking-[0.35em] text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>

              <button
                type="submit"
                disabled={busy}
                className="min-h-[48px] w-full rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {t('verifyOtp')}
              </button>

              <button
                type="button"
                disabled={busy || cooldownSec > 0}
                onClick={() => void handleRequestOTP()}
                className="min-h-[44px] w-full rounded-xl border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                {cooldownSec > 0 ? `${t('resendOtp')} (${cooldownSec}s)` : t('resendOtp')}
              </button>
            </form>
          )}

          {step === 'profile' && (
            <form onSubmit={(e) => void handleCreateAccount(e)} className="mt-6 space-y-4">
              <div className="flex items-center gap-4">
                {avatarDataUrl ? (
                  <img
                    src={avatarDataUrl}
                    alt="Avatar preview"
                    className="h-16 w-16 rounded-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="flex h-16 w-16 items-center justify-center rounded-full bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
                    <Upload className="h-6 w-6" />
                  </div>
                )}
                <div>
                  <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t('profilePictureOptional')}
                  </p>
                  <div className="mt-1.5 flex items-center gap-2">
                    <label className="cursor-pointer rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800">
                      {t('uploadPhoto')}
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleAvatarUpload}
                        className="hidden"
                      />
                    </label>
                    {avatarDataUrl && (
                      <button
                        type="button"
                        onClick={() => setAvatarDataUrl(undefined)}
                        className="text-xs text-red-600 hover:underline"
                      >
                        {t('removePhoto')}
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t('fullName')}
                </label>
                <input
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  required
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t('username')}
                </label>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))}
                  placeholder="rahim_bd"
                  required
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 font-mono text-sm text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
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
                    minLength={8}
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

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t('confirmPassword')}
                </label>
                <input
                  type={showPass ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                  minLength={8}
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>

              <button
                type="submit"
                disabled={busy}
                className="mt-2 min-h-[48px] w-full rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {t('createAccountSubmit')}
              </button>
            </form>
          )}

          {step === 'recovery' && (
            <div className="mt-6 space-y-5">
              <div className="flex items-center gap-2.5 text-blue-600 dark:text-blue-400">
                <KeyRound className="h-5 w-5" />
                <h2 className="text-base font-bold">{t('recoveryKeyTitle')}</h2>
              </div>
              <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                {t('recoveryKeyDesc')}
              </p>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 font-mono text-sm font-semibold tracking-wider text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white break-all">
                {recoveryKey}
              </div>
              <button
                type="button"
                onClick={() => void handleCopyKey()}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
              >
                {copiedKey ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
                <span>{copiedKey ? t('keyCopied') : t('copyKey')}</span>
              </button>
              <button
                type="button"
                onClick={() => onRegisteredGoLogin(username)}
                className="min-h-[48px] w-full rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white hover:bg-blue-700"
              >
                {t('proceedToLogin')}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
