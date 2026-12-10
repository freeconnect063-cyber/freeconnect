import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Cloud,
  CloudDownload,
  CloudUpload,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Laptop,
  Lock,
  Radio,
  RefreshCw,
  ShieldCheck,
  Unlink,
  WifiOff,
} from 'lucide-react';
import { useOnlineStatus } from '../pwa/useOnlineStatus';
import { useI18n } from '../services/i18n';
import {
  cloudSyncManager,
  generateStrongSyncPassphrase,
  type InspectedCloudSnapshot,
  type LastSyncRecord,
  type SyncProgressState,
} from '../sync/cloudSnapshotSync';
import type { UserAccount } from '../types';

interface CloudSnapshotSyncPanelProps {
  account: UserAccount;
  onDataSynced: () => void;
}

export const CloudSnapshotSyncPanel: React.FC<CloudSnapshotSyncPanelProps> = ({
  account,
  onDataSynced,
}) => {
  const { t } = useI18n();
  const isOnline = useOnlineStatus();

  const [status, setStatus] = useState(() => cloudSyncManager.getStatus());
  const [passphrase, setPassphrase] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [copiedPass, setCopiedPass] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [progress, setProgress] = useState<SyncProgressState | null>(null);
  const [lastCompleted, setLastCompleted] = useState<LastSyncRecord | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  // Pending cloud snapshot inspection preview (requires confirmation before overwrite)
  const [pendingCloudRestore, setPendingCloudRestore] =
    useState<InspectedCloudSnapshot | null>(null);
  const [restoreMode, setRestoreMode] = useState<'merge' | 'overwrite'>('merge');

  useEffect(() => {
    const unsub = cloudSyncManager.subscribe({
      onStateChanged: () => {
        setStatus(cloudSyncManager.getStatus());
      },
      onProgress: (prog) => {
        setProgress(prog.active ? prog : null);
      },
      onSyncCompleted: (rec) => {
        setLastCompleted(rec);
        setStatus(cloudSyncManager.getStatus());
        onDataSynced();
      },
      onError: (msg) => {
        setErrorMsg(msg);
        setProgress(null);
      },
    });
    return unsub;
  }, [onDataSynced]);

  const handleConnectVault = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setConnecting(true);
    try {
      await cloudSyncManager.connectVault(account, passphrase, {
        autoSyncWhenBothOnline: status.autoSyncWhenBothOnline,
        saveCloudCheckpoint: status.saveCloudCheckpoint,
      });
      setStatus(cloudSyncManager.getStatus());
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to connect online sync vault.');
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = () => {
    cloudSyncManager.disconnectVault();
    setPendingCloudRestore(null);
    setProgress(null);
    setErrorMsg('');
    setStatus(cloudSyncManager.getStatus());
  };

  const handleGeneratePassphrase = () => {
    const next = generateStrongSyncPassphrase();
    setPassphrase(next);
    setShowPass(true);
  };

  const handleCopyPassphrase = async () => {
    if (!passphrase) return;
    try {
      await navigator.clipboard.writeText(passphrase);
      setCopiedPass(true);
      setTimeout(() => setCopiedPass(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleSyncPeerWebRtc = async (deviceId: string) => {
    setErrorMsg('');
    setBusyAction(true);
    try {
      await cloudSyncManager.syncWithOnlinePeerViaWebRTC(deviceId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'WebRTC peer sync failed.');
      setProgress(null);
    } finally {
      setBusyAction(false);
    }
  };

  const handlePushCloud = async () => {
    setErrorMsg('');
    setBusyAction(true);
    try {
      await cloudSyncManager.pushEncryptedCloudSnapshot();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to push encrypted cloud snapshot.');
      setProgress(null);
    } finally {
      setBusyAction(false);
    }
  };

  const handleCheckCloud = async () => {
    setErrorMsg('');
    setBusyAction(true);
    setPendingCloudRestore(null);
    try {
      const inspected = await cloudSyncManager.fetchAndInspectCloudSnapshot();
      if (!inspected) {
        setErrorMsg('No encrypted cloud snapshot has been saved in this vault yet.');
        return;
      }
      setRestoreMode('merge');
      setPendingCloudRestore(inspected);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not decrypt cloud snapshot.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!pendingCloudRestore) return;
    setErrorMsg('');
    setBusyAction(true);
    try {
      await cloudSyncManager.applyInspectedCloudSnapshot(pendingCloudRestore, restoreMode);
      setPendingCloudRestore(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to apply cloud snapshot.');
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <section className="rounded-2xl border border-slate-200/80 bg-white/88 p-6 backdrop-blur-md dark:border-blue-500/20 dark:bg-[#0A1633]/82 space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h3 className="flex items-center gap-2 font-display text-base font-bold text-slate-900 dark:text-white">
            <Cloud className="h-5 w-5 text-blue-600 dark:text-cyan-400" />
            <span>{t('cloudSyncTitle')}</span>
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            {t('cloudSyncDesc')}
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap shrink-0">
          {isOnline ? (
            status.wsConnected ? (
              <span className="flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300">
                <Radio className="h-3.5 w-3.5" />
                <span>Signaling Online</span>
              </span>
            ) : (
              <span className="flex items-center gap-1.5 text-blue-600 dark:text-cyan-300">
                <Cloud className="h-3.5 w-3.5" />
                <span>Internet Ready</span>
              </span>
            )
          ) : (
            <span className="flex items-center gap-1.5 text-amber-700 dark:text-amber-300">
              <WifiOff className="h-3.5 w-3.5" />
              <span>Offline</span>
            </span>
          )}
        </div>
      </div>

      {/* Zero-Knowledge Guarantee Notice */}
      <div className="flex items-start gap-2.5 rounded-xl border border-blue-200/80 bg-blue-50/75 p-3.5 text-xs text-slate-700 dark:border-cyan-500/25 dark:bg-[#0D1E45]/75 dark:text-slate-200">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-blue-600 dark:text-cyan-400" />
        <p className="leading-relaxed">
          End-to-end encrypted locally with AES-256-GCM (PBKDF2-SHA256) before any WebRTC stream
          or cloud upload. Your passphrase, contacts, messages, and encryption keys are never
          readable by the server.
        </p>
      </div>

      {/* Vault Connection Form OR Connected Controls */}
      {!status.vaultActive ? (
        <form onSubmit={(e) => void handleConnectVault(e)} className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              {t('cloudSyncPassphraseLabel')}
            </label>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleGeneratePassphrase}
                className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:underline dark:text-cyan-400"
              >
                <KeyRound className="h-3.5 w-3.5" />
                <span>{t('generateSyncKey')}</span>
              </button>
              {passphrase && (
                <button
                  type="button"
                  onClick={() => void handleCopyPassphrase()}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:underline dark:text-slate-300"
                >
                  {copiedPass ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>{copiedPass ? t('keyCopied') : t('copyKey')}</span>
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="flex flex-1 items-center gap-2">
              <input
                type={showPass ? 'text' : 'password'}
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder={t('cloudSyncPassphrasePlaceholder')}
                minLength={8}
                required
                className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 font-mono text-sm text-slate-900 dark:border-blue-500/25 dark:bg-[#0D1E45] dark:text-white"
              />
              <button
                type="button"
                onClick={() => setShowPass((v) => !v)}
                aria-label="Toggle E2E passphrase visibility"
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-600 dark:border-blue-500/25 dark:bg-[#0D1E45] dark:text-slate-300"
              >
                {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>

            <button
              type="submit"
              disabled={connecting || !isOnline}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-cyan-500 px-5 py-2 text-xs font-bold text-white shadow-md shadow-blue-600/25 hover:from-blue-700 hover:to-cyan-600 disabled:opacity-50 whitespace-nowrap"
            >
              <Lock className="h-4 w-4" />
              <span>{t('connectSyncVault')}</span>
            </button>
          </div>
        </form>
      ) : (
        <div className="space-y-5">
          {/* Active Vault Header */}
          <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50/80 p-4 dark:border-blue-500/25 dark:bg-[#0D1E45]/80 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-0.5 text-xs">
              <p className="font-bold text-slate-900 dark:text-white">
                {status.deviceName} (This Device)
              </p>
              <p className="font-mono text-slate-500 dark:text-slate-400">
                Vault {status.vaultIdShort} · Device {status.deviceId.slice(0, 12)}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {!status.wsConnected && isOnline && (
                <button
                  type="button"
                  onClick={() =>
                    void cloudSyncManager.connectVault(account, passphrase, {
                      autoSyncWhenBothOnline: status.autoSyncWhenBothOnline,
                      saveCloudCheckpoint: status.saveCloudCheckpoint,
                    })
                  }
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Reconnect Signaling</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleDisconnect}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
              >
                <Unlink className="h-3.5 w-3.5" />
                <span>{t('disconnectSyncVault')}</span>
              </button>
            </div>
          </div>

          {/* Sync Preferences */}
          <div className="space-y-2.5">
            <label className="flex cursor-pointer items-center justify-between gap-4 py-1 text-xs font-medium text-slate-800 dark:text-slate-200">
              <span>{t('autoSyncWebRtcToggle')}</span>
              <input
                type="checkbox"
                checked={status.autoSyncWhenBothOnline}
                onChange={(e) =>
                  cloudSyncManager.setPreferences({ autoSyncWhenBothOnline: e.target.checked })
                }
                className="h-5 w-5 accent-blue-600"
              />
            </label>
            <label className="flex cursor-pointer items-center justify-between gap-4 py-1 text-xs font-medium text-slate-800 dark:text-slate-200">
              <span>{t('saveCloudCheckpointToggle')}</span>
              <input
                type="checkbox"
                checked={status.saveCloudCheckpoint}
                onChange={(e) =>
                  cloudSyncManager.setPreferences({ saveCloudCheckpoint: e.target.checked })
                }
                className="h-5 w-5 accent-blue-600"
              />
            </label>
          </div>

          {/* Online Devices for Direct WebRTC Peer Channel Sync */}
          <div className="space-y-2.5 border-t border-slate-100 pt-4 dark:border-blue-500/20">
            <p className="text-xs font-bold text-slate-800 dark:text-white">
              {t('onlineDevicesTitle')} ({status.onlineDevices.length})
            </p>

            {status.onlineDevices.length === 0 ? (
              <p className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 text-xs leading-relaxed text-slate-600 dark:border-blue-500/20 dark:bg-[#0D1E45]/50 dark:text-slate-300">
                {t('noOtherOnlineDevices')}
              </p>
            ) : (
              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-slate-50/60 dark:divide-blue-500/15 dark:border-blue-500/25 dark:bg-[#0D1E45]/60">
                {status.onlineDevices.map((dev) => (
                  <div
                    key={dev.deviceId}
                    className="flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex items-start gap-2.5">
                      <Laptop className="mt-0.5 h-4 w-4 shrink-0 text-blue-600 dark:text-cyan-400" />
                      <div className="text-xs">
                        <p className="font-bold text-slate-900 dark:text-white">{dev.deviceName}</p>
                        <p className="text-slate-500 dark:text-slate-400">
                          {dev.rtcState === 'open'
                            ? 'WebRTC Peer Channel Open'
                            : dev.rtcState === 'connecting'
                              ? 'Connecting WebRTC Peer Channel...'
                              : 'Online · Ready for WebRTC Sync'}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busyAction || !isOnline}
                      onClick={() => void handleSyncPeerWebRtc(dev.deviceId)}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
                    >
                      <Radio className="h-3.5 w-3.5" />
                      <span>{t('syncViaWebRtcBtn')}</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Cloud Encrypted Checkpoint Actions */}
          <div className="space-y-3 border-t border-slate-100 pt-4 dark:border-blue-500/20">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
              <span className="font-semibold">Encrypted Cloud Checkpoint</span>
              <span className="font-mono tabular-nums">
                {status.cloudMeta
                  ? `v${status.cloudMeta.version} · ${status.cloudMeta.messageCount} msgs · ${new Date(status.cloudMeta.updatedAt).toLocaleString()}`
                  : 'No cloud checkpoint stored'}
              </span>
            </div>

            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                disabled={busyAction || !isOnline}
                onClick={() => void handlePushCloud()}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-blue-300 bg-blue-50 px-4 py-2 text-xs font-bold text-blue-800 hover:bg-blue-100 disabled:opacity-50 dark:border-blue-500/35 dark:bg-[#0D1E45] dark:text-cyan-300 dark:hover:bg-[#13295B] whitespace-nowrap"
              >
                <CloudUpload className="h-4 w-4" />
                <span>{t('pushCloudSnapshotBtn')}</span>
              </button>

              <button
                type="button"
                disabled={busyAction || !isOnline}
                onClick={() => void handleCheckCloud()}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50 disabled:opacity-50 dark:border-blue-500/25 dark:bg-[#071128] dark:text-slate-100 dark:hover:bg-[#0D1E45] whitespace-nowrap"
              >
                <CloudDownload className="h-4 w-4" />
                <span>{t('pullCloudSnapshotBtn')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Pending Cloud Snapshot Restore Confirmation */}
      {pendingCloudRestore && (
        <div className="rounded-2xl border border-blue-300 bg-blue-50/90 p-4 dark:border-cyan-500/40 dark:bg-[#0D1E45]/95 space-y-3">
          <div>
            <p className="text-sm font-bold text-slate-900 dark:text-white">
              Decrypted Cloud Snapshot Verified
            </p>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
              From {pendingCloudRestore.payload.sourceDeviceName} ·{' '}
              {new Date(pendingCloudRestore.payload.createdAt).toLocaleString()}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2 rounded-xl border border-blue-200 bg-white/80 p-3 text-xs dark:border-blue-500/20 dark:bg-[#071128]/80 sm:grid-cols-4">
            <div>
              <p className="text-slate-500 dark:text-slate-400">New Messages</p>
              <p className="font-bold tabular-nums text-slate-900 dark:text-white">
                {pendingCloudRestore.newMessageCount}
              </p>
            </div>
            <div>
              <p className="text-slate-500 dark:text-slate-400">Overlap</p>
              <p className="font-bold tabular-nums text-slate-900 dark:text-white">
                {pendingCloudRestore.existingOverlapCount}
              </p>
            </div>
            <div>
              <p className="text-slate-500 dark:text-slate-400">New Contacts</p>
              <p className="font-bold tabular-nums text-slate-900 dark:text-white">
                {pendingCloudRestore.newContactCount}
              </p>
            </div>
            <div>
              <p className="text-slate-500 dark:text-slate-400">Attachments</p>
              <p className="font-bold tabular-nums text-slate-900 dark:text-white">
                {pendingCloudRestore.safeAttachments.length}
              </p>
            </div>
          </div>

          {pendingCloudRestore.rejectedUnsafeFiles.length > 0 && (
            <div className="flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900 dark:border-amber-600/50 dark:bg-amber-950/40 dark:text-amber-200">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                Blocked {pendingCloudRestore.rejectedUnsafeFiles.length} unsafe file(s).
              </span>
            </div>
          )}

          <div className="space-y-2">
            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-800 dark:text-slate-100">
              <input
                type="radio"
                name="fcCloudRestoreMode"
                checked={restoreMode === 'merge'}
                onChange={() => setRestoreMode('merge')}
                className="h-4 w-4 accent-blue-600"
              />
              <span>{t('importModeMerge')}</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-800 dark:text-slate-100">
              <input
                type="radio"
                name="fcCloudRestoreMode"
                checked={restoreMode === 'overwrite'}
                onChange={() => setRestoreMode('overwrite')}
                className="h-4 w-4 accent-red-600"
              />
              <span>{t('importModeOverwrite')}</span>
            </label>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busyAction}
              onClick={() => void handleConfirmRestore()}
              className={`min-h-[44px] rounded-xl px-4 py-2 text-xs font-bold text-white whitespace-nowrap ${
                restoreMode === 'overwrite'
                  ? 'bg-red-600 hover:bg-red-700'
                  : 'bg-blue-600 hover:bg-blue-700'
              }`}
            >
              Apply Snapshot
            </button>
            <button
              type="button"
              onClick={() => setPendingCloudRestore(null)}
              className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
            >
              {t('cancel')}
            </button>
          </div>
        </div>
      )}

      {/* Progress Bar */}
      {progress && (
        <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-4 dark:border-blue-500/30 dark:bg-[#0D1E45]/80 space-y-2">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-800 dark:text-slate-100">
            <span>{progress.phase}</span>
            <span className="font-mono tabular-nums">{progress.percent}%</span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
            <div
              className="h-full rounded-full bg-gradient-to-r from-blue-600 to-cyan-400 transition-all duration-200"
              style={{ width: `${progress.percent}%` }}
            />
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          {errorMsg}
        </div>
      )}

      {lastCompleted && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/90 p-4 dark:border-emerald-500/35 dark:bg-emerald-950/40 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <p className="flex items-center gap-2 text-sm font-bold text-emerald-800 dark:text-emerald-200">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{t('cloudSyncSuccessNotice')}</span>
            </p>
            <button
              type="button"
              onClick={() => setLastCompleted(null)}
              className="text-xs font-semibold text-emerald-700 hover:underline dark:text-emerald-300"
            >
              {t('close')}
            </button>
          </div>
          <p className="text-xs tabular-nums text-emerald-900 dark:text-emerald-100">
            {lastCompleted.transport === 'webrtc-p2p'
              ? 'WebRTC Peer Channel'
              : 'Cloud Encrypted Checkpoint'}{' '}
            ({lastCompleted.direction}) · {lastCompleted.messageCount} msgs ·{' '}
            {lastCompleted.contactCount} contacts · {lastCompleted.attachmentCount} attachments ·
            SHA {lastCompleted.snapshotSha256.slice(0, 10)}
          </p>
        </div>
      )}
    </section>
  );
};
