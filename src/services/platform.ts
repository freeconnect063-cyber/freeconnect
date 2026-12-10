export interface PlatformCapabilities {
  os: 'ios' | 'android' | 'desktop';
  browserName: string;
  isStandalonePWA: boolean;
  isSecureContext: boolean;
  webBluetoothSupported: boolean;
  webBluetoothReason?: string;
  webRtcSupported: boolean;
  broadcastChannelSupported: boolean;
  mediaRecorderSupported: boolean;
  geolocationSupported: boolean;
  serviceWorkerSupported: boolean;
}

export function getPlatformCapabilities(): PlatformCapabilities {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isIOS = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const os: 'ios' | 'android' | 'desktop' = isIOS ? 'ios' : isAndroid ? 'android' : 'desktop';

  let browserName = 'Browser';
  if (/Edg\//i.test(ua)) browserName = 'Microsoft Edge';
  else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browserName = 'Chrome / Chromium';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browserName = 'Safari';
  else if (/Firefox\//i.test(ua)) browserName = 'Firefox';

  const isStandalonePWA =
    typeof window !== 'undefined' &&
    (window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true);

  const isSecureContext = typeof window !== 'undefined' ? window.isSecureContext : false;
  const hasNavigatorBt = typeof navigator !== 'undefined' && 'bluetooth' in navigator;

  let webBluetoothSupported = false;
  let webBluetoothReason: string | undefined;

  if (!isSecureContext) {
    webBluetoothReason = 'Web Bluetooth requires HTTPS or localhost.';
  } else if (isIOS) {
    webBluetoothReason = 'Web Bluetooth is not supported by iOS/iPadOS Safari or iOS WebKit browsers. Use WebRTC P2P pairing or a supported desktop/Android browser for Bluetooth GATT.';
  } else if (!hasNavigatorBt) {
    webBluetoothReason = `${browserName} does not expose the Web Bluetooth API. Chrome, Edge, or Opera on Android/Desktop is required for direct Bluetooth GATT.`;
  } else {
    webBluetoothSupported = true;
  }

  return {
    os,
    browserName,
    isStandalonePWA,
    isSecureContext,
    webBluetoothSupported,
    webBluetoothReason,
    webRtcSupported: typeof RTCPeerConnection !== 'undefined',
    broadcastChannelSupported: typeof BroadcastChannel !== 'undefined',
    mediaRecorderSupported: typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia,
    geolocationSupported: typeof navigator !== 'undefined' && 'geolocation' in navigator,
    serviceWorkerSupported: typeof navigator !== 'undefined' && 'serviceWorker' in navigator,
  };
}
