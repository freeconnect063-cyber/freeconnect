import React, { useEffect, useRef, useState } from 'react';
import {
  Download,
  FileText,
  Lock,
  Mic,
  Paperclip,
  Pause,
  Play,
  Send,
  Square,
  Unlock,
} from 'lucide-react';
import { listContactMessages } from '../messaging/messageStore';
import { peerTransport } from '../messaging/peerTransport';
import { useI18n } from '../services/i18n';
import { verifyPersonalChatPin } from '../settings/settingsStore';
import {
  formatBytes,
  getStoredFile,
  markFileDownloaded,
  triggerBrowserDownload,
} from '../storage/fileManager';
import type {
  ChatMessage,
  ContactRecord,
  MessageKind,
  StoredFileRecord,
  TransferProgress,
  UserAccount,
  UserSettings,
} from '../types';

interface ChatsPageProps {
  account: UserAccount;
  settings: UserSettings;
  contacts: ContactRecord[];
  selectedPeerUserId: string | null;
  onSelectPeer: (peerUserId: string) => void;
  activeTransfers: Record<string, TransferProgress>;
  messageRefreshTick: number;
}

const VoiceBubble: React.FC<{ fileId: string; durationSec?: number }> = ({
  fileId,
  durationSec,
}) => {
  const [playing, setPlaying] = useState(false);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    let mounted = true;
    let url: string | null = null;
    void getStoredFile(fileId).then((rec) => {
      if (!mounted || !rec) return;
      url = URL.createObjectURL(rec.blob);
      setAudioUrl(url);
    });
    return () => {
      mounted = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [fileId]);

  const togglePlay = () => {
    if (!audioRef.current) return;
    if (playing) {
      audioRef.current.pause();
      setPlaying(false);
    } else {
      void audioRef.current.play();
      setPlaying(true);
    }
  };

  return (
    <div className="flex items-center gap-3 py-1">
      {audioUrl && (
        <audio
          ref={audioRef}
          src={audioUrl}
          onEnded={() => setPlaying(false)}
          className="hidden"
        />
      )}
      <button
        type="button"
        onClick={togglePlay}
        disabled={!audioUrl}
        className="flex h-10 w-10 items-center justify-center rounded-full bg-white/20 text-current hover:bg-white/30"
      >
        {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
      </button>
      <div className="text-xs font-mono tabular-nums">
        {durationSec !== undefined ? `${durationSec}s` : 'Voice note'}
      </div>
    </div>
  );
};

const AttachmentPreview: React.FC<{ msg: ChatMessage }> = ({ msg }) => {
  const { t } = useI18n();
  const [fileRec, setFileRec] = useState<StoredFileRecord | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!msg.fileId) return;
    let mounted = true;
    let url: string | null = null;
    void getStoredFile(msg.fileId).then((rec) => {
      if (!mounted || !rec) return;
      setFileRec(rec);
      if (msg.kind === 'image' || msg.kind === 'video') {
        url = URL.createObjectURL(rec.blob);
        setPreviewUrl(url);
      }
    });
    return () => {
      mounted = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [msg.fileId, msg.kind]);

  const handleDownload = async () => {
    if (!fileRec) return;
    triggerBrowserDownload(fileRec);
    await markFileDownloaded(fileRec.id);
  };

  return (
    <div className="space-y-2">
      {msg.kind === 'image' && previewUrl && (
        <img
          src={previewUrl}
          alt={msg.fileName || 'Shared photo'}
          className="max-h-60 rounded-lg object-cover"
          referrerPolicy="no-referrer"
        />
      )}
      {msg.kind === 'video' && previewUrl && (
        <video src={previewUrl} controls className="max-h-60 rounded-lg" />
      )}
      <div className="flex items-center justify-between gap-3 rounded-lg bg-black/10 px-3 py-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <FileText className="h-4 w-4 shrink-0" />
          <span className="truncate">{msg.fileName}</span>
          {msg.fileSize !== undefined && (
            <span className="shrink-0 font-mono tabular-nums opacity-80">
              {formatBytes(msg.fileSize)}
            </span>
          )}
        </div>
        {fileRec && (
          <button
            type="button"
            onClick={() => void handleDownload()}
            className="inline-flex shrink-0 items-center gap-1 font-semibold underline"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{t('downloadFile')}</span>
          </button>
        )}
      </div>
    </div>
  );
};

export const ChatsPage: React.FC<ChatsPageProps> = ({
  account,
  settings,
  contacts,
  selectedPeerUserId,
  onSelectPeer,
  activeTransfers,
  messageRefreshTick,
}) => {
  const { t } = useI18n();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [textInput, setTextInput] = useState('');
  const [unlockedContactIds, setUnlockedContactIds] = useState<string[]>([]);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');

  // Voice recording state
  const [recording, setRecording] = useState(false);
  const [recordSec, setRecordSec] = useState(0);
  const [voiceError, setVoiceError] = useState('');
  const [sendError, setSendError] = useState('');
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<BlobPart[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const recordSecRef = useRef(0);

  const selectedContact = contacts.find((c) => c.peerUserId === selectedPeerUserId) || null;
  const isLocked =
    selectedContact &&
    settings.chatPin.enabled &&
    settings.chatPin.lockedContactIds.includes(selectedContact.id) &&
    !unlockedContactIds.includes(selectedContact.id);

  useEffect(() => {
    if (!selectedPeerUserId) {
      setMessages([]);
      return;
    }
    void listContactMessages(account.id, selectedPeerUserId).then((list) => {
      setMessages(list);
      for (const m of list) {
        if (m.senderUserId !== account.id && m.status !== 'read') {
          void peerTransport.sendReadReceipt(selectedPeerUserId, m.id);
        }
      }
    });
  }, [account.id, selectedPeerUserId, messageRefreshTick]);

  const handleUnlockChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedContact) return;
    setPinError('');
    const ok = await verifyPersonalChatPin(settings, pinInput);
    if (ok) {
      setUnlockedContactIds((prev) => [...prev, selectedContact.id]);
      setPinInput('');
    } else {
      setPinError(t('wrongPin'));
    }
  };

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPeerUserId || !textInput.trim()) return;
    setSendError('');
    const text = textInput.trim();
    setTextInput('');
    try {
      const msg = await peerTransport.sendTextMessage(selectedPeerUserId, text);
      setMessages((prev) => [...prev, msg]);
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Could not send message.');
    }
  };

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedPeerUserId) return;
    setSendError('');
    let kind: MessageKind = 'file';
    if (file.type.startsWith('image/')) kind = 'image';
    else if (file.type.startsWith('video/')) kind = 'video';
    else if (file.type.startsWith('audio/')) kind = 'voice';

    try {
      const msg = await peerTransport.sendFileOrMediaMessage({
        peerUserId: selectedPeerUserId,
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        blob: file,
        kind,
      });
      setMessages((prev) => [...prev, msg]);
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Could not send attachment.');
    }
    e.target.value = '';
  };

  const startVoiceRecording = async () => {
    setVoiceError('');
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setVoiceError('Microphone recording is not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      audioChunksRef.current = [];
      recordSecRef.current = 0;
      setRecordSec(0);

      mr.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };

      mr.onstop = async () => {
        stream.getTracks().forEach((tr) => tr.stop());
        if (recordTimerRef.current) clearInterval(recordTimerRef.current);
        const blob = new Blob(audioChunksRef.current, { type: mr.mimeType || 'audio/webm' });
        if (selectedPeerUserId && blob.size > 0) {
          const msg = await peerTransport.sendFileOrMediaMessage({
            peerUserId: selectedPeerUserId,
            fileName: `voice_${Date.now()}.webm`,
            mimeType: blob.type,
            blob,
            kind: 'voice',
            durationSec: Math.max(1, recordSecRef.current),
          });
          setMessages((prev) => [...prev, msg]);
        }
      };

      mr.start();
      mediaRecorderRef.current = mr;
      setRecording(true);
      recordTimerRef.current = window.setInterval(() => {
        recordSecRef.current += 1;
        setRecordSec(recordSecRef.current);
      }, 1000);
    } catch {
      setVoiceError('Microphone permission denied.');
    }
  };

  const stopVoiceRecording = () => {
    mediaRecorderRef.current?.stop();
    setRecording(false);
  };

  const peerOnline = selectedPeerUserId
    ? peerTransport.isPeerReachable(selectedPeerUserId, !!selectedContact?.bluetoothOnly)
    : false;

  const statusText = (s: ChatMessage['status']) => {
    if (s === 'queued') return t('statusQueued');
    if (s === 'sent') return t('statusSent');
    if (s === 'delivered') return t('statusDelivered');
    if (s === 'read') return t('statusRead');
    return 'Failed';
  };

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      {/* Contact List */}
      <aside className="rounded-2xl border border-slate-200/80 bg-white/88 p-4 backdrop-blur-md dark:border-blue-500/20 dark:bg-[#0A1633]/82 lg:col-span-4">
        <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
          {t('chatsTitle')}
        </h2>
        {contacts.length === 0 ? (
          <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">{t('noContacts')}</p>
        ) : (
          <div className="mt-3 space-y-1">
            {contacts.map((c) => {
              const active = c.peerUserId === selectedPeerUserId;
              const locked =
                settings.chatPin.enabled && settings.chatPin.lockedContactIds.includes(c.id);
              const reachable = peerTransport.isPeerReachable(c.peerUserId, !!c.bluetoothOnly);
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onSelectPeer(c.peerUserId)}
                  className={`flex min-h-[56px] w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-left transition-colors ${
                    active
                      ? 'bg-blue-600 text-white'
                      : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">{c.fullName}</p>
                    <p
                      className={`truncate text-xs ${
                        active ? 'text-blue-100' : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      @{c.username} · {reachable ? t('connectedBadge') : c.bluetoothOnly ? 'Bluetooth-Only' : c.preferredTransport}
                    </p>
                  </div>
                  {locked && <Lock className="h-4 w-4 shrink-0 opacity-80" />}
                </button>
              );
            })}
          </div>
        )}
      </aside>

      {/* Conversation Pane */}
      <section className="flex min-h-[520px] flex-col rounded-2xl border border-slate-200/80 bg-white/88 backdrop-blur-md dark:border-blue-500/20 dark:bg-[#0A1633]/82 lg:col-span-8">
        {!selectedContact ? (
          <div className="flex flex-1 items-center justify-center p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            {t('selectContactChat')}
          </div>
        ) : isLocked ? (
          <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
            <Lock className="h-10 w-10 text-blue-600 dark:text-blue-400" />
            <h3 className="mt-3 font-display text-lg font-bold text-slate-900 dark:text-white">
              {t('chatLockedTitle')}
            </h3>
            {pinError && <p className="mt-2 text-xs font-medium text-red-600">{pinError}</p>}
            <form onSubmit={(e) => void handleUnlockChat(e)} className="mt-4 w-full max-w-xs space-y-3">
              <input
                type="password"
                inputMode="numeric"
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
                placeholder={t('enterChatPin')}
                required
                className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-center font-mono text-base tracking-widest text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              <button
                type="submit"
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
              >
                <Unlock className="h-4 w-4" />
                <span>{t('unlockChat')}</span>
              </button>
            </form>
          </div>
        ) : (
          <>
            {/* Thread Header */}
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  {selectedContact.fullName}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  @{selectedContact.username} ·{' '}
                  {selectedContact.bluetoothOnly ? 'Bluetooth-Only · ' : ''}
                  {peerOnline ? t('connectedBadge') : 'Offline queue'} · {t('encryptedLabel')}
                </p>
              </div>
            </div>

            {!peerOnline && (
              <div className="border-b border-amber-200 bg-amber-50 px-5 py-2 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300">
                {selectedContact.bluetoothOnly
                  ? t('bluetoothOnlyStrictNote')
                  : t('queuedOfflineNote')}
              </div>
            )}

            {/* Active Chunked Transfers */}
            {Object.values(activeTransfers).length > 0 && (
              <div className="space-y-2 border-b border-slate-100 px-5 py-2.5 dark:border-slate-800">
                {Object.values(activeTransfers).map((tr) => {
                  const pct =
                    tr.totalBytes > 0
                      ? Math.round((tr.transferredBytes / tr.totalBytes) * 100)
                      : 100;
                  return (
                    <div key={tr.transferId} className="text-xs">
                      <div className="flex justify-between">
                        <span className="truncate font-medium">{tr.fileName}</span>
                        <span className="font-mono tabular-nums">{pct}%</span>
                      </div>
                      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                        <div
                          className="h-full bg-blue-600 transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Message Feed */}
            <div className="flex-1 space-y-3 overflow-y-auto p-5 max-h-[460px]">
              {messages.map((m) => {
                const mine = m.senderUserId === account.id;
                return (
                  <div
                    key={m.id}
                    className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[82%] rounded-2xl px-4 py-2.5 text-sm ${
                        mine
                          ? 'bg-blue-600 text-white'
                          : 'border border-slate-200 bg-slate-100 text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100'
                      }`}
                    >
                      {m.kind === 'text' && <p className="whitespace-pre-wrap">{m.text}</p>}
                      {m.kind === 'voice' && m.fileId && (
                        <VoiceBubble fileId={m.fileId} durationSec={m.durationSec} />
                      )}
                      {(m.kind === 'image' || m.kind === 'video' || m.kind === 'file') && (
                        <AttachmentPreview msg={m} />
                      )}
                    </div>
                    <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-400 tabular-nums">
                      <span>{new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                      {mine && (
                        <>
                          <span>·</span>
                          <span>{statusText(m.status)}</span>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {(voiceError || sendError) && (
              <div className="px-5 pb-2 text-xs text-red-600">{voiceError || sendError}</div>
            )}

            {/* Composer */}
            <form
              onSubmit={(e) => void handleSendText(e)}
              className="flex items-center gap-2 border-t border-slate-200 p-3 dark:border-slate-800"
            >
              <label
                title={t('attachFile')}
                className="flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
              >
                <Paperclip className="h-5 w-5" />
                <input
                  type="file"
                  onChange={(e) => void handleFilePick(e)}
                  className="hidden"
                />
              </label>

              {!recording ? (
                <button
                  type="button"
                  title={t('recordVoice')}
                  onClick={() => void startVoiceRecording()}
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                >
                  <Mic className="h-5 w-5" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopVoiceRecording}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-red-600 px-3 text-xs font-semibold text-white"
                >
                  <Square className="h-3.5 w-3.5" />
                  <span className="font-mono tabular-nums">{recordSec}s</span>
                </button>
              )}

              <input
                type="text"
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                placeholder={recording ? t('recordingInProgress') : t('typeMessage')}
                disabled={recording}
                className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />

              <button
                type="submit"
                disabled={!textInput.trim() || recording}
                aria-label={t('send')}
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </>
        )}
      </section>
    </div>
  );
};
