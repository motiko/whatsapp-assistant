import { describe, expect, test, vi } from 'vitest';
import { keyOfDataId } from '../core/kept/kept-message';
import { decryptMedia, encryptMediaForTest, toBase64 } from './media-crypto';
import { mediaUrl, readCapped, readMessage, watchMessageStore, type MessageStore, type StoreMessage } from './message-probe';

const now = Date.UTC(2026, 11, 3, 12);
const chatName = (id: string) => (id === 'joy@c.us' ? 'Joy' : undefined);

function incoming(key: string, change: Partial<StoreMessage> = {}): StoreMessage {
  return { id: { id: key, fromMe: false, remote: { _serialized: 'joy@c.us' } }, type: 'chat', body: 'hello', t: now / 1000 - 60, notifyName: 'Joy', ...change };
}

/** A Backbone-like collection, as WhatsApp Web's `Msg`. */
function fakeStore(models: StoreMessage[]) {
  const listeners = new Map<string, ((message: StoreMessage) => void)[]>();
  const store: MessageStore & { emit(event: string, message: StoreMessage): void } = {
    getModelsArray: () => models,
    on: (event, listener) => listeners.set(event, [...(listeners.get(event) ?? []), listener]),
    off: (event, listener) => listeners.set(event, (listeners.get(event) ?? []).filter((l) => l !== listener)),
    emit: (event, message) => listeners.get(event)?.forEach((listener) => listener(message)),
  };
  return store;
}

describe('reading a message from the store', () => {
  test('keeps an incoming text message with its Chat, sender and time', () => {
    expect(readMessage(incoming('K1'), chatName)).toEqual({
      message: { key: 'K1', chatId: 'joy@c.us', chatName: 'Joy', sender: 'Joy', sentAt: now - 60_000, type: 'chat', text: 'hello' },
    });
  });

  test("skips the user's own messages and notifications", () => {
    expect(readMessage(incoming('K1', { id: { id: 'K1', fromMe: true, remote: 'joy@c.us' } }), chatName)).toBeUndefined();
    expect(readMessage(incoming('K1', { type: 'e2e_notification' }), chatName)).toBeUndefined();
  });

  test("keeps the user's own messages too when asked (a testing switch), as sent by You", () => {
    const own = incoming('K1', { id: { id: 'K1', fromMe: true, remote: 'joy@c.us' } });

    expect(readMessage(own, chatName, { keepOwn: true })?.message).toMatchObject({ key: 'K1', sender: 'You', text: 'hello' });
    expect(readMessage(incoming('K1', { type: 'e2e_notification', id: { id: 'K1', fromMe: true, remote: 'joy@c.us' } }), chatName, { keepOwn: true })).toBeUndefined();
  });

  test("hands over a photo's media keys, with its caption", () => {
    const seen = readMessage(
      incoming('K2', { type: 'image', body: 'base64 thumbnail', caption: 'look', mimetype: 'image/jpeg', size: 1000, directPath: '/v/x?y', mediaKey: 'a2V5', filehash: 'aGFzaA==' }),
      chatName,
    );
    expect(seen?.message).toMatchObject({ type: 'image', text: 'look', media: { mimeType: 'image/jpeg', size: 1000 } });
    expect(seen?.media).toEqual({ type: 'image', directPath: '/v/x?y', mediaKey: 'a2V5', fileHash: 'aGFzaA==', size: 1000, mimeType: 'image/jpeg' });
  });

  test("keeps a bot's reply, and other types, but not notifications", () => {
    const bot = readMessage(incoming('B1', { type: 'rich_response', body: undefined, richResponse: { fragments: [{ text: 'Crack the eggs' }, { text: 'then stir' }] } }), chatName);
    expect(bot?.message).toMatchObject({ type: 'rich_response', text: 'Crack the eggs\nthen stir' });
    expect(readMessage(incoming('I1', { type: 'interactive', body: 'Pick one' }), chatName)?.message.text).toBe('Pick one');
    expect(readMessage(incoming('N1', { type: 'notification_template' }), chatName)).toBeUndefined();
    expect(readMessage(incoming('R1', { type: 'revoked' }), chatName)).toBeUndefined();
  });

  test("does not take a photo's body (its thumbnail) for text", () => {
    expect(readMessage(incoming('P1', { type: 'image', body: '/9j/4AAQSkZJRg' }), chatName)?.message.text).toBeUndefined();
  });

  test('does not download view-once media or media without keys', () => {
    const viewOnce = readMessage(incoming('K3', { type: 'image', directPath: '/v', mediaKey: 'a2V5', filehash: 'aA==', isViewOnce: true }), chatName);
    expect(viewOnce?.media).toBeUndefined();
    expect(viewOnce?.noMedia).toMatch(/view-once/);
    expect(readMessage(incoming('K4', { type: 'ptt' }), chatName)?.noMedia).toMatch(/no keys/);
  });
});

describe('watching the store', () => {
  test('hands over recent messages and deletions already there, then new ones', () => {
    const old = incoming('OLD', { t: now / 1000 - 4 * 24 * 3600 });
    const store = fakeStore([incoming('K1'), old, { id: { id: 'K0' }, type: 'revoked', revokeTimestamp: now / 1000 - 5 }]);
    const seen: string[] = [];
    const deleted: { key: string; at: number }[] = [];
    watchMessageStore(store, { chatName, now: () => now, seen: (s) => seen.push(...s.map((x) => x.message.key)), deleted: (d) => deleted.push(...d) });

    expect(seen).toEqual(['K1']);
    expect(deleted).toEqual([{ key: 'K0', chatId: '', at: now - 5000 }]);

    const k2 = incoming('K2');
    store.emit('add', k2);
    expect(seen).toEqual(['K1', 'K2']);

    // Deleted for everyone: the message turns `revoked` in place, its text gone.
    Object.assign(k2, { type: 'revoked', body: undefined, revokeTimestamp: undefined });
    store.emit('change:type', k2);
    expect(deleted.at(-1)).toEqual({ key: 'K2', chatId: 'joy@c.us', at: now });

    // A revoke protocol message on its own deletes nothing: anyone can send one naming any key.
    const before = deleted.length;
    store.emit('add', { id: { id: 'P1', remote: 'joy@c.us' }, type: 'protocol', subtype: 'sender_revoke' });
    expect(deleted).toHaveLength(before);
    expect(seen).toEqual(['K1', 'K2']);
  });

  test("matches an incoming deletion's placeholder, which has its own key, to the deleted message", () => {
    const store = fakeStore([]);
    const deleted: unknown[] = [];
    watchMessageStore(store, { chatName, now: () => now, seen: () => {}, deleted: (d) => deleted.push(...d) });
    // As on the real page: a new `revoked` message comes, pointing back at the deleted one.
    const placeholder = (replaced: StoreMessage['protocolMessageKey']): StoreMessage => ({
      id: { id: 'NEW', fromMe: false, remote: { _serialized: 'joy@c.us' } },
      type: 'revoked',
      subtype: 'sender',
      revokeTimestamp: now / 1000,
      protocolMessageKey: replaced,
    });
    store.emit('add', placeholder({ id: 'K1', remote: { _serialized: 'joy@c.us' } }));
    expect(deleted).toEqual([{ key: 'K1', shownKey: 'NEW', chatId: 'joy@c.us', at: now }]);
    // Pointing into another Chat: only the placeholder itself counts.
    store.emit('add', placeholder({ id: 'K2', remote: { _serialized: 'other@c.us' } }));
    expect(deleted.at(-1)).toEqual({ key: 'NEW', chatId: 'joy@c.us', at: now });
  });

  test('hands a message over again once an edit (or a streaming bot reply) settles', async () => {
    vi.useFakeTimers();
    try {
      const store = fakeStore([]);
      const seen: (string | undefined)[] = [];
      watchMessageStore(store, { chatName, now: () => now, seen: (s) => seen.push(...s.map((x) => x.message.text)), deleted: () => {} });
      const reply = incoming('B1', { type: 'rich_response', body: undefined, richResponse: { fragments: [{ text: 'Cr' }] } });
      store.emit('add', reply);
      reply.richResponse = { fragments: [{ text: 'Crack the' }] };
      store.emit('change:richResponse', reply);
      reply.richResponse = { fragments: [{ text: 'Crack the eggs' }] };
      store.emit('change:richResponse', reply);
      vi.advanceTimersByTime(1_000);
      expect(seen).toEqual(['Cr', 'Crack the eggs']);
    } finally {
      vi.useRealTimers();
    }
  });

  test('stops listening', () => {
    const store = fakeStore([]);
    const seen: string[] = [];
    const watch = watchMessageStore(store, { chatName, seen: (s) => seen.push(...s.map((x) => x.message.key)), deleted: () => {} });
    watch.stop();
    store.emit('add', incoming('K1'));
    expect(seen).toEqual([]);
  });
});

describe('media', () => {
  test('decrypts WhatsApp media and checks its hash', async () => {
    const plain = new TextEncoder().encode('a photo, honestly');
    const mediaKey = toBase64(crypto.getRandomValues(new Uint8Array(32)));
    const fileHash = toBase64(new Uint8Array(await crypto.subtle.digest('SHA-256', plain)));
    const encrypted = await encryptMediaForTest(plain, mediaKey, 'image');

    const decrypted = await decryptMedia(encrypted, { mediaKey, type: 'image', fileHash });

    expect(new TextDecoder().decode(decrypted)).toBe('a photo, honestly');
    await expect(decryptMedia(encrypted, { mediaKey, type: 'image', fileHash: 'd3Jvbmc=' })).rejects.toThrow(/hash/);
  });
});

describe('media URLs', () => {
  test("stay on WhatsApp's media server, whatever path the sender's message names", () => {
    expect(mediaUrl('/v/t62.7118-24/abc.enc?ccb=11-4&oh=x&oe=y')).toBe('https://mmg.whatsapp.net/v/t62.7118-24/abc.enc?ccb=11-4&oh=x&oe=y');
    for (const path of ['@evil.example/x', '//evil.example/x', 'evil.example/x', '/\\evil.example/x', '/x@evil.example', 'https://evil.example/x']) {
      expect(() => mediaUrl(path), path).toThrow(/media server/);
    }
  });
});

describe('reading media within the cap', () => {
  test('reads a file up to the cap and stops one that passes it', async () => {
    const body = (size: number) =>
      new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(size / 2)); c.enqueue(new Uint8Array(size / 2)); c.close(); } }));
    expect((await readCapped(body(100), 100)).byteLength).toBe(100);
    await expect(readCapped(body(102), 100)).rejects.toThrow(/too large/);
    await expect(readCapped(new Response('x', { headers: { 'content-length': '500' } }), 100)).rejects.toThrow(/too large/);
  });
});

describe('message keys in bubbles', () => {
  test('reads the key from current and older data-ids', () => {
    expect(keyOfDataId('3EB0A1B2C3D4E5F60001')).toBe('3EB0A1B2C3D4E5F60001');
    expect(keyOfDataId('false_120300000000000001@g.us_SYNTH0001')).toBe('SYNTH0001');
    expect(keyOfDataId('false_120300000000000001@g.us_SYNTH0001_4917000000@c.us')).toBe('SYNTH0001');
  });
});
