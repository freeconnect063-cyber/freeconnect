# FreeConnect

FreeConnect is an offline-first Progressive Web App (PWA) for private peer-to-peer communication, file sharing, and emergency relay messaging.

## Core Architecture

- **Client-side Security (`Web Crypto API` & `WebAuthn`)**: PBKDF2-SHA256 salted password/PIN/OTP hashing, ECDH P-256 + AES-256-GCM peer encryption, and optional platform biometric App Lock (`WebAuthn`).
- **Offline Storage (`IndexedDB` & `Workbox` Service Worker)**: Full offline app launch, persistent Contact Book, message history, offline message queue, voice notes, chunked file transfers, and emergency relay packets.
- **Peer Transports**:
  - **Web Bluetooth GATT** (`0000fc01-0000-1000-8000-00805f9b34fb`) on supported Chrome/Edge Android & Desktop browsers.
  - **Serverless WebRTC (`RTCDataChannel`)** manual Offer/Answer pairing over local Wi-Fi or mobile hotspot (works on iOS Safari, Android, and Desktop with no backend).
  - **Local `BroadcastChannel`** peer discovery for multi-window/tab local testing.
- **Provider-Independent OTP**: Supports any HTTPS SMS gateway webhook (`POST { phoneNumber, code, app, expiresInSeconds }`). When no SMS gateway is configured, FreeConnect explicitly warns that no SMS was sent and displays a local verification challenge.

## Development & Production Build

```bash
npm install
npm run lint
npm run build
```

## Static Hosting Deployment

FreeConnect builds to a static `dist/` directory with zero mandatory backend or paid API dependencies.

- **Netlify**: Set build command to `npm run build` and publish directory to `dist`. Add a `_redirects` rule (`/* /index.html 200`) if custom routes are added.
- **GitHub Pages / Static Hosts**: Run `npm run build` and deploy `dist/` over HTTPS (HTTPS is required for Service Workers, Web Bluetooth, WebAuthn, and Microphone permissions).
- **Google AI Studio**: Ready for static preview and deployment directly from the workspace.
