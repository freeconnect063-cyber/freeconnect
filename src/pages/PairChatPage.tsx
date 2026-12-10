import React, { useEffect, useMemo, useState } from 'react';
import {
  Ban,
  Bluetooth,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Flag,
  History,
  KeyRound,
  Link2,
  MessageSquare,
  RefreshCw,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  Wifi,
  X,
} from 'lucide-react';
import {
  blockUser,
  isUserBlocked,
  listBlockedUserIds,
  removeContact,
  setContactBluetoothOnly,
  unblockUser,
} from '../contacts/contactStore';
import { peerTransport } from '../messaging/peerTransport';
import { pairChatManager, type PairChatState } from '../pairchat/pairChatStore';
import { useI18n } from '../services/i18n';
import { getPlatformCapabilities } from '../services/platform';
import type { ContactRecord, DiscoveredPeer, UserAccount, VerifiedPartnerInfo } from '../types';

interface PairChatPageProps {
  account: UserAccount;
  contacts: ContactRecord[];
  peers: DiscoveredPeer[];
  onRefreshData: () => void;
  onOpenChat: (peerUserId: string) => void;
}

export const PairChatPage: React.FC<PairChatPageProps> = ({
  account,
  contacts,
  peers,
  onRefreshData,
  onOpenChat,
}) => {
  const { t } = useI18n();
  const caps = getPlatformCapabilities();

  const [pairState, setPairState] = useState<PairChatState>(() => pairChatManager.getState());
  const [activeModeTab, setActiveModeTab] = useState<'generate' | 'enter'>('generate');
  const [ttlMinutes, setTtlMinutes] = useState<number>(10);
  const [nowTick, setNowTick] = useState<number>(() => Date.now());

  // Enter Partner Code flow
  const [partnerCodeInput, setPartnerCodeInput] = useState('');
  const [verifiedPartner, setVerifiedPartner] = useState<VerifiedPartnerInfo | null>(null);
  const [verifyTransport, setVerifyTransport] = useState<Record<string, 'bluetooth' | 'webrtc'>>({});
  const [requestAcceptTransport, setRequestAcceptTransport] = useState<
    Record<string, 'bluetooth' | 'webrtc'>
  >({});

  // UI feedback
  const [copiedCode, setCopiedCode] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Moderation & Block state
  const [blockedIds, setBlockedIds] = useState<string[]>(() => listBlockedUserIds(account.id));
  const [reportTarget, setReportTarget] = useState<{ username: string; name: string } | null>(null);
  const [reportReason, setReportReason] = useState('');

  useEffect(() => {
    return pairChatManager.subscribe((next) => setPairState(next));
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    setBlockedIds(listBlockedUserIds(account.id));
  }, [account.id, contacts.length]);

  const activeCode = pairState.activeCode;
  const activeRemainingSec = activeCode
    ? Math.max(0, Math.floor((activeCode.expiresAt - nowTick) / 1000))
    : 0;

  const formatCountdown = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const shareInviteText = useMemo(() => {
    if (!activeCode) return '';
    return `Let's connect privately on FreeConnect. My pairing code is ${activeCode.code}. Open FreeConnect, go to Pair Chat, and enter this code.`;
  }, [activeCode]);

  const verifyingSessions = pairState.sessions.filter((s) => s.pairingStatus === 'verifying');
  const activeSessions = pairState.sessions.filter((s) => s.pairingStatus === 'active');

  const getPartnerForSession = (s: (typeof pairState.sessions)[number]) => {
    if (s.peerAUserId === account.id) {
      return {
        userId: s.peerBUserId,
        name: s.peerBName,
        username: s.peerBUsername,
        myConfirmed: s.peerAConfirmed,
        partnerConfirmed: s.peerBConfirmed,
      };
    }
    return {
      userId: s.peerAUserId,
      name: s.peerAName,
      username: s.peerAUsername,
      myConfirmed: s.peerBConfirmed,
      partnerConfirmed: s.peerAConfirmed,
    };
  };

  const handleGenerateCode = async () => {
    setErrorMsg(null);
    setNotice(null);
    setBusyAction('generate');
    try {
      await pairChatManager.createPairingCode(ttlMinutes);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Failed to generate pairing code.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyCode = async () => {
    if (!activeCode) return;
    try {
      await navigator.clipboard.writeText(activeCode.code);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      setErrorMsg('Clipboard access denied. Please select and copy the code manually.');
    }
  };

  const handleNativeShare = async () => {
    if (!activeCode) return;
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'FreeConnect Pairing Code',
          text: shareInviteText,
        });
        return;
      } catch {
        // User cancelled share or share failed — copy fallback below
      }
    }
    try {
      await navigator.clipboard.writeText(shareInviteText);
      setNotice('Invite message copied to clipboard so you can paste it into any app.');
    } catch {
      setErrorMsg('Use the WhatsApp / Messenger / SMS buttons or copy the code above.');
    }
  };

  const handleCancelCode = async () => {
    setBusyAction('cancel');
    setErrorMsg(null);
    try {
      await pairChatManager.cancelPairingCode();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Could not cancel pairing code.');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePasteCode = async () => {
    setErrorMsg(null);
    try {
      const clip = await navigator.clipboard.readText();
      const match = clip.toUpperCase().match(/FC-[A-Z0-9]{4}-[A-Z0-9]{4}/);
      setPartnerCodeInput(match ? match[0] : clip.trim().toUpperCase());
    } catch {
      setErrorMsg('Clipboard read permission was denied. Paste the code into the input field.');
    }
  };

  const handleVerifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setNotice(null);
    setVerifiedPartner(null);
    setBusyAction('verify');
    try {
      const partner = await pairChatManager.verifyPartnerCode(partnerCodeInput);
      setVerifiedPartner(partner);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Code verification failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSendPairRequest = async () => {
    if (!verifiedPartner) return;
    setErrorMsg(null);
    setNotice(null);
    setBusyAction('request');
    try {
      await pairChatManager.submitPairRequest(verifiedPartner.code);
      setNotice(
        `Pairing request sent to ${verifiedPartner.fullName} (@${verifiedPartner.username}). Waiting for their approval.`
      );
      setVerifiedPartner(null);
      setPartnerCodeInput('');
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Failed to send pairing request.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRespondRequest = async (requestId: string, accept: boolean) => {
    setErrorMsg(null);
    setNotice(null);
    setBusyAction(requestId);
    const chosenTransport = requestAcceptTransport[requestId] || 'webrtc';
    try {
      await pairChatManager.respondToPairRequest(requestId, accept, chosenTransport);
      if (accept) {
        setNotice(t('finalVerificationTitle'));
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Could not process pairing response.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmVerification = async (
    sessionId: string,
    defaultTransport: 'bluetooth' | 'webrtc'
  ) => {
    setErrorMsg(null);
    setNotice(null);
    setBusyAction(sessionId);
    const mode = verifyTransport[sessionId] || defaultTransport;
    try {
      const updated = await pairChatManager.confirmSessionChallenge(sessionId, mode);
      onRefreshData();
      if (updated.pairingStatus === 'active') {
        setNotice(
          mode === 'bluetooth'
            ? 'Mutual verification succeeded. Connect Bluetooth GATT below to exchange E2E messages over Bluetooth only.'
            : 'Mutual verification succeeded. Establishing encrypted WebRTC P2P channel.'
        );
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Challenge verification failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleConnectBluetooth = async () => {
    setErrorMsg(null);
    setNotice(null);
    setBusyAction('bt-connect');
    try {
      const peer = await pairChatManager.connectBluetoothForPartner();
      onRefreshData();
      if (peer) {
        setNotice(`Bluetooth LE GATT connected: ${peer.deviceName}`);
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Bluetooth pairing cancelled or unsupported.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDisconnectSession = async (sessionId: string, peerUserId: string) => {
    setErrorMsg(null);
    setBusyAction(`disc-${sessionId}`);
    try {
      await pairChatManager.endPairSession(sessionId, peerUserId, 'Disconnected by user');
      onRefreshData();
      setNotice('Partner disconnected cleanly.');
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Failed to disconnect.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleReconnect = async (
    peerUserId: string,
    transportMode: 'bluetooth' | 'webrtc',
    activeSessionId?: string
  ) => {
    setErrorMsg(null);
    setNotice(null);
    setBusyAction(`reconn-${peerUserId}`);
    try {
      const msg = await pairChatManager.reconnectPartner(peerUserId, transportMode, activeSessionId);
      setNotice(msg);
      onRefreshData();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Reconnection failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleBluetoothOnly = async (contact: ContactRecord) => {
    const nextVal = !contact.bluetoothOnly;
    await setContactBluetoothOnly(account.id, contact.peerUserId, nextVal);
    onRefreshData();
    setNotice(
      nextVal
        ? `${contact.fullName} set to strict Bluetooth-Only mode (no internet fallback).`
        : `${contact.fullName} allows encrypted WebRTC P2P fallback when Bluetooth is unavailable.`
    );
  };

  const handleBlockUser = async (peerUserId: string, name: string) => {
    blockUser(account.id, peerUserId);
    peerTransport.disconnectPeer(peerUserId);
    const matching = activeSessions.find(
      (s) => s.peerAUserId === peerUserId || s.peerBUserId === peerUserId
    );
    if (matching) {
      await pairChatManager.endPairSession(matching.sessionId, peerUserId, 'Blocked by user');
    }
    setBlockedIds(listBlockedUserIds(account.id));
    onRefreshData();
    setNotice(`${name} has been blocked locally.`);
  };

  const handleUnblockUser = (peerUserId: string) => {
    unblockUser(account.id, peerUserId);
    setBlockedIds(listBlockedUserIds(account.id));
  };

  const handleRemoveContact = async (peerUserId: string) => {
    peerTransport.disconnectPeer(peerUserId);
    await removeContact(account.id, peerUserId);
    onRefreshData();
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportTarget) return;
    setErrorMsg(null);
    try {
      await pairChatManager.reportPartner(
        reportTarget.username,
        reportReason.trim() || 'Abusive or suspicious pairing attempt'
      );
      setReportTarget(null);
      setReportReason('');
      setNotice(t('reportSentNotice'));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to submit report.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Header & Platform Reality Note */}
      <section className="rounded-2xl border border-slate-200/80 bg-white/88 p-6 backdrop-blur-md dark:border-blue-500/20 dark:bg-[#0A1633]/82">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
              {t('pairChatTitle')}
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
              {t('pairChatSubtitle')}
            </p>
          </div>
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
            {pairState.wsConnected ? 'Live Signaling Ready' : 'Local / Reconnecting'} ·{' '}
            {caps.webBluetoothSupported ? 'Web Bluetooth Ready' : `${caps.browserName} (WebRTC)`}
          </div>
        </div>

        <p className="mt-3 rounded-xl border border-blue-200/70 bg-blue-50/70 px-4 py-2.5 text-xs text-blue-900 dark:border-blue-500/25 dark:bg-blue-950/35 dark:text-blue-200">
          {t('platformBluetoothNotice')}
        </p>
      </section>

      {errorMsg && (
        <div className="flex items-start justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="shrink-0">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {notice && (
        <div className="flex items-start justify-between gap-3 rounded-xl border border-cyan-200 bg-cyan-50 px-4 py-3 text-sm text-cyan-900 dark:border-cyan-800/60 dark:bg-cyan-950/40 dark:text-cyan-200">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="shrink-0">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {pairState.lastDeclinedNotice && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200">
          <span>
            {pairState.lastDeclinedNotice.byName} (@{pairState.lastDeclinedNotice.byUsername}) declined
            your pairing request.
          </span>
          <button
            type="button"
            onClick={() => pairChatManager.clearLastDeclinedNotice()}
            className="text-xs font-semibold underline whitespace-nowrap"
          >
            {t('close')}
          </button>
        </div>
      )}

      {/* FINAL MUTUAL PAIR VERIFICATION (if any session is verifying) */}
      {verifyingSessions.map((sess) => {
        const partner = getPartnerForSession(sess);
        const challenge = pairState.challenges[sess.sessionId];
        const selectedTransport = verifyTransport[sess.sessionId] || sess.transportMode;

        return (
          <section
            key={sess.sessionId}
            className="rounded-2xl border border-cyan-400/60 bg-gradient-to-br from-blue-600/10 via-white/95 to-cyan-500/10 p-6 backdrop-blur-md dark:border-cyan-400/40 dark:from-[#0E2457]/90 dark:via-[#0A1633]/90 dark:to-[#0A2540]/90"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="h-6 w-6 text-cyan-600 dark:text-cyan-400" />
                <div>
                  <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                    {t('finalVerificationTitle')}
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    {partner.name} (@{partner.username})
                  </p>
                </div>
              </div>
              <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {sess.code}
              </span>
            </div>

            {challenge && (
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-slate-200 bg-white/80 p-4 dark:border-blue-500/20 dark:bg-slate-900/60">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    {t('safetyCodeLabel')}
                  </p>
                  <p className="mt-1 font-mono text-2xl font-bold tracking-widest text-blue-700 dark:text-cyan-300 tabular-nums">
                    {challenge.safetyCode}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white/80 p-4 dark:border-blue-500/20 dark:bg-slate-900/60">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    {t('verificationPhraseLabel')}
                  </p>
                  <p className="mt-1 font-mono text-lg font-bold tracking-wider text-slate-900 dark:text-white">
                    {challenge.verificationPhrase}
                  </p>
                </div>
              </div>
            )}

            <div className="mt-4 space-y-2">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                {t('transportChoiceLabel')}
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() =>
                    setVerifyTransport((prev) => ({ ...prev, [sess.sessionId]: 'webrtc' }))
                  }
                  className={`flex min-h-[44px] items-center gap-2 rounded-xl border px-3.5 py-2 text-left text-xs font-semibold transition-colors ${
                    selectedTransport === 'webrtc'
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                  }`}
                >
                  <Wifi className="h-4 w-4 shrink-0" />
                  <span>{t('transportWebRtcOption')}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setVerifyTransport((prev) => ({ ...prev, [sess.sessionId]: 'bluetooth' }))
                  }
                  className={`flex min-h-[44px] items-center gap-2 rounded-xl border px-3.5 py-2 text-left text-xs font-semibold transition-colors ${
                    selectedTransport === 'bluetooth'
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                  }`}
                >
                  <Bluetooth className="h-4 w-4 shrink-0" />
                  <span>{t('transportBluetoothOption')}</span>
                </button>
              </div>
              {selectedTransport === 'bluetooth' && (
                <p className="text-xs text-amber-700 dark:text-amber-300">
                  {t('bluetoothOnlyStrictNote')}
                  {!caps.webBluetoothSupported && ` (${caps.webBluetoothReason})`}
                </p>
              )}
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-3">
              {!partner.myConfirmed ? (
                <button
                  type="button"
                  disabled={busyAction === sess.sessionId}
                  onClick={() =>
                    void handleConfirmVerification(sess.sessionId, sess.transportMode)
                  }
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  <span>{t('verifyAndConnectBtn')}</span>
                </button>
              ) : (
                <span className="inline-flex min-h-[44px] items-center gap-2 text-sm font-medium text-cyan-700 dark:text-cyan-300">
                  <Check className="h-4 w-4" />
                  <span>{t('waitingPartnerConfirm')}</span>
                </span>
              )}

              <button
                type="button"
                onClick={() => void handleDisconnectSession(sess.sessionId, partner.userId)}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <X className="h-4 w-4" />
                <span>{t('cancel')}</span>
              </button>
            </div>
          </section>
        );
      })}

      {/* PENDING INCOMING PAIR REQUESTS */}
      {pairState.pendingRequests.length > 0 && (
        <section className="rounded-2xl border border-blue-300 bg-blue-50/80 p-5 dark:border-blue-500/40 dark:bg-blue-950/35">
          <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
            {t('pendingPairRequestsTitle')}
          </h3>
          <div className="mt-3 space-y-3">
            {pairState.pendingRequests.map((req) => {
              const mode = requestAcceptTransport[req.requestId] || 'webrtc';
              return (
                <div
                  key={req.requestId}
                  className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-blue-500/20 dark:bg-slate-900/90"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-medium text-blue-600 dark:text-cyan-400">
                        {t('incomingPairPrompt')}
                      </p>
                      <p className="mt-0.5 text-sm font-bold text-slate-900 dark:text-white">
                        {req.fromName} (@{req.fromUsername})
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {req.fromDeviceLabel} · Code {req.code}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        value={mode}
                        onChange={(e) =>
                          setRequestAcceptTransport((prev) => ({
                            ...prev,
                            [req.requestId]:
                              e.target.value === 'bluetooth' ? 'bluetooth' : 'webrtc',
                          }))
                        }
                        className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                      >
                        <option value="webrtc">WebRTC Encrypted P2P</option>
                        <option value="bluetooth">Bluetooth-Only GATT</option>
                      </select>
                      <button
                        type="button"
                        disabled={busyAction === req.requestId}
                        onClick={() => void handleRespondRequest(req.requestId, true)}
                        className="min-h-[44px] rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
                      >
                        {t('accept')}
                      </button>
                      <button
                        type="button"
                        disabled={busyAction === req.requestId}
                        onClick={() => void handleRespondRequest(req.requestId, false)}
                        className="min-h-[44px] rounded-xl border border-slate-300 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        {t('decline')}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* MAIN TWO OPTIONS: 1. GENERATE CODE | 2. ENTER PARTNER'S CODE */}
      <section className="rounded-2xl border border-slate-200/80 bg-white/88 p-6 backdrop-blur-md dark:border-blue-500/20 dark:bg-[#0A1633]/82">
        <div className="grid gap-2 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => setActiveModeTab('generate')}
            className={`flex min-h-[48px] items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition-colors whitespace-nowrap ${
              activeModeTab === 'generate'
                ? 'bg-blue-600 text-white'
                : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
            }`}
          >
            <KeyRound className="h-4 w-4" />
            <span>1. {t('generateMyCodeTab')}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveModeTab('enter')}
            className={`flex min-h-[48px] items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition-colors whitespace-nowrap ${
              activeModeTab === 'enter'
                ? 'bg-blue-600 text-white'
                : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
            }`}
          >
            <UserPlus className="h-4 w-4" />
            <span>2. {t('enterPartnerCodeTab')}</span>
          </button>
        </div>

        {/* Option 1: Generate My Pairing Code */}
        {activeModeTab === 'generate' && (
          <div className="mt-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  {t('ttlLabel')}:
                </label>
                <select
                  value={ttlMinutes}
                  onChange={(e) => setTtlMinutes(Number(e.target.value))}
                  className="min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  <option value={5}>5 min</option>
                  <option value={10}>10 min</option>
                  <option value={15}>15 min</option>
                  <option value={30}>30 min</option>
                </select>
              </div>

              <button
                type="button"
                disabled={busyAction === 'generate'}
                onClick={() => void handleGenerateCode()}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-blue-600 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw className="h-4 w-4" />
                <span>{activeCode ? t('refreshCodeBtn') : t('generateCodeBtn')}</span>
              </button>
            </div>

            {activeCode && activeRemainingSec > 0 && (
              <div className="rounded-2xl border border-blue-300/60 bg-gradient-to-br from-[#0A1633] via-[#0E2457] to-[#0A1D42] p-6 text-center text-white">
                <p className="text-xs font-semibold tracking-[0.2em] text-cyan-300">
                  {t('pairCodeHeader')}
                </p>
                <p className="mt-3 font-mono text-3xl font-bold tracking-[0.14em] text-white sm:text-4xl tabular-nums">
                  {activeCode.code}
                </p>
                <p className="mt-2 font-mono text-xs text-cyan-200 tabular-nums">
                  {t('expiresIn')}: {formatCountdown(activeRemainingSec)} · Single-Use
                </p>

                <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => void handleCopyCode()}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-white/15 px-4 py-2 text-xs font-semibold text-white hover:bg-white/25 whitespace-nowrap"
                  >
                    {copiedCode ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                    <span>{copiedCode ? t('copiedCode') : t('copyCodeBtn')}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleNativeShare()}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 whitespace-nowrap"
                  >
                    <Share2 className="h-4 w-4" />
                    <span>{t('shareCodeBtn')}</span>
                  </button>

                  <button
                    type="button"
                    disabled={busyAction === 'generate'}
                    onClick={() => void handleGenerateCode()}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-white/15 px-4 py-2 text-xs font-semibold text-white hover:bg-white/25 whitespace-nowrap"
                  >
                    <RefreshCw className="h-4 w-4" />
                    <span>{t('refreshCodeBtn')}</span>
                  </button>

                  <button
                    type="button"
                    disabled={busyAction === 'cancel'}
                    onClick={() => void handleCancelCode()}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-red-400/50 bg-red-500/20 px-4 py-2 text-xs font-semibold text-red-100 hover:bg-red-500/35 whitespace-nowrap"
                  >
                    <X className="h-4 w-4" />
                    <span>{t('cancelCodeBtn')}</span>
                  </button>
                </div>

                {/* External Share Channels (no window.open — declarative external anchors) */}
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2 border-t border-white/15 pt-4 text-xs">
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(shareInviteText)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-emerald-600/90 px-3.5 py-1.5 font-semibold text-white hover:bg-emerald-500 whitespace-nowrap"
                  >
                    <span>{t('shareWhatsApp')}</span>
                  </a>
                  <a
                    href={`https://www.messenger.com/t/?link=${encodeURIComponent(
                      window.location.origin
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => {
                      void navigator.clipboard?.writeText(shareInviteText);
                      setNotice('Invite message copied for Messenger paste.');
                    }}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-blue-500/90 px-3.5 py-1.5 font-semibold text-white hover:bg-blue-400 whitespace-nowrap"
                  >
                    <span>{t('shareMessenger')}</span>
                  </a>
                  <a
                    href={`sms:?&body=${encodeURIComponent(shareInviteText)}`}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-slate-700 px-3.5 py-1.5 font-semibold text-white hover:bg-slate-600 whitespace-nowrap"
                  >
                    <span>{t('shareSms')}</span>
                  </a>
                </div>
                <p className="mt-3 text-[11px] text-slate-300">{t('shareInviteNote')}</p>
              </div>
            )}
          </div>
        )}

        {/* Option 2: Enter Partner's Pairing Code */}
        {activeModeTab === 'enter' && (
          <div className="mt-6 space-y-4">
            <form onSubmit={(e) => void handleVerifyCode(e)} className="space-y-3">
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200">
                {t('enterCodePrompt')}
              </label>
              <div className="flex flex-col gap-2.5 sm:flex-row">
                <input
                  type="text"
                  value={partnerCodeInput}
                  onChange={(e) => setPartnerCodeInput(e.target.value.toUpperCase())}
                  placeholder="FC-8K29-MP47"
                  required
                  className="min-h-[46px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-4 font-mono text-base font-bold tracking-wider text-slate-900 uppercase outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
                <button
                  type="button"
                  onClick={() => void handlePasteCode()}
                  className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-slate-200 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <ClipboardPaste className="h-4 w-4" />
                  <span>{t('pasteCodeBtn')}</span>
                </button>
                <button
                  type="submit"
                  disabled={busyAction === 'verify' || !partnerCodeInput.trim()}
                  className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
                >
                  <ShieldCheck className="h-4 w-4" />
                  <span>{t('verifyCodeBtn')}</span>
                </button>
              </div>
            </form>

            {verifiedPartner && (
              <div className="rounded-xl border border-cyan-300 bg-cyan-50/70 p-4 dark:border-cyan-500/40 dark:bg-cyan-950/30">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-xs font-semibold text-cyan-700 dark:text-cyan-300">
                      {t('verifiedPartnerFound')}
                    </p>
                    <p className="mt-0.5 text-base font-bold text-slate-900 dark:text-white">
                      {verifiedPartner.fullName} (@{verifiedPartner.username})
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      {verifiedPartner.deviceLabel} ·{' '}
                      {verifiedPartner.ownerOnline ? 'Online & Ready' : 'Not currently live on WS'}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busyAction === 'request'}
                    onClick={() => void handleSendPairRequest()}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-blue-600 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
                  >
                    <UserCheck className="h-4 w-4" />
                    <span>{t('sendPairRequestBtn')}</span>
                  </button>
                </div>
              </div>
            )}

            {pairState.outgoingRequests.length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
                {t('outgoingPairPending')} ({pairState.outgoingRequests[0].toName} @
                {pairState.outgoingRequests[0].toUsername})
              </div>
            )}
          </div>
        )}
      </section>

      {/* MY ACTIVE CONNECTIONS & BLUETOOTH HARDWARE LINKING */}
      <section className="rounded-2xl border border-slate-200/80 bg-white/88 p-6 backdrop-blur-md dark:border-blue-500/20 dark:bg-[#0A1633]/82">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="flex items-center gap-2 font-display text-base font-bold text-slate-900 dark:text-white">
            <Link2 className="h-4 w-4 text-blue-600 dark:text-cyan-400" />
            <span>{t('activeConnectionsTitle')}</span>
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              ({activeSessions.length})
            </span>
          </h3>

          {caps.webBluetoothSupported && (
            <button
              type="button"
              disabled={busyAction === 'bt-connect'}
              onClick={() => void handleConnectBluetooth()}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100 dark:border-blue-500/30 dark:bg-blue-950/40 dark:text-blue-300 whitespace-nowrap"
            >
              <Bluetooth className="h-4 w-4" />
              <span>{t('connectBluetoothBtn')}</span>
            </button>
          )}
        </div>

        {activeSessions.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">
            No active verified Pair Chat sessions yet. Generate a code or enter your partner’s code
            above.
          </p>
        ) : (
          <div className="mt-4 space-y-3">
            {activeSessions.map((sess) => {
              const partner = getPartnerForSession(sess);
              const contact = contacts.find((c) => c.peerUserId === partner.userId);
              const challenge = pairState.challenges[sess.sessionId];
              const isLiveConnected = peers.some(
                (p) =>
                  p.peerUserId === partner.userId &&
                  p.connected &&
                  (!contact?.bluetoothOnly || p.transport === 'bluetooth')
              );

              return (
                <div
                  key={sess.sessionId}
                  className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-blue-500/20 dark:bg-slate-900/70"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className="text-sm font-bold text-slate-900 dark:text-white">
                        {partner.name} (@{partner.username})
                      </p>
                      <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                        {sess.transportMode === 'bluetooth'
                          ? 'Bluetooth-Only Mode'
                          : 'WebRTC E2E P2P'}{' '}
                        · {isLiveConnected ? 'Transport Live' : sess.technicalStatus}
                        {challenge ? ` · Safety ${challenge.safetyCode}` : ''}
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenChat(partner.userId)}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
                      >
                        <MessageSquare className="h-4 w-4" />
                        <span>{t('openPrivateChatBtn')}</span>
                      </button>

                      <button
                        type="button"
                        disabled={busyAction === `reconn-${partner.userId}`}
                        onClick={() =>
                          void handleReconnect(
                            partner.userId,
                            contact?.bluetoothOnly ? 'bluetooth' : sess.transportMode,
                            sess.sessionId
                          )
                        }
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        <span>{t('reconnect')}</span>
                      </button>

                      <button
                        type="button"
                        disabled={busyAction === `disc-${sess.sessionId}`}
                        onClick={() =>
                          void handleDisconnectSession(sess.sessionId, partner.userId)
                        }
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-red-200 px-3.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 dark:border-red-900/50 dark:text-red-300 dark:hover:bg-red-950/30 whitespace-nowrap"
                      >
                        <X className="h-3.5 w-3.5" />
                        <span>{t('disconnectPartnerBtn')}</span>
                      </button>
                    </div>
                  </div>

                  {contact && (
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={!!contact.bluetoothOnly}
                        onChange={() => void handleToggleBluetoothOnly(contact)}
                        className="h-4 w-4 rounded accent-blue-600"
                      />
                      <span>{t('bluetoothOnlyToggleLabel')}</span>
                    </label>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* MY PAIRED CONTACTS & CONNECTION MANAGEMENT */}
      <section className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200/80 bg-white/88 p-6 backdrop-blur-md dark:border-blue-500/20 dark:bg-[#0A1633]/82">
          <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
            {t('myPairedContactsTitle')} ({contacts.length})
          </h3>
          {contacts.length === 0 ? (
            <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">{t('noContacts')}</p>
          ) : (
            <div className="mt-3 space-y-3">
              {contacts.map((c) => {
                const blocked = isUserBlocked(account.id, c.peerUserId);
                return (
                  <div
                    key={c.id}
                    className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-blue-500/20 dark:bg-slate-900/70"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-slate-900 dark:text-white">
                          {c.fullName}
                        </p>
                        <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                          @{c.username} · {c.bluetoothOnly ? 'Bluetooth-Only' : c.preferredTransport}
                          {blocked ? ' · Blocked' : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenChat(c.peerUserId)}
                        className="min-h-[40px] rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
                      >
                        {t('openChat')}
                      </button>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setReportTarget({ username: c.username, name: c.fullName })
                        }
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        <Flag className="h-3 w-3" />
                        <span>{t('reportUserBtn')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleBlockUser(c.peerUserId, c.fullName)}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-amber-200 px-2.5 text-xs font-medium text-amber-700 hover:bg-amber-50 dark:border-amber-900/50 dark:text-amber-300 dark:hover:bg-amber-950/30 whitespace-nowrap"
                      >
                        <Ban className="h-3 w-3" />
                        <span>{t('blockUserBtn')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRemoveContact(c.peerUserId)}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-red-200 px-2.5 text-xs font-medium text-red-700 hover:bg-red-50 dark:border-red-900/50 dark:text-red-300 dark:hover:bg-red-950/30 whitespace-nowrap"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>{t('removeContact')}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {blockedIds.length > 0 && (
            <div className="mt-5 border-t border-slate-200 pt-4 dark:border-slate-800">
              <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                {t('blockedUsersTitle')} ({blockedIds.length})
              </p>
              <div className="mt-2 space-y-1.5">
                {blockedIds.map((uid) => (
                  <div
                    key={uid}
                    className="flex items-center justify-between rounded-lg bg-slate-100 px-3 py-2 text-xs dark:bg-slate-900"
                  >
                    <span className="font-mono truncate">{uid}</span>
                    <button
                      type="button"
                      onClick={() => handleUnblockUser(uid)}
                      className="font-semibold text-blue-600 hover:underline dark:text-cyan-400"
                    >
                      {t('unblockUserBtn')}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* PAIRING HISTORY */}
        <div className="rounded-2xl border border-slate-200/80 bg-white/88 p-6 backdrop-blur-md dark:border-blue-500/20 dark:bg-[#0A1633]/82">
          <h3 className="flex items-center gap-2 font-display text-base font-bold text-slate-900 dark:text-white">
            <History className="h-4 w-4 text-blue-600 dark:text-cyan-400" />
            <span>{t('pairingHistoryTitle')}</span>
          </h3>
          {pairState.history.length === 0 ? (
            <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
              No previous Pair Chat connections recorded yet.
            </p>
          ) : (
            <div className="mt-3 space-y-2.5 max-h-[380px] overflow-y-auto">
              {pairState.history.map((h) => (
                <div
                  key={h.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-blue-500/20 dark:bg-slate-900/70"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                      {h.peerName} (@{h.peerUsername})
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {h.transportMode.toUpperCase()} · {h.status} ·{' '}
                      {new Date(h.startedAt).toLocaleString()}
                      {h.endedAt ? ` → ${new Date(h.endedAt).toLocaleTimeString()}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        void handleReconnect(h.peerUserId, h.transportMode, h.sessionId)
                      }
                      className="min-h-[36px] rounded-lg border border-slate-200 px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      {t('reconnect')}
                    </button>
                    <button
                      type="button"
                      onClick={() => pairChatManager.deleteHistoryEntry(h.id)}
                      className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* REPORT USER MODAL */}
      {reportTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
          onClick={() => setReportTarget(null)}
        >
          <form
            onSubmit={(e) => void handleSubmitReport(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 dark:border-blue-500/30 dark:bg-[#0A1633]"
          >
            <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400">
              <ShieldAlert className="h-5 w-5" />
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                {t('reportUserBtn')}: {reportTarget.name} (@{reportTarget.username})
              </h3>
            </div>
            <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">
              Only the reported username and your short reason are submitted. Private chat history,
              voice notes, photos, videos, and files are never included.
            </p>
            <textarea
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              rows={3}
              required
              placeholder={t('reportReasonPlaceholder')}
              className="mt-3 w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReportTarget(null)}
                className="min-h-[44px] rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200"
              >
                {t('cancel')}
              </button>
              <button
                type="submit"
                className="min-h-[44px] rounded-xl bg-amber-600 px-4 text-sm font-semibold text-white hover:bg-amber-700"
              >
                {t('submitReportBtn')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
