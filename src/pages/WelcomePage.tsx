import React from 'react';
import { Globe, ShieldCheck, Smartphone, WifiOff } from 'lucide-react';
import { FuturisticBackdrop } from '../components/FuturisticBackdrop';
import { FreeConnectLogo } from '../components/Logo';
import { PWAInstallButton } from '../components/PWAInstallButton';
import { ThemeToggle } from '../components/ThemeToggle';
import { useI18n } from '../services/i18n';
import type { Language } from '../types';

interface WelcomePageProps {
  onCreateAccount: () => void;
  onLogin: () => void;
}

export const WelcomePage: React.FC<WelcomePageProps> = ({ onCreateAccount, onLogin }) => {
  const { language, setLanguage, t } = useI18n();

  return (
    <div className="relative min-h-screen text-slate-900 dark:text-slate-100 flex flex-col">
      <FuturisticBackdrop animated />

      {/* Top Bar */}
      <header className="relative z-10 mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-6 py-5">
        <FreeConnectLogo variant="full" size="sm" />

        <div className="flex items-center gap-2.5">
          <div className="flex items-center gap-1 rounded-xl border border-slate-200/80 bg-white/80 p-1 backdrop-blur-md dark:border-blue-500/25 dark:bg-slate-900/75">
            <Globe className="ml-2 h-4 w-4 text-cyan-600 dark:text-cyan-400" />
            {(['en', 'bn'] as Language[]).map((lang) => (
              <button
                key={lang}
                type="button"
                onClick={() => setLanguage(lang)}
                className={`min-h-[34px] rounded-lg px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  language === lang
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                }`}
              >
                {lang === 'en' ? 'English' : 'বাংলা'}
              </button>
            ))}
          </div>
          <ThemeToggle />
          <PWAInstallButton compact />
        </div>
      </header>

      {/* Main Content */}
      <main className="relative z-10 mx-auto flex w-full max-w-6xl flex-1 items-center px-6 py-8 md:py-12">
        <div className="grid w-full items-stretch gap-10 lg:grid-cols-12">
          <div className="flex flex-col justify-center lg:col-span-7">
            <div className="mb-6 flex items-center gap-4">
              <FreeConnectLogo variant="icon" size="xl" />
            </div>

            <h1 className="font-display text-4xl font-extrabold tracking-tight text-slate-950 dark:text-white sm:text-5xl lg:text-6xl">
              {t('welcomeTitle')}
            </h1>
            <p className="mt-3 font-display text-xl font-semibold text-blue-700 dark:text-cyan-300 sm:text-2xl [text-wrap:balance]">
              {t('welcomeTagline')}
            </p>
            <p className="mt-2 max-w-xl text-base leading-relaxed text-slate-600 dark:text-slate-300 sm:text-lg">
              {t('welcomeSubtitle')}
            </p>

            <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
              <button
                type="button"
                onClick={onCreateAccount}
                className="min-h-[48px] rounded-xl bg-blue-600 px-8 py-3 text-sm font-semibold text-white shadow-lg shadow-blue-600/25 transition-colors hover:bg-blue-700 whitespace-nowrap"
              >
                {t('createAccount')}
              </button>
              <button
                type="button"
                onClick={onLogin}
                className="min-h-[48px] rounded-xl border border-slate-300 bg-white/85 px-8 py-3 text-sm font-semibold text-slate-900 backdrop-blur-md transition-colors hover:bg-white dark:border-cyan-400/35 dark:bg-slate-900/75 dark:text-white dark:hover:bg-slate-800/90 whitespace-nowrap"
              >
                {t('login')}
              </button>
            </div>

            <div className="mt-8 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-600 dark:text-slate-300">
              <span>Web Crypto E2EE</span>
              <span aria-hidden="true">·</span>
              <span>IndexedDB Local Storage</span>
              <span aria-hidden="true">·</span>
              <span>Bluetooth GATT &amp; WebRTC P2P</span>
              <span aria-hidden="true">·</span>
              <span>Installable Offline PWA</span>
            </div>
          </div>

          <div className="flex flex-col justify-center lg:col-span-5">
            <div className="rounded-2xl border border-slate-200/80 bg-white/85 p-6 backdrop-blur-xl dark:border-blue-500/25 dark:bg-[#0A1633]/80 sm:p-8">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                {t('homeOfflineDistinctionTitle')}
              </h2>
              <div className="mt-6 space-y-5 divide-y divide-slate-200/70 dark:divide-blue-500/15">
                <div className="flex gap-3.5">
                  <WifiOff className="mt-0.5 h-5 w-5 shrink-0 text-blue-600 dark:text-cyan-400" />
                  <div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      {t('offlineAppReady')}
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                      {t('homeOfflineDistinctionBody')}
                    </p>
                  </div>
                </div>
                <div className="flex gap-3.5 pt-5">
                  <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-blue-600 dark:text-cyan-400" />
                  <div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      {t('sectionPrivacy')}
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                      {t('smsProviderNotice')}
                    </p>
                  </div>
                </div>
                <div className="flex gap-3.5 pt-5">
                  <Smartphone className="mt-0.5 h-5 w-5 shrink-0 text-blue-600 dark:text-cyan-400" />
                  <div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      {t('language')}
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                      {t('english')} / {t('bangla')}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};
