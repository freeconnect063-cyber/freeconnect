export interface WebAuthnCapability {
  supported: boolean;
  platformAuthenticatorAvailable: boolean;
  reason?: string;
}

function bufferToBase64Url(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToUint8Array(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function checkWebAuthnCapability(): Promise<WebAuthnCapability> {
  if (typeof window === 'undefined' || !window.PublicKeyCredential) {
    return {
      supported: false,
      platformAuthenticatorAvailable: false,
      reason: 'WebAuthn API is not supported in this browser.',
    };
  }
  if (!window.isSecureContext) {
    return {
      supported: false,
      platformAuthenticatorAvailable: false,
      reason: 'Biometric authentication requires HTTPS or localhost secure context.',
    };
  }
  try {
    const available = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    return {
      supported: true,
      platformAuthenticatorAvailable: available,
      reason: available
        ? undefined
        : 'No platform biometric authenticator (Face ID, Touch ID, Windows Hello, or Android Biometrics) detected on this device/browser.',
    };
  } catch {
    return {
      supported: true,
      platformAuthenticatorAvailable: false,
      reason: 'Unable to query device platform authenticator availability.',
    };
  }
}

export async function registerPlatformBiometric(
  userId: string,
  username: string,
  displayName: string
): Promise<{ credentialId: string; userHandle: string }> {
  const cap = await checkWebAuthnCapability();
  if (!cap.supported || !cap.platformAuthenticatorAvailable) {
    throw new Error(cap.reason || 'Platform biometric authentication is not available.');
  }

  const challenge = new Uint8Array(32);
  crypto.getRandomValues(challenge);
  const userHandleBytes = new TextEncoder().encode(userId).slice(0, 64);

  const credential = (await navigator.credentials.create({
    publicKey: {
      challenge,
      rp: {
        name: 'FreeConnect',
        id: window.location.hostname,
      },
      user: {
        id: userHandleBytes,
        name: username,
        displayName,
      },
      pubKeyCredParams: [
        { alg: -7, type: 'public-key' },
        { alg: -257, type: 'public-key' },
      ],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        userVerification: 'required',
        residentKey: 'preferred',
      },
      timeout: 60000,
      attestation: 'none',
    },
  })) as PublicKeyCredential | null;

  if (!credential) {
    throw new Error('Biometric enrollment was cancelled.');
  }

  return {
    credentialId: bufferToBase64Url(credential.rawId),
    userHandle: bufferToBase64Url(userHandleBytes.buffer as ArrayBuffer),
  };
}

export async function verifyPlatformBiometric(credentialId: string): Promise<boolean> {
  const cap = await checkWebAuthnCapability();
  if (!cap.supported || !cap.platformAuthenticatorAvailable) {
    throw new Error(cap.reason || 'Platform biometric authentication is not available.');
  }

  const challenge = new Uint8Array(32);
  crypto.getRandomValues(challenge);
  const rawId = base64UrlToUint8Array(credentialId);

  const assertion = await navigator.credentials.get({
    publicKey: {
      challenge,
      allowCredentials: [
        {
          id: rawId.buffer as ArrayBuffer,
          type: 'public-key',
          transports: ['internal'],
        },
      ],
      userVerification: 'required',
      timeout: 60000,
    },
  });

  return !!assertion;
}
