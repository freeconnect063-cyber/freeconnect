import React from 'react';
import {
  AlertTriangle,
  Bluetooth,
  FolderOpen,
  Link2,
  MessageSquare,
  Radio,
  Shield,
  Users,
} from 'lucide-react';
import type { NavTab } from '../components/AppShell';
import { useI18n } from '../services/i18n';
import { getPlatformCapabilities } from '../services/platform';
import type { UserAccount, UserSettings } from '../types';

interface HomePageProps {
  account: UserAccount;
  settings: UserSettings;
  activePeersCount: number;
  contactsCount: number;
  queuedMessagesCount: number;
  relayPacketsCount: number;
  onNavigate: (tab: NavTab) => void;
}

export const HomePage: React.FC<HomePageProps> = ({
  account,
  settings,
  activePeersCount,
  contactsCount,
  queuedMessagesCount,
  relayPacketsCount,
  onNavigate,
}) => {
  const { t } = useI18n();
  const cap = getPlatformCapabilities();

  return (
    <div className="space-y-8">
      {/* Greeting Banner */}
      <section className="rounded-2xl border border-slate-200/80 bg-white/88 backdrop-blur-md p-6 dark:border-blue-500/20 dark:bg-[#0A1633]/82">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-xs font-medium text-blue-600 dark:text-blue-400">
              @{account.username} · {account.phoneNumber}
            </p>
            <h2 className="mt-1 font-display text-2xl font-bold text-slate-900 dark:text-white">
              {t('homeGreeting')}, {account.fullName}
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              {settings.relayEnabled ? t('relayNodeTitle') : t('manualScanToggle')} · {cap.browserName}
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={() => onNavigate('pairchat')}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
            >
              <Link2 className="h-4 w-4" />
              <span>{t('navPairChat')}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('nearby')}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-5 py-2.5 text-sm font-semibold text-blue-700 hover:bg-blue-100 dark:border-blue-500/30 dark:bg-blue-950/40 dark:text-blue-200 whitespace-nowrap"
            >
              <Bluetooth className="h-4 w-4" />
              <span>{t('startScan')}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('emergency')}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-5 py-2.5 text-sm font-semibold text-red-700 hover:bg-red-100 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300 whitespace-nowrap"
            >
              <AlertTriangle className="h-4 w-4" />
              <span>{t('navEmergency')}</span>
            </button>
          </div>
        </div>
      </section>

      {/* Metrics Row */}
      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200/80 bg-white/88 backdrop-blur-md p-5 dark:border-blue-500/20 dark:bg-[#0A1633]/82">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {t('homeActivePeers')}
          </p>
          <p className="mt-2 font-display text-3xl font-bold tabular-nums text-slate-900 dark:text-white">
            {activePeersCount}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200/80 bg-white/88 backdrop-blur-md p-5 dark:border-blue-500/20 dark:bg-[#0A1633]/82">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {t('homeSavedContacts')}
          </p>
          <p className="mt-2 font-display text-3xl font-bold tabular-nums text-slate-900 dark:text-white">
            {contactsCount}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200/80 bg-white/88 backdrop-blur-md p-5 dark:border-blue-500/20 dark:bg-[#0A1633]/82">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {t('homeQueuedMessages')}
          </p>
          <p className="mt-2 font-display text-3xl font-bold tabular-nums text-slate-900 dark:text-white">
            {queuedMessagesCount}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200/80 bg-white/88 backdrop-blur-md p-5 dark:border-blue-500/20 dark:bg-[#0A1633]/82">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {t('homeRelayQueue')}
          </p>
          <p className="mt-2 font-display text-3xl font-bold tabular-nums text-slate-900 dark:text-white">
            {relayPacketsCount}
          </p>
        </div>
      </section>

      {/* Quick Actions */}
      <section>
        <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
          {t('homeQuickActions')}
        </h3>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { tab: 'chats' as NavTab, title: t('navChats'), icon: <MessageSquare className="h-5 w-5 text-blue-600 dark:text-blue-400" /> },
            { tab: 'contacts' as NavTab, title: t('navContacts'), icon: <Users className="h-5 w-5 text-blue-600 dark:text-blue-400" /> },
            { tab: 'files' as NavTab, title: t('navFiles'), icon: <FolderOpen className="h-5 w-5 text-blue-600 dark:text-blue-400" /> },
            { tab: 'settings' as NavTab, title: t('sectionPrivacy'), icon: <Shield className="h-5 w-5 text-blue-600 dark:text-blue-400" /> },
          ].map((item) => (
            <button
              key={item.tab}
              type="button"
              onClick={() => onNavigate(item.tab)}
              className="flex min-h-[60px] items-center gap-3.5 rounded-2xl border border-slate-200/80 bg-white/88 backdrop-blur-md p-4 text-left transition-colors hover:bg-slate-50 dark:border-blue-500/20 dark:bg-[#0A1633]/82 dark:hover:bg-slate-800/80"
            >
              {item.icon}
              <span className="text-sm font-semibold text-slate-900 dark:text-white">
                {item.title}
              </span>
            </button>
          ))}
        </div>
      </section>

      {/* Offline Distinction & Transport Readiness */}
      <section className="rounded-2xl border border-slate-200/80 bg-white/88 backdrop-blur-md p-6 dark:border-blue-500/20 dark:bg-[#0A1633]/82">
        <div className="flex items-start gap-3.5">
          <Radio className="mt-0.5 h-5 w-5 shrink-0 text-blue-600 dark:text-blue-400" />
          <div className="space-y-2">
            <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
              {t('homeOfflineDistinctionTitle')}
            </h3>
            <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              {t('homeOfflineDistinctionBody')}
            </p>
            <div className="pt-2 flex flex-wrap gap-x-5 gap-y-2 text-xs text-slate-500 dark:text-slate-400">
              <span>
                Web Bluetooth: {cap.webBluetoothSupported ? 'Available' : 'Unsupported on this browser'}
              </span>
              <span>·</span>
              <span>WebRTC P2P: {cap.webRtcSupported ? 'Available' : 'Unavailable'}</span>
              <span>·</span>
              <span>Service Worker: {cap.serviceWorkerSupported ? 'Supported' : 'Unavailable'}</span>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
