import React, { useState } from 'react';
import {
  AlertTriangle,
  Bluetooth,
  FolderOpen,
  Home,
  Link2,
  Menu,
  MessageSquare,
  Settings,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { useOnlineStatus, useServiceWorkerStatus } from '../pwa/useOnlineStatus';
import { useI18n } from '../services/i18n';
import type { UserAccount } from '../types';
import { FuturisticBackdrop } from './FuturisticBackdrop';
import { FreeConnectLogo } from './Logo';
import { PWAInstallButton } from './PWAInstallButton';
import { ThemeToggle } from './ThemeToggle';

export type NavTab =
  | 'home'
  | 'pairchat'
  | 'nearby'
  | 'chats'
  | 'contacts'
  | 'emergency'
  | 'files'
  | 'settings'
  | 'admin';

interface AppShellProps {
  account: UserAccount;
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  activePeersCount: number;
  pendingRequestsCount: number;
  pairChatPendingCount?: number;
  onThemeChange?: (theme: 'light' | 'dark') => void;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  account,
  activeTab,
  onSelectTab,
  activePeersCount,
  pendingRequestsCount,
  pairChatPendingCount = 0,
  onThemeChange,
  children,
}) => {
  const { t } = useI18n();
  const isOnline = useOnlineStatus();
  const { needRefresh, applyUpdate } = useServiceWorkerStatus();
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);

  const navItems: Array<{ id: NavTab; label: string; icon: React.ReactNode; count?: number }> = [
    { id: 'home', label: t('navHome'), icon: <Home className="h-5 w-5" /> },
    {
      id: 'pairchat',
      label: t('navPairChat'),
      icon: <Link2 className="h-5 w-5" />,
      count: pairChatPendingCount > 0 ? pairChatPendingCount : undefined,
    },
    {
      id: 'nearby',
      label: t('navNearby'),
      icon: <Bluetooth className="h-5 w-5" />,
      count: pendingRequestsCount > 0 ? pendingRequestsCount : undefined,
    },
    { id: 'chats', label: t('navChats'), icon: <MessageSquare className="h-5 w-5" /> },
    { id: 'contacts', label: t('navContacts'), icon: <Users className="h-5 w-5" /> },
    { id: 'emergency', label: t('navEmergency'), icon: <AlertTriangle className="h-5 w-5" /> },
    { id: 'files', label: t('navFiles'), icon: <FolderOpen className="h-5 w-5" /> },
    { id: 'settings', label: t('navSettings'), icon: <Settings className="h-5 w-5" /> },
    { id: 'admin', label: t('navAdmin'), icon: <ShieldCheck className="h-5 w-5" /> },
  ];

  const activeItem = navItems.find((n) => n.id === activeTab) || navItems[0];

  const mobilePrimaryTabs: NavTab[] = ['home', 'nearby', 'chats', 'emergency'];

  return (
    <div className="relative min-h-screen text-slate-900 dark:text-slate-100 md:flex">
      <FuturisticBackdrop animated={false} />
      {/* Desktop Sidebar */}
      <aside className="relative z-20 hidden md:flex md:w-64 md:shrink-0 md:flex-col md:border-r md:border-slate-200/80 md:bg-white/85 md:backdrop-blur-xl dark:md:border-blue-500/20 dark:md:bg-[#08122B]/85">
        <div className="flex h-16 items-center border-b border-slate-200/80 px-5 dark:border-blue-500/20">
          <FreeConnectLogo variant="full" size="sm" />
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {navItems.map((item) => {
            const active = item.id === activeTab;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`flex min-h-[44px] w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
                }`}
              >
                <span className="flex items-center gap-3">
                  {item.icon}
                  <span>{item.label}</span>
                </span>
                {item.count !== undefined && (
                  <span className="font-mono text-xs tabular-nums font-semibold">
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 p-4 dark:border-slate-800">
          <div className="flex items-center gap-3">
            {account.avatarDataUrl ? (
              <img
                src={account.avatarDataUrl}
                alt={account.fullName}
                className="h-10 w-10 rounded-full object-cover"
                referrerPolicy="no-referrer"
              />
            ) : (
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-100 text-sm font-bold text-blue-700 dark:bg-blue-950 dark:text-blue-300">
                {account.fullName.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                {account.fullName}
              </p>
              <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                @{account.username}
              </p>
            </div>
            <ThemeToggle onThemeChange={onThemeChange} />
          </div>
        </div>
      </aside>

      {/* Main Column */}
      <div className="relative z-10 flex min-h-screen flex-1 flex-col">
        {/* Top Bar (3-zone contract) */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-slate-200/80 bg-white/85 px-4 backdrop-blur-xl dark:border-blue-500/20 dark:bg-[#08122B]/85 md:h-16 md:px-8">
          {/* Zone 1: View title */}
          <div className="flex items-center gap-3 min-w-0">
            <span className="md:hidden">
              <FreeConnectLogo variant="icon" size="sm" />
            </span>
            <h1 className="truncate font-display text-base font-bold text-slate-900 dark:text-white md:text-lg">
              {activeItem.label}
            </h1>
          </div>

          {/* Zone 2: Unboxed connectivity metadata */}
          <div className="hidden lg:flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
            <span>{isOnline ? t('onlineStatus') : t('offlineStatus')}</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">
              {activePeersCount} {t('homeActivePeers')}
            </span>
          </div>

          {/* Zone 3: Primary action */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="md:hidden">
              <ThemeToggle onThemeChange={onThemeChange} />
            </div>
            {needRefresh && (
              <button
                type="button"
                onClick={() => void applyUpdate()}
                className="min-h-[40px] rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 whitespace-nowrap"
              >
                Update PWA
              </button>
            )}
            <PWAInstallButton compact />
          </div>
        </header>

        {!isOnline && (
          <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs font-medium text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200 md:px-8">
            {t('offlineStatus')}
          </div>
        )}

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 pb-24 md:px-8 md:py-8 md:pb-10">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation (5 items <= 15% mobile height) */}
      <nav className="fixed bottom-0 left-0 right-0 z-40 grid h-16 grid-cols-5 items-center border-t border-slate-200/80 bg-white/90 pb-safe backdrop-blur-xl dark:border-blue-500/20 dark:bg-[#08122B]/90 md:hidden">
        {mobilePrimaryTabs.map((tabId) => {
          const item = navItems.find((n) => n.id === tabId)!;
          const active = activeTab === tabId;
          return (
            <button
              key={tabId}
              type="button"
              onClick={() => {
                onSelectTab(tabId);
                setMobileMoreOpen(false);
              }}
              className={`relative flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                active
                  ? 'text-blue-600 dark:text-blue-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {item.icon}
              <span className="max-w-full truncate px-1">{item.label}</span>
              {item.count !== undefined && (
                <span className="absolute right-3 top-1 font-mono text-[10px] font-bold text-blue-600 dark:text-blue-400">
                  {item.count}
                </span>
              )}
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => setMobileMoreOpen(true)}
          className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
            ['pairchat', 'contacts', 'files', 'settings', 'admin'].includes(activeTab)
              ? 'text-blue-600 dark:text-blue-400'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <Menu className="h-5 w-5" />
          <span>{t('navMore')}</span>
        </button>
      </nav>

      {/* Mobile More Bottom Sheet */}
      {mobileMoreOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end bg-slate-950/50 backdrop-blur-sm md:hidden"
          onClick={() => setMobileMoreOpen(false)}
        >
          <div
            className="w-full rounded-t-3xl border-t border-slate-200 bg-white p-5 pb-8 dark:border-slate-800 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-4 h-1.5 w-10 rounded-full bg-slate-300 dark:bg-slate-700" />
            <div className="mb-3 flex items-center justify-between">
              <span className="font-display text-base font-bold text-slate-900 dark:text-white">
                {t('navMore')}
              </span>
              <button
                type="button"
                onClick={() => setMobileMoreOpen(false)}
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-500"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-1">
              {(['pairchat', 'contacts', 'files', 'settings', 'admin'] as NavTab[]).map((tabId) => {
                const item = navItems.find((n) => n.id === tabId)!;
                const active = activeTab === tabId;
                return (
                  <button
                    key={tabId}
                    type="button"
                    onClick={() => {
                      onSelectTab(tabId);
                      setMobileMoreOpen(false);
                    }}
                    className={`flex min-h-[48px] w-full items-center gap-3 rounded-xl px-4 text-sm font-medium ${
                      active
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800'
                    }`}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
