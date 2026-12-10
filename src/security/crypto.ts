const PBKDF2_ITERATIONS = 120000;

function bufferToBase64(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function generateSalt(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bufferToBase64(bytes);
}

export function generateSecureId(): string {
  if (typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function generateRecoveryKey(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
  return `${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 24)}-${hex.slice(24, 28)}-${hex.slice(28, 32)}`;
}

export async function hashSecret(secret: string, saltBase64: string): Promise<string> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const saltBytes = base64ToUint8Array(saltBase64);
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes.buffer as ArrayBuffer,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return bufferToBase64(derivedBits);
}

export async function verifySecret(
  secret: string,
  saltBase64: string,
  expectedHashBase64: string
): Promise<boolean> {
  const computed = await hashSecret(secret, saltBase64);
  const a = base64ToUint8Array(computed);
  const b = base64ToUint8Array(expectedHashBase64);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export async function sha256Hex(data: ArrayBuffer | string): Promise<string> {
  const buf = typeof data === 'string' ? new TextEncoder().encode(data).buffer : data;
  const hash = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function generateIdentityKeyPair(): Promise<{
  publicKeyJwk: JsonWebKey;
  privateKeyJwk: JsonWebKey;
}> {
  const pair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveKey', 'deriveBits']
  );
  const publicKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return { publicKeyJwk, privateKeyJwk };
}

export async function derivePeerAesKey(
  myPrivateKeyJwk: JsonWebKey,
  peerPublicKeyJwk: JsonWebKey
): Promise<CryptoKey> {
  const privKey = await crypto.subtle.importKey(
    'jwk',
    myPrivateKeyJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveKey']
  );
  const pubKey = await crypto.subtle.importKey(
    'jwk',
    peerPublicKeyJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  return crypto.subtle.deriveKey(
    { name: 'ECDH', public: pubKey },
    privKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptWithPeerKey(
  plaintext: string,
  aesKey: CryptoKey
): Promise<{ iv: string; ciphertext: string }> {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const encoded = new TextEncoder().encode(plaintext);
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    aesKey,
    encoded
  );
  return {
    iv: bufferToBase64(iv),
    ciphertext: bufferToBase64(encrypted),
  };
}

export async function decryptWithPeerKey(
  ivBase64: string,
  ciphertextBase64: string,
  aesKey: CryptoKey
): Promise<string> {
  const iv = base64ToUint8Array(ivBase64);
  const ciphertext = base64ToUint8Array(ciphertextBase64);
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    aesKey,
    ciphertext.buffer as ArrayBuffer
  );
  return new TextDecoder().decode(decrypted);
}

export async function encryptBytesWithPeerKey(
  data: ArrayBuffer,
  aesKey: CryptoKey
): Promise<{ iv: string; ciphertext: ArrayBuffer }> {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    aesKey,
    data
  );
  return { iv: bufferToBase64(iv), ciphertext };
}

export async function decryptBytesWithPeerKey(
  ivBase64: string,
  cipherBuffer: ArrayBuffer,
  aesKey: CryptoKey
): Promise<ArrayBuffer> {
  const iv = base64ToUint8Array(ivBase64);
  return crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv.buffer as ArrayBuffer },
    aesKey,
    cipherBuffer
  );
}

const VERIFICATION_WORDS = [
  'ATLAS',
  'CYAN',
  'BRIDGE',
  'PULSE',
  'NAVY',
  'SHIELD',
  'SIGNAL',
  'HARBOR',
  'ANCHOR',
  'CREST',
  'BEACON',
  'VAULT',
  'NORTH',
  'SUMMIT',
  'ORBIT',
  'ROYAL',
];

export async function computePairVerificationChallenge(
  myPrivateKeyJwk: JsonWebKey,
  partnerPublicKeyJwk: JsonWebKey,
  sessionId: string,
  nonceA: string,
  nonceB: string
): Promise<{
  verificationTag: string;
  safetyCode: string;
  verificationPhrase: string;
}> {
  const privKey = await crypto.subtle.importKey(
    'jwk',
    myPrivateKeyJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits']
  );
  const pubKey = await crypto.subtle.importKey(
    'jwk',
    partnerPublicKeyJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  const sharedBits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: pubKey },
    privKey,
    256
  );
  const sharedHex = Array.from(new Uint8Array(sharedBits), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('');
  const transcript = `freeconnect-pair-challenge-v1|${sharedHex}|${sessionId}|${nonceA}|${nonceB}`;
  const digestHex = await sha256Hex(transcript);

  const numA = String(parseInt(digestHex.slice(0, 6), 16) % 1000).padStart(3, '0');
  const numB = String(parseInt(digestHex.slice(6, 12), 16) % 1000).padStart(3, '0');
  const w1 = VERIFICATION_WORDS[parseInt(digestHex.slice(12, 14), 16) % VERIFICATION_WORDS.length];
  const w2 = VERIFICATION_WORDS[parseInt(digestHex.slice(14, 16), 16) % VERIFICATION_WORDS.length];
  const w3 = VERIFICATION_WORDS[parseInt(digestHex.slice(16, 18), 16) % VERIFICATION_WORDS.length];

  return {
    verificationTag: digestHex.slice(18, 42),
    safetyCode: `${numA}-${numB}`,
    verificationPhrase: `${w1}-${w2}-${w3}`,
  };
}

