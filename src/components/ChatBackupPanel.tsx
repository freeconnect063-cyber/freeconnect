import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  FileArchive,
  FileJson,
  FileText,
  Lock,
  MessageSquare,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import {
  applyChatBackupImport,
  buildExportSummary,
  executeChatExport,
  inspectBackupFile,
  type ExportFormat,
  type ExportOptions,
  type ExportResult,
  type ExportScope,
  type ExportSummary,
  type InspectedImportBackup,
} from '../messaging/chatBackup';
import { useI18n } from '../services/i18n';
import { formatBytes } from '../storage/fileManager';
import type { ContactRecord, UserAccount } from '../types';

interface ChatBackupPanelProps {
  account: UserAccount;
  contacts: ContactRecord[];
  onDataImported: () => void;
}

export const ChatBackupPanel: React.FC<ChatBackupPanelProps> = ({
  account,
  contacts,
  onDataImported,
}) => {
  const { t } = useI18n();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Export options state
  const [scope, setScope] = useState<ExportScope>('all');
  const [singlePeerId, setSinglePeerId] = useState<string>(contacts[0]?.peerUserId || '');
  const [selectedPeerIds, setSelectedPeerIds] = useState<string[]>([]);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [format, setFormat] = useState<ExportFormat>('txt');
  const [encryptBackup, setEncryptBackup] = useState(false);
  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [showExportPass, setShowExportPass] = useState(false);

  // Export lifecycle state
  const [pendingConfirm, setPendingConfirm] = useState<{
    options: ExportOptions;
    summary: ExportSummary;
  } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<{ percent: number; phase: string } | null>(
    null
  );
  const [exportResult, setExportResult] = useState<ExportResult | null>(null);
  const [exportError, setExportError] = useState('');

  // Import lifecycle state
  const [importFile, setImportFile] = useState<File | null>(null);
  const [inspectedBackup, setInspectedBackup] = useState<InspectedImportBackup | null>(null);
  const [importPassphrase, setImportPassphrase] = useState('');
  const [showImportPass, setShowImportPass] = useState(false);
  const [importMode, setImportMode] = useState<'merge' | 'overwrite'>('merge');
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<{
    importedMessages: number;
    importedAttachments: number;
    importedContacts: number;
  } | null>(null);
  const [importError, setImportError] = useState('');

  useEffect(() => {
    if (contacts.length > 0 && !contacts.some((c) => c.peerUserId === singlePeerId)) {
      setSinglePeerId(contacts[0].peerUserId);
    }
  }, [contacts, singlePeerId]);

  const supportsEncryption = format === 'json' || format === 'zip';

  const toggleSelectedPeer = (peerUserId: string) => {
    setSelectedPeerIds((prev) =>
      prev.includes(peerUserId) ? prev.filter((id) => id !== peerUserId) : [...prev, peerUserId]
    );
  };

  const buildCurrentOptions = (): ExportOptions => {
    const resolvedPeers =
      scope === 'all'
        ? []
        : scope === 'single'
          ? singlePeerId
            ? [singlePeerId]
            : []
          : selectedPeerIds;

    return {
      scope,
      selectedPeerUserIds: resolvedPeers,
      startDate: startDate || undefined,
      endDate: endDate || undefined,
      format,
      encryptBackup: supportsEncryption && encryptBackup,
      passphrase: supportsEncryption && encryptBackup ? backupPassphrase : undefined,
    };
  };

  const handlePrepareExport = async () => {
    setExportError('');
    setExportResult(null);

    if (scope === 'single' && !singlePeerId) {
      setExportError('Select a contact conversation to export.');
      return;
    }
    if (scope === 'selected' && selectedPeerIds.length === 0) {
      setExportError('Select at least one contact to export.');
      return;
    }
    if (startDate && endDate && startDate > endDate) {
      setExportError('Start date cannot be after end date.');
      return;
    }
    if (supportsEncryption && encryptBackup && backupPassphrase.length < 6) {
      setExportError('Backup encryption passphrase must be at least 6 characters.');
      return;
    }

    const options = buildCurrentOptions();
    try {
      const summary = await buildExportSummary(account, options);
      if (summary.messageCount === 0) {
        setExportError('No messages match the selected contacts and date range.');
        return;
      }
      setPendingConfirm({ options, summary });
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Could not prepare chat export.');
    }
  };

  const handleConfirmExport = async () => {
    if (!pendingConfirm) return;
    const { options } = pendingConfirm;
    setPendingConfirm(null);
    setExporting(true);
    setExportError('');
    setExportProgress({ percent: 5, phase: 'Initializing local export...' });

    try {
      const result = await executeChatExport(account, options, (percent, phase) => {
        setExportProgress({ percent, phase });
      });
      setExportResult(result);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setExporting(false);
    }
  };

  const handleBackupFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError('');
    setImportResult(null);
    setImportPassphrase('');
    setImportFile(file);
    setImportMode('merge');

    try {
      const inspected = await inspectBackupFile(account, file);
      setInspectedBackup(inspected);
    } catch (err) {
      setInspectedBackup(null);
      setImportError(err instanceof Error ? err.message : 'Invalid backup file.');
    }
  };

  const handleDecryptBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importFile) return;
    setImportError('');
    try {
      const inspected = await inspectBackupFile(account, importFile, importPassphrase);
      setInspectedBackup(inspected);
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : 'Decryption failed. Verify your passphrase.'
      );
    }
  };

  const handleConfirmImport = async () => {
    if (!inspectedBackup || !inspectedBackup.payload) return;
    setImporting(true);
    setImportError('');
    try {
      const result = await applyChatBackupImport(account, inspectedBackup, importMode);
      setImportResult(result);
      setInspectedBackup(null);
      setImportFile(null);
      setImportPassphrase('');
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      onDataImported();
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Could not import chat backup.');
    } finally {
      setImporting(false);
    }
  };

  const resetImportState = () => {
    setImportFile(null);
    setInspectedBackup(null);
    setImportPassphrase('');
    setImportError('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const formatOptions: Array<{
    id: ExportFormat;
    label: string;
    desc: string;
    Icon: React.FC<{ className?: string }>;
  }> = [
    { id: 'txt', label: 'TXT', desc: t('formatTxtDesc'), Icon: FileText },
    { id: 'pdf', label: 'PDF', desc: t('formatPdfDesc'), Icon: FileText },
    { id: 'json', label: 'JSON', desc: t('formatJsonDesc'), Icon: FileJson },
    { id: 'zip', label: 'ZIP', desc: t('formatZipDesc'), Icon: FileArchive },
  ];

  return (
    <section className="rounded-2xl border border-slate-200/80 bg-white/88 p-6 backdrop-blur-md dark:border-blue-500/20 dark:bg-[#0A1633]/82 space-y-8">
      {/* Section Header */}
      <div className="flex items-center gap-2.5 text-blue-600 dark:text-cyan-400">
        <MessageSquare className="h-5 w-5" />
        <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
          {t('sectionChatsBackup')}
        </h3>
      </div>

      {/* ============================================================
          SUBSECTION 1: EXPORT CHAT HISTORY
         ============================================================ */}
      <div className="space-y-5">
        <div>
          <h4 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
            <Download className="h-4 w-4 text-blue-600 dark:text-cyan-400" />
            <span>{t('exportChatHistory')}</span>
          </h4>
          <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            {t('exportChatDesc')}
          </p>
        </div>

        {/* 1. Export Scope */}
        <div className="space-y-2">
          <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            {t('exportScopeLabel')}
          </p>
          <div className="grid gap-2 sm:grid-cols-3">
            {(
              [
                { id: 'all', label: t('scopeAllChats') },
                { id: 'single', label: t('scopeIndividualChat') },
                { id: 'selected', label: t('scopeSelectedContacts') },
              ] as Array<{ id: ExportScope; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setScope(opt.id);
                  setPendingConfirm(null);
                  setExportError('');
                }}
                className={`min-h-[44px] rounded-xl border px-3.5 py-2 text-left text-xs font-semibold transition-colors ${
                  scope === opt.id
                    ? 'border-blue-600 bg-blue-600 text-white shadow-sm shadow-blue-600/25'
                    : 'border-slate-200 bg-slate-50/80 text-slate-700 hover:bg-slate-100 dark:border-blue-500/25 dark:bg-[#0D1E45]/70 dark:text-slate-200 dark:hover:bg-[#13295B]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Contact Selector (Single or Selected) */}
        {scope === 'single' && (
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Select Contact
            </label>
            {contacts.length === 0 ? (
              <p className="mt-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-slate-400">
                No paired contacts found yet.
              </p>
            ) : (
              <select
                value={singlePeerId}
                onChange={(e) => {
                  setSinglePeerId(e.target.value);
                  setPendingConfirm(null);
                }}
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm text-slate-900 dark:border-blue-500/25 dark:bg-[#0D1E45] dark:text-white"
              >
                {contacts.map((c) => (
                  <option key={c.id} value={c.peerUserId}>
                    {c.fullName} (@{c.username})
                  </option>
                ))}
              </select>
            )}
          </div>
        )}

        {scope === 'selected' && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Select Contacts ({selectedPeerIds.length}/{contacts.length})
              </span>
              {contacts.length > 0 && (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedPeerIds(contacts.map((c) => c.peerUserId))}
                    className="text-xs font-semibold text-blue-600 hover:underline dark:text-cyan-400"
                  >
                    Select All
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedPeerIds([])}
                    className="text-xs font-semibold text-slate-500 hover:underline dark:text-slate-400"
                  >
                    Clear
                  </button>
                </div>
              )}
            </div>
            {contacts.length === 0 ? (
              <p className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-900/60 dark:text-slate-400">
                No paired contacts found yet.
              </p>
            ) : (
              <div className="max-h-44 space-y-1.5 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-blue-500/20 dark:bg-[#0D1E45]/60">
                {contacts.map((c) => {
                  const checked = selectedPeerIds.includes(c.peerUserId);
                  return (
                    <label
                      key={c.id}
                      className="flex min-h-[36px] cursor-pointer items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-xs hover:bg-white/80 dark:hover:bg-[#13295B]/70"
                    >
                      <span className="truncate font-medium text-slate-800 dark:text-slate-100">
                        {c.fullName}{' '}
                        <span className="font-mono text-slate-500 dark:text-slate-400">
                          @{c.username}
                        </span>
                      </span>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSelectedPeer(c.peerUserId)}
                        className="h-4 w-4 accent-blue-600"
                      />
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* 2. Date Range Selector */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              {t('dateRangeLabel')}
            </p>
            {(startDate || endDate) && (
              <button
                type="button"
                onClick={() => {
                  setStartDate('');
                  setEndDate('');
                  setPendingConfirm(null);
                }}
                className="text-xs font-medium text-blue-600 hover:underline dark:text-cyan-400"
              >
                Clear dates
              </button>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs text-slate-500 dark:text-slate-400">
                {t('fromDate')}
              </label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  setPendingConfirm(null);
                }}
                className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm text-slate-900 dark:border-blue-500/25 dark:bg-[#0D1E45] dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 dark:text-slate-400">
                {t('toDate')}
              </label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => {
                  setEndDate(e.target.value);
                  setPendingConfirm(null);
                }}
                className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm text-slate-900 dark:border-blue-500/25 dark:bg-[#0D1E45] dark:text-white"
              />
            </div>
          </div>
        </div>

        {/* 3. Format Selector */}
        <div className="space-y-2">
          <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            {t('exportFormatLabel')}
          </p>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {formatOptions.map(({ id, label, desc, Icon }) => {
              const active = format === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setFormat(id);
                    setPendingConfirm(null);
                    setExportError('');
                  }}
                  className={`flex min-h-[58px] flex-col items-start justify-center rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                    active
                      ? 'border-blue-600 bg-blue-600/10 text-blue-800 dark:border-cyan-400 dark:bg-cyan-500/15 dark:text-cyan-200'
                      : 'border-slate-200 bg-slate-50/70 text-slate-700 hover:bg-slate-100 dark:border-blue-500/20 dark:bg-[#0D1E45]/60 dark:text-slate-200 dark:hover:bg-[#13295B]'
                  }`}
                >
                  <div className="flex items-center gap-2 text-xs font-bold">
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{label}</span>
                  </div>
                  <span className="mt-1 text-[11px] leading-tight opacity-85">{desc}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 4. Optional Encrypted Backup */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 dark:border-blue-500/20 dark:bg-[#0D1E45]/65 space-y-3">
          <label className="flex cursor-pointer items-center justify-between gap-3">
            <span className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-100">
              <Lock className="h-4 w-4 text-blue-600 dark:text-cyan-400" />
              <span>{t('encryptBackupToggle')}</span>
            </span>
            <input
              type="checkbox"
              disabled={!supportsEncryption}
              checked={supportsEncryption && encryptBackup}
              onChange={(e) => {
                setEncryptBackup(e.target.checked);
                setPendingConfirm(null);
              }}
              className="h-5 w-5 accent-blue-600 disabled:opacity-40"
            />
          </label>
          {!supportsEncryption ? (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Passphrase encryption is supported for JSON and ZIP backup archives.
            </p>
          ) : (
            encryptBackup && (
              <div className="flex items-center gap-2">
                <input
                  type={showExportPass ? 'text' : 'password'}
                  value={backupPassphrase}
                  onChange={(e) => {
                    setBackupPassphrase(e.target.value);
                    setPendingConfirm(null);
                  }}
                  placeholder={t('backupPassphrasePlaceholder')}
                  minLength={6}
                  className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-white px-3.5 text-sm text-slate-900 dark:border-blue-500/30 dark:bg-[#071128] dark:text-white"
                />
                <button
                  type="button"
                  onClick={() => setShowExportPass((v) => !v)}
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-blue-500/30 dark:bg-[#071128] dark:text-slate-300"
                  aria-label="Toggle passphrase visibility"
                >
                  {showExportPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            )
          )}
        </div>

        {/* Export Action Button */}
        {!pendingConfirm && (
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={exporting}
              onClick={() => void handlePrepareExport()}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-cyan-500 px-5 py-2.5 text-xs font-bold text-white shadow-md shadow-blue-600/25 hover:from-blue-700 hover:to-cyan-600 disabled:opacity-50 whitespace-nowrap"
            >
              <Download className="h-4 w-4" />
              <span>{t('exportButton')}</span>
            </button>
          </div>
        )}

        {/* Export Confirmation Panel */}
        {pendingConfirm && (
          <div className="rounded-2xl border border-blue-300 bg-blue-50/90 p-5 dark:border-cyan-500/40 dark:bg-[#0D1E45]/95 space-y-4">
            <div className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-blue-600 dark:text-cyan-400" />
              <div className="space-y-1">
                <h5 className="text-sm font-bold text-slate-900 dark:text-white">
                  {t('confirmExportTitle')}
                </h5>
                <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-200">
                  {t('confirmExportNotice')}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 rounded-xl border border-blue-200/80 bg-white/80 p-3 text-xs dark:border-blue-500/20 dark:bg-[#071128]/80 sm:grid-cols-4">
              <div>
                <p className="text-slate-500 dark:text-slate-400">Format</p>
                <p className="font-bold uppercase text-slate-900 dark:text-white">
                  {pendingConfirm.options.format}
                  {pendingConfirm.options.encryptBackup ? ' (AES-256)' : ''}
                </p>
              </div>
              <div>
                <p className="text-slate-500 dark:text-slate-400">Contacts</p>
                <p className="font-bold tabular-nums text-slate-900 dark:text-white">
                  {pendingConfirm.summary.contactCount}
                </p>
              </div>
              <div>
                <p className="text-slate-500 dark:text-slate-400">Messages</p>
                <p className="font-bold tabular-nums text-slate-900 dark:text-white">
                  {pendingConfirm.summary.messageCount}
                </p>
              </div>
              <div>
                <p className="text-slate-500 dark:text-slate-400">Attachments</p>
                <p className="font-bold tabular-nums text-slate-900 dark:text-white">
                  {pendingConfirm.summary.attachmentCount} (~
                  {formatBytes(pendingConfirm.summary.estimatedBytes)})
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={() => void handleConfirmExport()}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-2 text-xs font-bold text-white hover:bg-blue-700 whitespace-nowrap"
              >
                <Download className="h-4 w-4" />
                <span>{t('confirmExportAction')}</span>
              </button>
              <button
                type="button"
                onClick={() => setPendingConfirm(null)}
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
              >
                {t('cancel')}
              </button>
            </div>
          </div>
        )}

        {/* Export Progress Indicator */}
        {exporting && exportProgress && (
          <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-4 dark:border-blue-500/30 dark:bg-[#0D1E45]/80 space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-800 dark:text-slate-100">
              <span>{exportProgress.phase}</span>
              <span className="font-mono tabular-nums">{exportProgress.percent}%</span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
              <div
                className="h-full rounded-full bg-gradient-to-r from-blue-600 to-cyan-400 transition-all duration-200"
                style={{ width: `${exportProgress.percent}%` }}
              />
            </div>
          </div>
        )}

        {/* Export Error */}
        {exportError && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
            {exportError}
          </div>
        )}

        {/* Export Completed Notification */}
        {exportResult && (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/90 p-4 dark:border-emerald-500/35 dark:bg-emerald-950/40 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="flex items-center gap-2 text-sm font-bold text-emerald-800 dark:text-emerald-200">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{t('exportCompletedTitle')}</span>
              </p>
              <button
                type="button"
                onClick={() => setExportResult(null)}
                className="text-xs font-semibold text-emerald-700 hover:underline dark:text-emerald-300"
              >
                {t('close')}
              </button>
            </div>
            <p className="font-mono text-xs text-emerald-900 dark:text-emerald-100 break-all">
              {exportResult.fileName}
            </p>
            <p className="text-xs tabular-nums text-emerald-800 dark:text-emerald-200">
              Size: {formatBytes(exportResult.fileSize)} · Contacts: {exportResult.contactCount} ·
              Messages: {exportResult.messageCount} · Attachments: {exportResult.attachmentCount}
              {exportResult.encrypted ? ' · Encrypted (AES-256-GCM)' : ''}
            </p>
          </div>
        )}
      </div>

      {/* ============================================================
          SUBSECTION 2: IMPORT CHAT HISTORY
         ============================================================ */}
      <div className="border-t border-slate-200/80 pt-7 dark:border-blue-500/20 space-y-5">
        <div>
          <h4 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
            <Upload className="h-4 w-4 text-blue-600 dark:text-cyan-400" />
            <span>{t('importChatHistory')}</span>
          </h4>
          <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            {t('importChatDesc')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-blue-200 bg-blue-50/80 px-4 py-2 text-xs font-bold text-blue-700 hover:bg-blue-100 dark:border-blue-500/35 dark:bg-[#0D1E45] dark:text-cyan-300 dark:hover:bg-[#13295B] whitespace-nowrap">
            <Archive className="h-4 w-4" />
            <span>{t('selectBackupFile')}</span>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,.zip,application/json,application/zip"
              onChange={(e) => void handleBackupFileSelected(e)}
              className="hidden"
            />
          </label>
          {importFile && (
            <span className="font-mono text-xs text-slate-600 dark:text-slate-300 tabular-nums">
              {importFile.name} ({formatBytes(importFile.size)})
            </span>
          )}
        </div>

        {/* Encrypted Backup Passphrase Prompt */}
        {inspectedBackup?.needsPassphrase && (
          <form
            onSubmit={(e) => void handleDecryptBackup(e)}
            className="rounded-xl border border-blue-200 bg-blue-50/70 p-4 dark:border-cyan-500/30 dark:bg-[#0D1E45]/80 space-y-3"
          >
            <p className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-100">
              <Lock className="h-4 w-4 text-blue-600 dark:text-cyan-400" />
              <span>{t('enterBackupPassphrase')}</span>
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="flex flex-1 items-center gap-2">
                <input
                  type={showImportPass ? 'text' : 'password'}
                  value={importPassphrase}
                  onChange={(e) => setImportPassphrase(e.target.value)}
                  placeholder={t('backupPassphrasePlaceholder')}
                  required
                  className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-white px-3.5 text-sm text-slate-900 dark:border-blue-500/30 dark:bg-[#071128] dark:text-white"
                />
                <button
                  type="button"
                  onClick={() => setShowImportPass((v) => !v)}
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 dark:border-blue-500/30 dark:bg-[#071128] dark:text-slate-300"
                  aria-label="Toggle import passphrase visibility"
                >
                  {showImportPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <button
                type="submit"
                className="min-h-[44px] rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700 whitespace-nowrap"
              >
                {t('decryptBackupBtn')}
              </button>
              <button
                type="button"
                onClick={resetImportState}
                className="min-h-[44px] rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 dark:border-slate-600 dark:text-slate-200 whitespace-nowrap"
              >
                {t('cancel')}
              </button>
            </div>
          </form>
        )}

        {/* Validated Backup Review & Overwrite Confirmation */}
        {inspectedBackup && !inspectedBackup.needsPassphrase && inspectedBackup.payload && (
          <div className="rounded-2xl border border-blue-200 bg-slate-50/90 p-5 dark:border-blue-500/30 dark:bg-[#0D1E45]/90 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-bold text-slate-900 dark:text-white">
                  Validated {inspectedBackup.sourceType.toUpperCase()} Backup
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Original Owner: {inspectedBackup.payload.owner.fullName} (@
                  {inspectedBackup.payload.owner.username}) · Exported{' '}
                  {new Date(inspectedBackup.payload.exportedAt).toLocaleString()}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 rounded-xl border border-slate-200 bg-white/80 p-3 text-xs dark:border-blue-500/20 dark:bg-[#071128]/80 sm:grid-cols-4">
              <div>
                <p className="text-slate-500 dark:text-slate-400">Contacts</p>
                <p className="font-bold tabular-nums text-slate-900 dark:text-white">
                  {inspectedBackup.payload.contacts.length}
                </p>
              </div>
              <div>
                <p className="text-slate-500 dark:text-slate-400">New Messages</p>
                <p className="font-bold tabular-nums text-slate-900 dark:text-white">
                  {inspectedBackup.newMessageCount}
                </p>
              </div>
              <div>
                <p className="text-slate-500 dark:text-slate-400">Existing Overlap</p>
                <p className="font-bold tabular-nums text-slate-900 dark:text-white">
                  {inspectedBackup.existingOverlapCount}
                </p>
              </div>
              <div>
                <p className="text-slate-500 dark:text-slate-400">Safe Attachments</p>
                <p className="font-bold tabular-nums text-slate-900 dark:text-white">
                  {inspectedBackup.attachmentBlobs.size}
                </p>
              </div>
            </div>

            {inspectedBackup.rejectedUnsafeFiles.length > 0 && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-600/50 dark:bg-amber-950/40 dark:text-amber-200">
                <p className="flex items-center gap-1.5 font-bold">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>
                    Blocked {inspectedBackup.rejectedUnsafeFiles.length} unsafe/executable file(s):
                  </span>
                </p>
                <p className="mt-1 font-mono break-all">
                  {inspectedBackup.rejectedUnsafeFiles.join(', ')}
                </p>
              </div>
            )}

            {/* Import Mode Confirmation (Never auto-overwrite) */}
            <div className="space-y-2">
              <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-800 dark:border-blue-500/20 dark:bg-[#071128] dark:text-slate-100">
                <input
                  type="radio"
                  name="fcImportMode"
                  checked={importMode === 'merge'}
                  onChange={() => setImportMode('merge')}
                  className="h-4 w-4 accent-blue-600"
                />
                <span>{t('importModeMerge')}</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-800 dark:border-blue-500/20 dark:bg-[#071128] dark:text-slate-100">
                <input
                  type="radio"
                  name="fcImportMode"
                  checked={importMode === 'overwrite'}
                  onChange={() => setImportMode('overwrite')}
                  className="h-4 w-4 accent-red-600"
                />
                <span>{t('importModeOverwrite')}</span>
              </label>
              {importMode === 'overwrite' && (
                <p className="text-xs font-semibold text-red-600 dark:text-red-400">
                  Warning: Selecting Overwrite will replace existing messages in{' '}
                  {inspectedBackup.matchingConversationCount} matching conversation(s) on this
                  device.
                </p>
              )}
            </div>

            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                disabled={importing}
                onClick={() => void handleConfirmImport()}
                className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-5 py-2 text-xs font-bold text-white disabled:opacity-50 whitespace-nowrap ${
                  importMode === 'overwrite'
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-blue-600 hover:bg-blue-700'
                }`}
              >
                <Upload className="h-4 w-4" />
                <span>{t('confirmImportAction')}</span>
              </button>
              <button
                type="button"
                disabled={importing}
                onClick={resetImportState}
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
              >
                {t('cancel')}
              </button>
            </div>
          </div>
        )}

        {importError && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
            {importError}
          </div>
        )}

        {importResult && (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/90 p-4 dark:border-emerald-500/35 dark:bg-emerald-950/40 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <p className="flex items-center gap-2 text-sm font-bold text-emerald-800 dark:text-emerald-200">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{t('importCompletedNotice')}</span>
              </p>
              <button
                type="button"
                onClick={() => setImportResult(null)}
                className="text-xs font-semibold text-emerald-700 hover:underline dark:text-emerald-300"
              >
                {t('close')}
              </button>
            </div>
            <p className="text-xs tabular-nums text-emerald-900 dark:text-emerald-100">
              Restored {importResult.importedMessages} message(s),{' '}
              {importResult.importedContacts} contact(s), and {importResult.importedAttachments}{' '}
              attachment(s).
            </p>
          </div>
        )}
      </div>
    </section>
  );
};
