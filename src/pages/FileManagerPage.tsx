import React, { useEffect, useState } from 'react';
import { Download, Eye, FileText, Search, Trash2, X } from 'lucide-react';
import { useI18n } from '../services/i18n';
import {
  deleteStoredFile,
  formatBytes,
  getStorageEstimate,
  listUserFiles,
  markFileDownloaded,
  triggerBrowserDownload,
} from '../storage/fileManager';
import type { StoredFileRecord } from '../types';

interface FileManagerPageProps {
  ownerUserId: string;
  refreshTick: number;
}

type FilterCat =
  | 'all'
  | 'received'
  | 'sent'
  | 'photo'
  | 'video'
  | 'voice'
  | 'document'
  | 'download';

export const FileManagerPage: React.FC<FileManagerPageProps> = ({
  ownerUserId,
  refreshTick,
}) => {
  const { t } = useI18n();
  const [files, setFiles] = useState<StoredFileRecord[]>([]);
  const [filter, setFilter] = useState<FilterCat>('all');
  const [query, setQuery] = useState('');
  const [storageInfo, setStorageInfo] = useState<{ usedBytes: number; quotaBytes: number } | null>(
    null
  );
  const [previewItem, setPreviewItem] = useState<{
    file: StoredFileRecord;
    url: string;
  } | null>(null);

  const loadFiles = async () => {
    const [list, est] = await Promise.all([
      listUserFiles(ownerUserId),
      getStorageEstimate(),
    ]);
    setFiles(list);
    setStorageInfo(est);
  };

  useEffect(() => {
    void loadFiles();
  }, [ownerUserId, refreshTick]);

  useEffect(() => {
    return () => {
      if (previewItem) URL.revokeObjectURL(previewItem.url);
    };
  }, [previewItem]);

  const categories: Array<{ id: FilterCat; label: string }> = [
    { id: 'all', label: t('catAll') },
    { id: 'received', label: t('catReceived') },
    { id: 'sent', label: t('catSent') },
    { id: 'photo', label: t('catPhoto') },
    { id: 'video', label: t('catVideo') },
    { id: 'voice', label: t('catVoice') },
    { id: 'document', label: t('catDocument') },
    { id: 'download', label: t('catDownload') },
  ];

  const filtered = files.filter((f) => {
    const q = query.trim().toLowerCase();
    if (q && !f.name.toLowerCase().includes(q)) return false;
    if (filter === 'all') return true;
    if (filter === 'received') return f.direction === 'received';
    if (filter === 'sent') return f.direction === 'sent';
    if (filter === 'download') return !!f.savedToDownloads;
    return f.category === filter;
  });

  const handleDownload = async (file: StoredFileRecord) => {
    triggerBrowserDownload(file);
    await markFileDownloaded(file.id);
    await loadFiles();
  };

  const handleDelete = async (fileId: string) => {
    await deleteStoredFile(fileId);
    if (previewItem?.file.id === fileId) {
      URL.revokeObjectURL(previewItem.url);
      setPreviewItem(null);
    }
    await loadFiles();
  };

  const openPreview = (file: StoredFileRecord) => {
    if (previewItem) URL.revokeObjectURL(previewItem.url);
    const url = URL.createObjectURL(file.blob);
    setPreviewItem({ file, url });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            {t('filesTitle')}
          </h2>
          {storageInfo && (
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {t('storageUsed')}: {formatBytes(storageInfo.usedBytes)} /{' '}
              {formatBytes(storageInfo.quotaBytes)}
            </p>
          )}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('searchFiles')}
            className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3.5 text-sm text-slate-900 outline-none focus:border-blue-500 dark:border-slate-800 dark:bg-slate-900 dark:text-white"
          />
        </div>
      </div>

      {/* Category Filter Tabs */}
      <div className="flex flex-wrap gap-1.5 rounded-2xl border border-slate-200/80 bg-white/88 p-1.5 backdrop-blur-md dark:border-blue-500/20 dark:bg-[#0A1633]/82">
        {categories.map((cat) => (
          <button
            key={cat.id}
            type="button"
            onClick={() => setFilter(cat.id)}
            className={`min-h-[38px] rounded-xl px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              filter === cat.id
                ? 'bg-blue-600 text-white'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            {cat.label}
          </button>
        ))}
      </div>

      {/* File List */}
      <div className="rounded-2xl border border-slate-200/80 bg-white/88 backdrop-blur-md dark:border-blue-500/20 dark:bg-[#0A1633]/82">
        {filtered.length === 0 ? (
          <p className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            {t('noFiles')}
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {filtered.map((file) => (
              <div
                key={file.id}
                className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <FileText className="h-5 w-5 shrink-0 text-blue-600 dark:text-blue-400" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                      {file.name}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {formatBytes(file.size)} · {file.direction} ·{' '}
                      {new Date(file.createdAt).toLocaleString()}
                      {file.peerName ? ` · ${file.peerName}` : ''}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => openPreview(file)}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    <span>{t('previewFile')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDownload(file)}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>{t('downloadFile')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(file.id)}
                    aria-label={t('delete')}
                    className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-slate-200 text-red-600 hover:bg-red-50 dark:border-slate-700 dark:hover:bg-red-950/30"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Preview Modal */}
      {previewItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm"
          onClick={() => setPreviewItem(null)}
        >
          <div
            className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between gap-4">
              <h3 className="truncate text-sm font-bold text-slate-900 dark:text-white">
                {previewItem.file.name}
              </h3>
              <button
                type="button"
                onClick={() => setPreviewItem(null)}
                className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="max-h-[70vh] overflow-auto rounded-xl bg-slate-50 p-3 dark:bg-slate-950">
              {previewItem.file.mimeType.startsWith('image/') ? (
                <img
                  src={previewItem.url}
                  alt={previewItem.file.name}
                  className="mx-auto max-h-[60vh] rounded-lg object-contain"
                  referrerPolicy="no-referrer"
                />
              ) : previewItem.file.mimeType.startsWith('video/') ? (
                <video src={previewItem.url} controls className="mx-auto max-h-[60vh] w-full" />
              ) : previewItem.file.mimeType.startsWith('audio/') ? (
                <audio src={previewItem.url} controls className="w-full" />
              ) : previewItem.file.mimeType === 'application/pdf' ? (
                <iframe
                  src={previewItem.url}
                  title={previewItem.file.name}
                  className="h-[60vh] w-full rounded-lg"
                />
              ) : (
                <div className="p-6 text-center text-xs text-slate-600 dark:text-slate-400">
                  <p>
                    {previewItem.file.mimeType} · {formatBytes(previewItem.file.size)}
                  </p>
                  <p className="mt-2 font-mono break-all">SHA-256: {previewItem.file.sha256}</p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
