/**
 * Decrypting WhatsApp media with the keys a message carries (see
 * docs/adr/0007): the media key is expanded with HKDF-SHA256 into an IV, an
 * AES-256-CBC key and a MAC key; the file is the ciphertext followed by a
 * 10-byte MAC. The decrypted file's SHA-256 must equal the message's
 * `filehash`. Checked against the real page on 2026-12-03.
 */

/** HKDF info per message type. */
const keyInfo: Record<string, string> = {
  image: 'WhatsApp Image Keys',
  sticker: 'WhatsApp Image Keys',
  video: 'WhatsApp Video Keys',
  gif: 'WhatsApp Video Keys',
  ptt: 'WhatsApp Audio Keys',
  audio: 'WhatsApp Audio Keys',
  document: 'WhatsApp Document Keys',
};

export function hasMediaKeys(type: string): boolean {
  return type in keyInfo;
}

export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

async function expand(mediaKey: string, type: string, subtle: SubtleCrypto): Promise<Uint8Array<ArrayBuffer>> {
  const info = keyInfo[type];
  if (!info) throw new Error(`no media keys for a ${type} message`);
  const material = await subtle.importKey('raw', fromBase64(mediaKey), 'HKDF', false, ['deriveBits']);
  return new Uint8Array(
    await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: new TextEncoder().encode(info) }, material, 112 * 8),
  );
}

/** The decrypted file; throws when it doesn't match `fileHash` (base64 SHA-256). */
export async function decryptMedia(
  encrypted: ArrayBuffer,
  keys: { mediaKey: string; type: string; fileHash: string },
  subtle: SubtleCrypto = crypto.subtle,
): Promise<ArrayBuffer> {
  const expanded = await expand(keys.mediaKey, keys.type, subtle);
  const key = await subtle.importKey('raw', expanded.slice(16, 48), 'AES-CBC', false, ['decrypt']);
  const plain = await subtle.decrypt({ name: 'AES-CBC', iv: expanded.slice(0, 16) }, key, new Uint8Array(encrypted).slice(0, -10));
  const hash = toBase64(new Uint8Array(await subtle.digest('SHA-256', plain)));
  if (hash !== keys.fileHash) throw new Error('the decrypted media does not match its hash');
  return plain;
}

/** Encrypts like WhatsApp does (the MAC is zeros): for tests. */
export async function encryptMediaForTest(plain: Uint8Array<ArrayBuffer>, mediaKey: string, type: string): Promise<ArrayBuffer> {
  const expanded = await expand(mediaKey, type, crypto.subtle);
  const key = await crypto.subtle.importKey('raw', expanded.slice(16, 48), 'AES-CBC', false, ['encrypt']);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv: expanded.slice(0, 16) }, key, plain));
  const out = new Uint8Array(cipher.length + 10);
  out.set(cipher);
  return out.buffer;
}
