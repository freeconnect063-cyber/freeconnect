import React, { useState } from 'react';
import { AlertTriangle, MapPin, Radio, Send } from 'lucide-react';
import {
  createEmergencyBroadcastRecord,
  getCurrentGeolocation,
} from '../emergency/emergencyStore';
import { peerTransport } from '../messaging/peerTransport';
import { useI18n } from '../services/i18n';
import type {
  ContactRecord,
  EmergencyAlert,
  EmergencyCategory,
  EmergencySeverity,
  RelayPacket,
  UserAccount,
  UserSettings,
} from '../types';

interface EmergencyPageProps {
  account: UserAccount;
  settings: UserSettings;
  contacts: ContactRecord[];
  alerts: EmergencyAlert[];
  relayPackets: RelayPacket[];
  onRefresh: () => void;
}

export const EmergencyPage: React.FC<EmergencyPageProps> = ({
  account,
  settings,
  contacts,
  alerts,
  relayPackets,
  onRefresh,
}) => {
  const { t } = useI18n();
  const [category, setCategory] = useState<EmergencyCategory>('sos');
  const [severity, setSeverity] = useState<EmergencySeverity>('critical');
  const [message, setMessage] = useState('');
  const [coords, setCoords] = useState<
    { latitude: number; longitude: number; accuracy?: number } | undefined
  >();
  const [statusNote, setStatusNote] = useState('');
  const [errorNote, setErrorNote] = useState('');
  const [busy, setBusy] = useState(false);

  const emergencyContacts = contacts.filter((c) => c.isEmergencyContact);

  const handleAttachLocation = async () => {
    setErrorNote('');
    try {
      const c = await getCurrentGeolocation();
      setCoords(c);
    } catch (err) {
      setErrorNote(err instanceof Error ? err.message : 'Unable to get location.');
    }
  };

  const handleSendEmergency = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!message.trim()) return;
    setErrorNote('');
    setStatusNote('');
    setBusy(true);
    try {
      const draftAlert = await createEmergencyBroadcastRecord({
        ownerUserId: account.id,
        originUserId: account.id,
        originName: account.fullName,
        originUsername: account.username,
        category,
        severity,
        message,
        coordinates: coords,
        forwardedToPeers: 0,
      });

      const peerCount = await peerTransport.broadcastEmergencyPacket(draftAlert);
      // Persist updated peer count if peers were reached
      if (peerCount > 0) {
        await createEmergencyBroadcastRecord({
          ownerUserId: account.id,
          originUserId: account.id,
          originName: account.fullName,
          originUsername: account.username,
          category,
          severity,
          message,
          coordinates: coords,
          forwardedToPeers: peerCount,
        });
      }

      setMessage('');
      setCoords(undefined);
      setStatusNote(
        peerCount > 0
          ? `Emergency packet broadcast to ${peerCount} connected peer(s) and queued for relay.`
          : 'No peers currently connected. Emergency packet stored locally in relay queue for store-and-forward.'
      );
      onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleForwardRelayNow = async () => {
    setStatusNote('');
    const count = await peerTransport.flushRelayPacketsToPeers();
    setStatusNote(
      count > 0
        ? `Forwarded ${count} relay packet(s) to connected peers.`
        : 'No connected peers available or no active packets to forward.'
    );
    onRefresh();
  };

  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Emergency Broadcast Form */}
        <section className="rounded-2xl border border-slate-200/80 bg-white/88 p-6 backdrop-blur-md dark:border-blue-500/20 dark:bg-[#0A1633]/82 lg:col-span-7">
          <div className="flex items-center gap-2.5 text-red-600 dark:text-red-400">
            <AlertTriangle className="h-5 w-5" />
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              {t('emergencyBroadcastTitle')}
            </h2>
          </div>

          {statusNote && (
            <div className="mt-4 rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-xs font-medium text-blue-800 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-200">
              {statusNote}
            </div>
          )}
          {errorNote && (
            <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              {errorNote}
            </div>
          )}

          <form onSubmit={(e) => void handleSendEmergency(e)} className="mt-5 space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t('emergencyCategory')}
                </label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as EmergencyCategory)}
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <option value="sos">SOS</option>
                  <option value="medical">Medical</option>
                  <option value="hazard">Hazard</option>
                  <option value="shelter">Shelter</option>
                  <option value="supplies">Supplies</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t('emergencySeverity')}
                </label>
                <select
                  value={severity}
                  onChange={(e) => setSeverity(e.target.value as EmergencySeverity)}
                  className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <option value="critical">Critical</option>
                  <option value="urgent">Urgent</option>
                  <option value="advisory">Advisory</option>
                </select>
              </div>
            </div>

            <div>
              <textarea
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                rows={4}
                required
                placeholder={t('emergencyMessagePlaceholder')}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-sm text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => void handleAttachLocation()}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
              >
                <MapPin className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                <span>
                  {coords
                    ? `${t('locationAttached')}: ${coords.latitude}, ${coords.longitude}`
                    : t('attachLocation')}
                </span>
              </button>

              <button
                type="submit"
                disabled={busy}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-red-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                <Send className="h-4 w-4" />
                <span>{t('sendEmergency')}</span>
              </button>
            </div>
          </form>
        </section>

        {/* Mesh Relay Status & Emergency Contacts */}
        <section className="space-y-6 lg:col-span-5">
          <div className="rounded-2xl border border-slate-200/80 bg-white/88 p-6 backdrop-blur-md dark:border-blue-500/20 dark:bg-[#0A1633]/82">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 font-display text-base font-bold text-slate-900 dark:text-white">
                <Radio className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                <span>{t('relayNodeTitle')}</span>
              </h3>
              <span className="font-mono text-xs font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
                {settings.relayEnabled ? 'Active' : 'Paused'} · {relayPackets.length}
              </span>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              {t('relayNodeDesc')}
            </p>
            <button
              type="button"
              onClick={() => void handleForwardRelayNow()}
              className="mt-4 min-h-[44px] w-full rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
            >
              {t('relayForwardNow')}
            </button>
            <p className="mt-3 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              {t('relayLimitations')}
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200/80 bg-white/88 p-6 backdrop-blur-md dark:border-blue-500/20 dark:bg-[#0A1633]/82">
            <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
              {t('emergencyContactsList')} ({emergencyContacts.length})
            </h3>
            {emergencyContacts.length === 0 ? (
              <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                {t('noContacts')}
              </p>
            ) : (
              <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
                {emergencyContacts.map((c) => (
                  <div key={c.id} className="py-2.5 text-sm">
                    <p className="font-semibold">{c.fullName}</p>
                    <p className="text-xs text-slate-500">@{c.username}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Emergency Feed & Relay Packet Table */}
      <section className="rounded-2xl border border-slate-200/80 bg-white/88 p-6 backdrop-blur-md dark:border-blue-500/20 dark:bg-[#0A1633]/82">
        <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
          {t('emergencyFeed')}
        </h3>
        {alerts.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">{t('noEmergencies')}</p>
        ) : (
          <div className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
            {alerts.map((a) => (
              <div key={a.id} className="py-4 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-semibold uppercase text-red-600 dark:text-red-400">
                    {a.category} · {a.severity}
                  </span>
                  <span className="tabular-nums">
                    {new Date(a.createdAt).toLocaleString()} · Hops: {a.hopCount}/{a.maxHops} ·{' '}
                    {a.status}
                  </span>
                </div>
                <p className="mt-1.5 text-sm font-medium text-slate-900 dark:text-white">
                  {a.message}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  From: {a.originName} (@{a.originUsername}) · Relay path: {a.relayedBy.join(' → ')}
                  {a.coordinates &&
                    ` · GPS: ${a.coordinates.latitude}, ${a.coordinates.longitude}`}
                </p>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
