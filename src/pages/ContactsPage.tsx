import React, { useState } from 'react';
import { MessageSquare, RefreshCw, Search, ShieldAlert, Trash2 } from 'lucide-react';
import { removeContact, toggleEmergencyContact } from '../contacts/contactStore';
import { peerTransport } from '../messaging/peerTransport';
import { useI18n } from '../services/i18n';
import type { ContactRecord } from '../types';

interface ContactsPageProps {
  ownerUserId: string;
  contacts: ContactRecord[];
  onRefresh: () => void;
  onOpenChat: (peerUserId: string) => void;
  onGoNearby: () => void;
}

export const ContactsPage: React.FC<ContactsPageProps> = ({
  ownerUserId,
  contacts,
  onRefresh,
  onOpenChat,
  onGoNearby,
}) => {
  const { t } = useI18n();
  const [query, setQuery] = useState('');

  const filtered = contacts.filter((c) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      c.fullName.toLowerCase().includes(q) ||
      c.username.toLowerCase().includes(q) ||
      (c.phoneNumber && c.phoneNumber.includes(q))
    );
  });

  const handleToggleEmergency = async (peerUserId: string) => {
    await toggleEmergencyContact(ownerUserId, peerUserId);
    onRefresh();
  };

  const handleRemove = async (peerUserId: string) => {
    await removeContact(ownerUserId, peerUserId);
    onRefresh();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
          {t('contactsTitle')}
        </h2>
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('searchContacts')}
            className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3.5 text-sm text-slate-900 outline-none focus:border-blue-500 dark:border-slate-800 dark:bg-slate-900 dark:text-white"
          />
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200/80 bg-white/88 backdrop-blur-md dark:border-blue-500/20 dark:bg-[#0A1633]/82">
        {filtered.length === 0 ? (
          <div className="p-8 text-center">
            <p className="text-sm text-slate-500 dark:text-slate-400">{t('noContacts')}</p>
            <button
              type="button"
              onClick={onGoNearby}
              className="mt-4 min-h-[44px] rounded-xl bg-blue-600 px-5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
            >
              {t('navNearby')}
            </button>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {filtered.map((c) => {
              const online = peerTransport.isPeerReachable(c.peerUserId);
              return (
                <div
                  key={c.id}
                  className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      {c.fullName}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      @{c.username} · {t('lastConnected')}:{' '}
                      <span className="tabular-nums">
                        {new Date(c.lastConnectedAt).toLocaleString()}
                      </span>{' '}
                      · {online ? t('connectedBadge') : c.preferredTransport}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenChat(c.peerUserId)}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                      <span>{t('openChat')}</span>
                    </button>

                    <button
                      type="button"
                      onClick={onGoNearby}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>{t('reconnect')}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleToggleEmergency(c.peerUserId)}
                      className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium ${
                        c.isEmergencyContact
                          ? 'border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/40 dark:text-red-300'
                          : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <ShieldAlert className="h-3.5 w-3.5" />
                      <span>{t('emergencyContactToggle')}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleRemove(c.peerUserId)}
                      aria-label={t('removeContact')}
                      className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-slate-200 text-red-600 hover:bg-red-50 dark:border-slate-700 dark:hover:bg-red-950/30"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
