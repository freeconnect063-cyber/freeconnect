import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Lock,
  LogOut,
  RefreshCw,
  Shield,
  Unlock,
} from 'lucide-react';
import { useI18n } from '../services/i18n';
import type { AdminOverviewData } from '../types';

export const AdminPage: React.FC = () => {
  const { t } = useI18n();
  // Kept strictly in React memory — never saved in localStorage/sessionStorage
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<{
    envConfigured: boolean;
    claimed: boolean;
  } | null>(null);

  const [passcode, setPasscode] = useState('');
  const [overview, setOverview] = useState<AdminOverviewData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchAuthStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/auth-status');
      if (res.ok) {
        setAuthStatus((await res.json()) as { envConfigured: boolean; claimed: boolean });
      }
    } catch {
      setError('Server is unreachable. Admin Control Center requires connection to the host.');
    }
  }, []);

  const fetchOverview = useCallback(async (token: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/overview', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        setAdminToken(null);
        setOverview(null);
        setError('Admin session expired. Please authenticate again.');
        return;
      }
      if (!res.ok) {
        throw new Error('Could not load Admin overview.');
      }
      setOverview((await res.json()) as AdminOverviewData);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load Admin Control Center.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchAuthStatus();
  }, [fetchAuthStatus]);

  useEffect(() => {
    if (adminToken) {
      void fetchOverview(adminToken);
    }
  }, [adminToken, fetchOverview]);

  const handleClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/admin/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode }),
      });
      const data = (await res.json()) as { adminToken?: string; error?: string };
      if (!res.ok || !data.adminToken) {
        throw new Error(data.error || 'Could not claim Admin access.');
      }
      setPasscode('');
      setAuthStatus({ envConfigured: false, claimed: true });
      setAdminToken(data.adminToken);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to claim Admin access.');
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode }),
      });
      const data = (await res.json()) as { adminToken?: string; error?: string };
      if (!res.ok || !data.adminToken) {
        throw new Error(data.error || 'Incorrect administrator passcode.');
      }
      setPasscode('');
      setAdminToken(data.adminToken);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = async () => {
    if (adminToken) {
      await fetch('/api/admin/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      }).catch(() => {});
    }
    setAdminToken(null);
    setOverview(null);
  };

  const needsFirstClaim = authStatus && !authStatus.envConfigured && !authStatus.claimed;

  return (
    <div className="space-y-6">
      {/* Privacy Boundary Banner */}
      <section className="rounded-2xl border border-blue-200/80 bg-blue-50/90 p-5 dark:border-blue-500/30 dark:bg-[#0B1D42]/85">
        <div className="flex items-start gap-3">
          <Shield className="mt-0.5 h-5 w-5 shrink-0 text-blue-600 dark:text-cyan-400" />
          <div>
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              {t('adminTitle')}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
              {t('adminPrivacyBanner')}
            </p>
          </div>
        </div>
      </section>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
          {error}
        </div>
      )}

      {!adminToken ? (
        <section className="mx-auto max-w-md rounded-2xl border border-slate-200/80 bg-white/88 p-6 backdrop-blur-md dark:border-blue-500/20 dark:bg-[#0A1633]/82">
          <div className="flex items-center gap-2.5">
            <Lock className="h-5 w-5 text-blue-600 dark:text-cyan-400" />
            <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              {needsFirstClaim ? t('adminSetupTitle') : t('adminLoginTitle')}
            </h3>
          </div>
          {needsFirstClaim && (
            <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">
              {t('adminSetupDesc')}
            </p>
          )}
          <form
            onSubmit={(e) => void (needsFirstClaim ? handleClaim(e) : handleLogin(e))}
            className="mt-4 space-y-3"
          >
            <input
              type="password"
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              minLength={needsFirstClaim ? 8 : 1}
              required
              placeholder={t('adminPasscodePlaceholder')}
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
            <button
              type="submit"
              disabled={loading}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
            >
              <Unlock className="h-4 w-4" />
              <span>{needsFirstClaim ? t('adminClaimBtn') : t('adminLoginBtn')}</span>
            </button>
          </form>
        </section>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              disabled={loading}
              onClick={() => void fetchOverview(adminToken)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-blue-500/20 dark:bg-[#0A1633] dark:text-slate-200 whitespace-nowrap"
            >
              <RefreshCw className="h-4 w-4" />
              <span>{t('adminRefreshBtn')}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 whitespace-nowrap"
            >
              <LogOut className="h-4 w-4" />
              <span>{t('adminLogoutBtn')}</span>
            </button>
          </div>

          {overview && (
            <>
              {/* KPI Grid */}
              <section className="grid grid-cols-2 gap-4 lg:grid-cols-3">
                {[
                  { label: t('adminTotalAccounts'), value: overview.totalRegisteredAccounts },
                  { label: t('adminSuccessfulPairings'), value: overview.totalSuccessfulPairings },
                  { label: t('adminActiveConnections'), value: overview.currentlyActiveConnections },
                  { label: t('adminCodesIssued'), value: overview.totalPairingCodesIssued },
                  { label: t('adminRejectedCodes'), value: overview.rejectedCodeAttempts },
                  {
                    label: t('adminAvgDuration'),
                    value: `${overview.usageStats.averageDurationSec}s`,
                  },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="rounded-2xl border border-slate-200/80 bg-white/88 p-5 backdrop-blur-md dark:border-blue-500/20 dark:bg-[#0A1633]/82"
                  >
                    <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      {stat.label}
                    </p>
                    <p className="mt-2 font-display text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
                      {stat.value}
                    </p>
                  </div>
                ))}
              </section>

              {/* Usage Breakdown */}
              <section className="rounded-2xl border border-slate-200/80 bg-white/88 p-5 backdrop-blur-md dark:border-blue-500/20 dark:bg-[#0A1633]/82">
                <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                    <Activity className="h-4 w-4 text-blue-600 dark:text-cyan-400" />
                    Total Pair Sessions: {overview.usageStats.totalPairSessions}
                  </span>
                  <span>·</span>
                  <span>WebRTC P2P: {overview.usageStats.webrtcSessions}</span>
                  <span>·</span>
                  <span>Bluetooth GATT: {overview.usageStats.bluetoothSessions}</span>
                </div>
              </section>

              {/* Connection Metadata Table */}
              <section className="rounded-2xl border border-slate-200/80 bg-white/88 p-6 backdrop-blur-md dark:border-blue-500/20 dark:bg-[#0A1633]/82">
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  {t('adminConnectionsTable')}
                </h3>
                {overview.connections.length === 0 ? (
                  <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                    No connection sessions recorded yet.
                  </p>
                ) : (
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                          <th className="py-2 pr-3">{t('adminColSession')}</th>
                          <th className="py-2 pr-3">{t('adminColUsers')}</th>
                          <th className="py-2 pr-3">{t('adminColTransport')}</th>
                          <th className="py-2 pr-3">{t('adminColStatus')}</th>
                          <th className="py-2 pr-3">{t('adminColStarted')}</th>
                          <th className="py-2">{t('adminColEnded')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {overview.connections.map((c) => (
                          <tr key={c.sessionId} className="text-slate-700 dark:text-slate-200">
                            <td className="py-2.5 pr-3 font-mono text-[11px] tabular-nums">
                              {c.sessionId.slice(0, 12)}
                            </td>
                            <td className="py-2.5 pr-3 font-medium">
                              @{c.peerAUsername} ↔ @{c.peerBUsername}
                            </td>
                            <td className="py-2.5 pr-3 uppercase">{c.transportMode}</td>
                            <td className="py-2.5 pr-3">
                              {c.pairingStatus} ({c.technicalStatus})
                            </td>
                            <td className="py-2.5 pr-3 tabular-nums">
                              {c.startedAt ? new Date(c.startedAt).toLocaleString() : '—'}
                            </td>
                            <td className="py-2.5 tabular-nums">
                              {c.endedAt ? new Date(c.endedAt).toLocaleString() : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {/* Privacy-Preserving Reports */}
              <section className="rounded-2xl border border-slate-200/80 bg-white/88 p-6 backdrop-blur-md dark:border-blue-500/20 dark:bg-[#0A1633]/82">
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  {t('adminReportsTitle')}
                </h3>
                {overview.reports.length === 0 ? (
                  <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                    {t('adminNoReports')}
                  </p>
                ) : (
                  <div className="mt-3 space-y-2">
                    {overview.reports.map((rep) => (
                      <div
                        key={rep.reportId}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-900"
                      >
                        <div>
                          <span className="font-bold text-slate-900 dark:text-white">
                            @{rep.reportedUsername}
                          </span>
                          <span className="mx-2 text-slate-400">·</span>
                          <span className="text-slate-700 dark:text-slate-300">{rep.reason}</span>
                        </div>
                        <span className="text-[11px] text-slate-400 tabular-nums">
                          {new Date(rep.createdAt).toLocaleString()}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </>
      )}
    </div>
  );
};
