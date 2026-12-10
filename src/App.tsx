import { useCallback, useEffect, useState } from 'react';
import { getActiveSessionAccount, logoutCurrentSession } from './account/accountStore';
import { AppLockOverlay } from './components/AppLockOverlay';
import { AppShell, type NavTab } from './components/AppShell';
import { listContacts } from './contacts/contactStore';
import { listEmergencyAlerts } from './emergency/emergencyStore';
import { listAllUserMessages } from './messaging/messageStore';
import { peerTransport } from './messaging/peerTransport';
import { AdminPage } from './pages/AdminPage';
import { ChatsPage } from './pages/ChatsPage';
import { ContactsPage } from './pages/ContactsPage';
import { EmergencyPage } from './pages/EmergencyPage';
import { FileManagerPage } from './pages/FileManagerPage';
import { HomePage } from './pages/HomePage';
import { LoginPage } from './pages/LoginPage';
import { NearbyDevicesPage } from './pages/NearbyDevicesPage';
import { PairChatPage } from './pages/PairChatPage';
import { RegisterPage } from './pages/RegisterPage';
import { SettingsPage } from './pages/SettingsPage';
import { WelcomePage } from './pages/WelcomePage';
import { pairChatManager } from './pairchat/pairChatStore';
import { listActiveRelayPackets } from './relay/relayEngine';
import { I18nProvider, useI18n } from './services/i18n';
import { ThemeProvider, useTheme } from './services/theme';
import {
  getUserSettings,
  saveUserSettings,
} from './settings/settingsStore';
import { cloudSyncManager } from './sync/cloudSnapshotSync';
import type {
  ContactRecord,
  DiscoveredPeer,
  EmergencyAlert,
  PairingRequest,
  RelayPacket,
  TransferProgress,
  UserAccount,
  UserSettings,
} from './types';

type AuthScreen = 'welcome' | 'register' | 'login';

function FreeConnectRoot() {
  const { setLanguage } = useI18n();
  const { setTheme } = useTheme();
  const [booting, setBooting] = useState(true);
  const [authScreen, setAuthScreen] = useState<AuthScreen>('welcome');
  const [prefillIdentifier, setPrefillIdentifier] = useState('');

  const [account, setAccount] = useState<UserAccount | null>(null);
  const [settings, setSettings] = useState<UserSettings | null>(null);
  const [isAppLocked, setIsAppLocked] = useState(false);

  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [selectedPeerUserId, setSelectedPeerUserId] = useState<string | null>(null);

  const [peers, setPeers] = useState<DiscoveredPeer[]>([]);
  const [pendingRequests, setPendingRequests] = useState<PairingRequest[]>([]);
  const [contacts, setContacts] = useState<ContactRecord[]>([]);
  const [queuedCount, setQueuedCount] = useState(0);
  const [alerts, setAlerts] = useState<EmergencyAlert[]>([]);
  const [relayPackets, setRelayPackets] = useState<RelayPacket[]>([]);
  const [activeTransfers, setActiveTransfers] = useState<Record<string, TransferProgress>>({});
  const [messageRefreshTick, setMessageRefreshTick] = useState(0);
  const [fileRefreshTick, setFileRefreshTick] = useState(0);
  const [pairChatPendingCount, setPairChatPendingCount] = useState(0);

  const refreshDataForAccount = useCallback(async (acc: UserAccount) => {
    const [contactList, allMsgs, emergencyList, relayList] = await Promise.all([
      listContacts(acc.id),
      listAllUserMessages(acc.id),
      listEmergencyAlerts(acc.id),
      listActiveRelayPackets(acc.id),
    ]);
    setContacts(contactList);
    setQueuedCount(
      allMsgs.filter((m) => m.senderUserId === acc.id && m.status === 'queued').length
    );
    setAlerts(emergencyList);
    setRelayPackets(relayList);
    setPeers(peerTransport.getDiscoveredPeers());
    setPendingRequests(peerTransport.getPendingRequests());
  }, []);

  // Boot session check
  useEffect(() => {
    void (async () => {
      try {
        const active = await getActiveSessionAccount();
        if (active) {
          const userSettings = await getUserSettings(active.account.id);
          setTheme(userSettings.theme);
          setLanguage(userSettings.language);
          if (userSettings.reduceAnimations || userSettings.batterySaving) {
            document.documentElement.classList.add('reduce-motion');
          }
          setAccount(active.account);
          setSettings(userSettings);
          setIsAppLocked(userSettings.appLock.enabled);
          peerTransport.start(active.account, userSettings.relayEnabled);
          void pairChatManager.start(active.account);
          await refreshDataForAccount(active.account);
        }
      } finally {
        setBooting(false);
      }
    })();

    return () => {
      pairChatManager.stop();
      peerTransport.stop();
    };
  }, [refreshDataForAccount, setLanguage, setTheme]);

  // Subscribe to P2P transport events
  useEffect(() => {
    if (!account) return;
    const unsub = peerTransport.subscribe({
      onPeersUpdated: () => {
        setPeers(peerTransport.getDiscoveredPeers());
      },
      onPairingRequest: () => {
        setPendingRequests(peerTransport.getPendingRequests());
      },
      onPairingResolved: () => {
        setPendingRequests(peerTransport.getPendingRequests());
        void refreshDataForAccount(account);
      },
      onMessageReceived: () => {
        setMessageRefreshTick((n) => n + 1);
        setFileRefreshTick((n) => n + 1);
        void refreshDataForAccount(account);
      },
      onMessageStatusChanged: () => {
        setMessageRefreshTick((n) => n + 1);
        void refreshDataForAccount(account);
      },
      onTransferProgress: (prog) => {
        setActiveTransfers((prev) => {
          const next = { ...prev };
          if (prog.status === 'completed' || prog.status === 'failed') {
            delete next[prog.transferId];
          } else {
            next[prog.transferId] = prog;
          }
          return next;
        });
        if (prog.status === 'completed') {
          setFileRefreshTick((n) => n + 1);
        }
      },
      onEmergencyReceived: () => {
        void refreshDataForAccount(account);
      },
      onRelayUpdated: () => {
        void refreshDataForAccount(account);
      },
    });
    return unsub;
  }, [account, refreshDataForAccount]);

  // Subscribe to Pair Chat pending requests & verified sessions
  useEffect(() => {
    if (!account) return;
    let prevActiveCount = pairChatManager
      .getState()
      .sessions.filter((s) => s.pairingStatus === 'active').length;
    const unsub = pairChatManager.subscribe((st) => {
      const verifyingCount = st.sessions.filter((s) => s.pairingStatus === 'verifying').length;
      setPairChatPendingCount(st.pendingRequests.length + verifyingCount);
      const nextActiveCount = st.sessions.filter((s) => s.pairingStatus === 'active').length;
      if (nextActiveCount !== prevActiveCount) {
        prevActiveCount = nextActiveCount;
        void refreshDataForAccount(account);
      }
    });
    return unsub;
  }, [account, refreshDataForAccount]);

  // Auto-lock timer
  useEffect(() => {
    if (!account || !settings?.appLock.enabled) return;
    const timeoutMs = settings.appLock.autoLockMs;
    if (timeoutMs === -1) return;

    let timer: number | undefined;

    const resetTimer = () => {
      if (timer) clearTimeout(timer);
      if (timeoutMs > 0) {
        timer = window.setTimeout(() => setIsAppLocked(true), timeoutMs);
      }
    };

    const handleVisibility = () => {
      if (document.hidden && timeoutMs === 0) {
        setIsAppLocked(true);
      }
    };

    resetTimer();
    window.addEventListener('pointerdown', resetTimer);
    window.addEventListener('keydown', resetTimer);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener('pointerdown', resetTimer);
      window.removeEventListener('keydown', resetTimer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [account, settings]);

  const handleLoggedIn = async (acc: UserAccount) => {
    const userSettings = await getUserSettings(acc.id);
    setTheme(userSettings.theme);
    setLanguage(userSettings.language);
    if (userSettings.reduceAnimations || userSettings.batterySaving) {
      document.documentElement.classList.add('reduce-motion');
    } else {
      document.documentElement.classList.remove('reduce-motion');
    }
    setAccount(acc);
    setSettings(userSettings);
    setIsAppLocked(userSettings.appLock.enabled);
    setActiveTab('home');
    peerTransport.start(acc, userSettings.relayEnabled);
    void pairChatManager.start(acc);
    await refreshDataForAccount(acc);
  };

  const handleLogout = async () => {
    cloudSyncManager.disconnectVault();
    pairChatManager.stop();
    peerTransport.stop();
    await logoutCurrentSession();
    setAccount(null);
    setSettings(null);
    setIsAppLocked(false);
    setSelectedPeerUserId(null);
    setAuthScreen('login');
  };

  const handleSettingsUpdated = (next: UserSettings) => {
    setSettings(next);
    peerTransport.updateRelayEnabled(next.relayEnabled);
  };

  if (booting) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500 dark:bg-slate-950 dark:text-slate-400">
        FreeConnect
      </div>
    );
  }

  if (!account || !settings) {
    if (authScreen === 'register') {
      return (
        <RegisterPage
          onBack={() => setAuthScreen('welcome')}
          onRegisteredGoLogin={(identifier) => {
            setPrefillIdentifier(identifier);
            setAuthScreen('login');
          }}
        />
      );
    }
    if (authScreen === 'login') {
      return (
        <LoginPage
          initialIdentifier={prefillIdentifier}
          onBack={() => setAuthScreen('welcome')}
          onLoggedIn={(acc) => void handleLoggedIn(acc)}
          onGoRegister={() => setAuthScreen('register')}
        />
      );
    }
    return (
      <WelcomePage
        onCreateAccount={() => setAuthScreen('register')}
        onLogin={() => setAuthScreen('login')}
      />
    );
  }

  return (
    <>
      {isAppLocked && (
        <AppLockOverlay
          userId={account.id}
          settings={settings}
          onUnlock={() => setIsAppLocked(false)}
          onSettingsUpdated={handleSettingsUpdated}
        />
      )}

      <AppShell
        account={account}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        activePeersCount={peers.filter((p) => p.connected).length}
        pendingRequestsCount={pendingRequests.length}
        pairChatPendingCount={pairChatPendingCount}
        onThemeChange={(nextTheme) => {
          void saveUserSettings({ ...settings, theme: nextTheme }).then(handleSettingsUpdated);
        }}
      >
        {activeTab === 'home' && (
          <HomePage
            account={account}
            settings={settings}
            activePeersCount={peers.filter((p) => p.connected).length}
            contactsCount={contacts.length}
            queuedMessagesCount={queuedCount}
            relayPacketsCount={relayPackets.length}
            onNavigate={setActiveTab}
          />
        )}

        {activeTab === 'pairchat' && (
          <PairChatPage
            account={account}
            contacts={contacts}
            peers={peers}
            onRefreshData={() => void refreshDataForAccount(account)}
            onOpenChat={(peerUserId) => {
              setSelectedPeerUserId(peerUserId);
              setActiveTab('chats');
            }}
          />
        )}

        {activeTab === 'nearby' && (
          <NearbyDevicesPage
            peers={peers}
            pendingRequests={pendingRequests}
            onRefresh={() => void refreshDataForAccount(account)}
            onOpenChat={(peerUserId) => {
              setSelectedPeerUserId(peerUserId);
              setActiveTab('chats');
            }}
          />
        )}

        {activeTab === 'chats' && (
          <ChatsPage
            account={account}
            settings={settings}
            contacts={contacts}
            selectedPeerUserId={selectedPeerUserId}
            onSelectPeer={setSelectedPeerUserId}
            activeTransfers={activeTransfers}
            messageRefreshTick={messageRefreshTick}
          />
        )}

        {activeTab === 'contacts' && (
          <ContactsPage
            ownerUserId={account.id}
            contacts={contacts}
            onRefresh={() => void refreshDataForAccount(account)}
            onOpenChat={(peerUserId) => {
              setSelectedPeerUserId(peerUserId);
              setActiveTab('chats');
            }}
            onGoNearby={() => setActiveTab('nearby')}
          />
        )}

        {activeTab === 'emergency' && (
          <EmergencyPage
            account={account}
            settings={settings}
            contacts={contacts}
            alerts={alerts}
            relayPackets={relayPackets}
            onRefresh={() => void refreshDataForAccount(account)}
          />
        )}

        {activeTab === 'files' && (
          <FileManagerPage ownerUserId={account.id} refreshTick={fileRefreshTick} />
        )}

        {activeTab === 'settings' && (
          <SettingsPage
            account={account}
            settings={settings}
            contacts={contacts}
            onAccountUpdated={setAccount}
            onSettingsUpdated={handleSettingsUpdated}
            onDataImported={() => {
              setMessageRefreshTick((n) => n + 1);
              setFileRefreshTick((n) => n + 1);
              void refreshDataForAccount(account);
            }}
            onLogout={() => void handleLogout()}
            onAccountDeleted={() => {
              cloudSyncManager.disconnectVault();
              pairChatManager.stop();
              peerTransport.stop();
              setAccount(null);
              setSettings(null);
              setAuthScreen('welcome');
            }}
          />
        )}

        {activeTab === 'admin' && <AdminPage />}
      </AppShell>
    </>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <I18nProvider>
        <FreeConnectRoot />
      </I18nProvider>
    </ThemeProvider>
  );
}
