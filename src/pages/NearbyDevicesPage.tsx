import React, { useState } from 'react';
import {
  Bluetooth,
  Check,
  Copy,
  Link2,
  RefreshCw,
  ShieldAlert,
  UserPlus,
  X,
} from 'lucide-react';
import { peerTransport } from '../messaging/peerTransport';
import { useI18n } from '../services/i18n';
import { getPlatformCapabilities } from '../services/platform';
import type { DiscoveredPeer, PairingRequest } from '../types';

interface NearbyDevicesPageProps {
  peers: DiscoveredPeer[];
  pendingRequests: PairingRequest[];
  onRefresh: () => void;
  onOpenChat: (peerUserId: string) => void;
}

export const NearbyDevicesPage: React.FC<NearbyDevicesPageProps> = ({
  peers,
  pendingRequests,
  onRefresh,
  onOpenChat,
}) => {
  const { t } = useI18n();
  const cap = getPlatformCapabilities();

  const [sentRequestPeerIds, setSentRequestPeerIds] = useState<string[]>([]);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [busy, setBusy] = useState(false);

  // Serverless WebRTC Manual Offer/Answer state
  const [rtcMode, setRtcMode] = useState<'none' | 'create' | 'accept'>('none');
  const [rtcSessionId, setRtcSessionId] = useState('');
  const [offerCodeOut, setOfferCodeOut] = useState('');
  const [answerCodeIn, setAnswerCodeIn] = useState('');
  const [offerCodeIn, setOfferCodeIn] = useState('');
  const [answerCodeOut, setAnswerCodeOut] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);

  const handleScanNearby = () => {
    setErrorMsg('');
    peerTransport.broadcastDiscoveryPing();
    setStatusMsg('Discovery ping sent across active local peer channels.');
    onRefresh();
  };

  const handleBluetoothPair = async () => {
    setErrorMsg('');
    setStatusMsg('');
    setBusy(true);
    try {
      const peer = await peerTransport.connectBluetoothPeer();
      if (peer) {
        setStatusMsg(`Connected to Bluetooth GATT node: ${peer.deviceName}`);
        onRefresh();
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Bluetooth pairing cancelled or unavailable.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSendConnect = async (peer: DiscoveredPeer) => {
    setErrorMsg('');
    await peerTransport.sendPairingRequest(peer);
    setSentRequestPeerIds((prev) => (prev.includes(peer.peerUserId) ? prev : [...prev, peer.peerUserId]));
    setStatusMsg(`${t('requestSent')} → ${peer.fullName}`);
  };

  const handleRespond = async (requestId: string, accept: boolean) => {
    setErrorMsg('');
    await peerTransport.respondToPairingRequest(requestId, accept);
    onRefresh();
  };

  const handleCreateOffer = async () => {
    setErrorMsg('');
    setBusy(true);
    try {
      const { sessionId, offerCode } = await peerTransport.createWebRTCOffer();
      setRtcSessionId(sessionId);
      setOfferCodeOut(offerCode);
      setRtcMode('create');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to create WebRTC offer.');
    } finally {
      setBusy(false);
    }
  };

  const handleAcceptOffer = async () => {
    setErrorMsg('');
    setBusy(true);
    try {
      const { answerCode } = await peerTransport.acceptWebRTCOffer(offerCodeIn);
      setAnswerCodeOut(answerCode);
      setStatusMsg('Answer code generated. Share it back with the initiating device.');
    } catch {
      setErrorMsg('Invalid pairing offer code.');
    } finally {
      setBusy(false);
    }
  };

  const handleFinalizeAnswer = async () => {
    setErrorMsg('');
    setBusy(true);
    try {
      await peerTransport.finalizeWebRTCAnswer(rtcSessionId, answerCodeIn);
      setStatusMsg('WebRTC peer channel connecting...');
      setRtcMode('none');
      setOfferCodeOut('');
      setAnswerCodeIn('');
      onRefresh();
    } catch {
      setErrorMsg('Invalid pairing answer code.');
    } finally {
      setBusy(false);
    }
  };

  const copyText = async (txt: string) => {
    try {
      await navigator.clipboard.writeText(txt);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // Ignore
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            {t('nearbyTitle')}
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {t('nearbySubtitle')}
          </p>
        </div>

        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={handleScanNearby}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
          >
            <RefreshCw className="h-4 w-4" />
            <span>{t('startScan')}</span>
          </button>

          <button
            type="button"
            disabled={!cap.webBluetoothSupported || busy}
            onClick={() => void handleBluetoothPair()}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Bluetooth className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            <span>{t('scanBluetooth')}</span>
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs font-medium text-blue-800 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-200">
          {statusMsg}
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          {errorMsg}
        </div>
      )}

      {/* Honest Platform Capability Notice when Web Bluetooth is unsupported */}
      {!cap.webBluetoothSupported && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-900/60 dark:bg-amber-950/30">
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-700 dark:text-amber-400" />
            <div>
              <h3 className="text-sm font-semibold text-amber-900 dark:text-amber-200">
                {t('bluetoothUnsupportedTitle')} ({cap.browserName})
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-amber-800 dark:text-amber-300">
                {cap.webBluetoothReason}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Incoming Pairing Requests */}
      {pendingRequests.length > 0 && (
        <section className="rounded-2xl border border-blue-200 bg-blue-50/70 p-5 dark:border-blue-900/60 dark:bg-blue-950/30">
          <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
            {t('incomingRequestsTitle')}
          </h3>
          <div className="mt-3 space-y-3">
            {pendingRequests.map((req) => (
              <div
                key={req.id}
                className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    {req.fromName} {t('wantsToConnect')}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    @{req.fromUsername} · {req.fromDeviceName} · {req.transport.toUpperCase()}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void handleRespond(req.id, true)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-blue-600 px-5 py-2 text-xs font-bold text-white hover:bg-blue-700"
                  >
                    <Check className="h-4 w-4" />
                    <span>{t('accept')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRespond(req.id, false)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    <X className="h-4 w-4" />
                    <span>{t('decline')}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Discovered FreeConnect Peers */}
      <section className="rounded-2xl border border-slate-200/80 bg-white/88 p-5 backdrop-blur-md dark:border-blue-500/20 dark:bg-[#0A1633]/82">
        <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
          {t('homeActivePeers')} ({peers.length})
        </h3>
        {peers.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">
            {t('noPeersFound')}
          </p>
        ) : (
          <div className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
            {peers.map((peer) => {
              const requested = sentRequestPeerIds.includes(peer.peerUserId);
              return (
                <div
                  key={peer.peerId}
                  className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      {peer.fullName}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      @{peer.username} · {peer.deviceName} · {peer.signalNote || peer.transport}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleSendConnect(peer)}
                      disabled={requested}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                    >
                      <UserPlus className="h-4 w-4" />
                      <span>{requested ? t('requestSent') : t('sendConnectRequest')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenChat(peer.peerUserId)}
                      className="min-h-[44px] rounded-xl border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      {t('openChat')}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Serverless WebRTC Direct Cross-Device Pairing */}
      <section className="rounded-2xl border border-slate-200/80 bg-white/88 p-5 backdrop-blur-md dark:border-blue-500/20 dark:bg-[#0A1633]/82">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="flex items-center gap-2 font-display text-base font-bold text-slate-900 dark:text-white">
              <Link2 className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              <span>{t('webrtcPairingTitle')}</span>
            </h3>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              {t('webrtcPairingDesc')}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleCreateOffer()}
              className="min-h-[44px] rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-700"
            >
              {t('createPairingOffer')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setRtcMode(rtcMode === 'accept' ? 'none' : 'accept');
                setAnswerCodeOut('');
              }}
              className="min-h-[44px] rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              {t('acceptPairingOffer')}
            </button>
          </div>
        </div>

        {rtcMode === 'create' && offerCodeOut && (
          <div className="mt-4 space-y-3 border-t border-slate-100 pt-4 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                1. Share this Offer Code with the second device:
              </span>
              <button
                type="button"
                onClick={() => void copyText(offerCodeOut)}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400"
              >
                <Copy className="h-3.5 w-3.5" />
                <span>{copiedCode ? t('keyCopied') : t('copyKey')}</span>
              </button>
            </div>
            <textarea
              readOnly
              value={offerCodeOut}
              rows={3}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                2. {t('pasteAnswerPrompt')}
              </label>
              <textarea
                value={answerCodeIn}
                onChange={(e) => setAnswerCodeIn(e.target.value)}
                rows={3}
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>
            <button
              type="button"
              disabled={!answerCodeIn.trim() || busy}
              onClick={() => void handleFinalizeAnswer()}
              className="min-h-[44px] rounded-xl bg-blue-600 px-5 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {t('connectNow')}
            </button>
          </div>
        )}

        {rtcMode === 'accept' && (
          <div className="mt-4 space-y-3 border-t border-slate-100 pt-4 dark:border-slate-800">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                1. {t('pasteOfferPrompt')}
              </label>
              <textarea
                value={offerCodeIn}
                onChange={(e) => setOfferCodeIn(e.target.value)}
                rows={3}
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>
            <button
              type="button"
              disabled={!offerCodeIn.trim() || busy}
              onClick={() => void handleAcceptOffer()}
              className="min-h-[44px] rounded-xl bg-blue-600 px-5 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {t('generateAnswer')}
            </button>

            {answerCodeOut && (
              <div className="space-y-2 pt-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    2. Send this Answer Code back:
                  </span>
                  <button
                    type="button"
                    onClick={() => void copyText(answerCodeOut)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    <span>{copiedCode ? t('keyCopied') : t('copyKey')}</span>
                  </button>
                </div>
                <textarea
                  readOnly
                  value={answerCodeOut}
                  rows={3}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
