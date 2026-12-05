/**
 * Kept and Recovered Messages, in the extension's own IndexedDB (see
 * docs/adr/0007): on this computer only, written by the background worker,
 * read by the options page too (same origin). Messages and their media are
 * stored apart, so listing doesn't load every file.
 *
 * The keys of the Recovered Messages are also written to
 * `chrome.storage.local` (`recoveredKeysKey`), keys only, so the WhatsApp Web
 * content script knows which bubbles to fill in.
 */
import { keepForMs, maxMediaBytes, type Deletion, type Forwarded, type KeptMessage, type StoredMessage } from '../core/kept/kept-message';

export const recoveredKeysKey = 'keptMessages.recovered';
/** Whether the Message Probe is working, for the options page: `{ ok: boolean, detail?: string, at: number }`. */
export const probeStatusKey = 'keptMessages.status';

export interface ProbeStatus {
  ok: boolean;
  detail?: string;
  at: number;
}

export type Recovered = StoredMessage & { blob?: Blob };

export interface KeptStore {
  /** Keeps messages not kept yet; resolves with the keys whose media is wanted. */
  add(seen: { message: KeptMessage; hasMedia: boolean; noMedia?: string }[]): Promise<string[]>;
  putMedia(key: string, blob: Blob): Promise<void>;
  mediaFailed(key: string, detail: string): Promise<void>;
  /** Notes what of a Recovered Message was sent to Telegram. */
  setForwarded(key: string, forwarded: Forwarded): Promise<void>;
  /** Marks kept messages deleted; resolves with how many it marked. */
  markDeleted(deletions: Deletion[]): Promise<number>;
  /** The Recovered Messages, newest deletion first, with their media. */
  recovered(): Promise<Recovered[]>;
  /** Every kept message, deleted or not, newest sent first, with their media. */
  all(): Promise<Recovered[]>;
  /** These kept messages (by their key, or the key of the placeholder shown in their place), with their media. */
  get(keys: string[]): Promise<Recovered[]>;
  remove(keys: string[]): Promise<void>;
  /** Drops messages sent more than `keepForMs` ago that weren't deleted. */
  prune(): Promise<void>;
  usage(): Promise<{ kept: number; recovered: number; bytes: number }>;
}

const messages = 'messages';
const media = 'media';

function done(request: IDBRequest): Promise<unknown>;
function done(transaction: IDBTransaction): Promise<void>;
function done(target: IDBRequest | IDBTransaction): Promise<unknown> {
  return new Promise((resolve, reject) => {
    if (target instanceof IDBTransaction) {
      target.oncomplete = () => resolve(undefined);
      target.onerror = target.onabort = () => reject(target.error ?? new Error('the IndexedDB transaction failed'));
    } else {
      target.onsuccess = () => resolve(target.result);
      target.onerror = () => reject(target.error ?? new Error('the IndexedDB request failed'));
    }
  });
}

function open(name: string): Promise<IDBDatabase> {
  const request = indexedDB.open(name, 1);
  request.onupgradeneeded = () => {
    const db = request.result;
    db.createObjectStore(messages, { keyPath: 'key' });
    db.createObjectStore(media);
  };
  return done(request) as Promise<IDBDatabase>;
}

export function createKeptStore(
  options: {
    name?: string;
    now?: () => number;
    /** Told the Recovered Messages' keys whenever they change. */
    recoveredChanged?: (keys: string[]) => Promise<void> | void;
  } = {},
): KeptStore {
  const now = options.now ?? Date.now;
  const recoveredChanged = options.recoveredChanged ?? ((keys) => chrome.storage.local.set({ [recoveredKeysKey]: keys }));
  let db: Promise<IDBDatabase> | undefined;
  const database = () => (db ??= open(options.name ?? 'kept-messages'));

  async function all(): Promise<StoredMessage[]> {
    const tx = (await database()).transaction(messages);
    return (await done(tx.objectStore(messages).getAll())) as StoredMessage[];
  }

  async function withMedia(found: StoredMessage[]): Promise<Recovered[]> {
    const tx = (await database()).transaction(media);
    const store = tx.objectStore(media);
    return Promise.all(
      found.map(async (message) => {
        if (message.mediaState !== 'kept') return message;
        const blob = (await done(store.get(message.key))) as Blob | undefined;
        return blob ? { ...message, blob } : message;
      }),
    );
  }

  async function announce() {
    // The keys the bubbles show: the placeholder's, when WhatsApp Web gave it its own.
    const keys = (await all()).filter((message) => message.deletedAt !== undefined).map((message) => message.shownKey ?? message.key);
    await recoveredChanged(keys);
  }

  async function update(key: string, change: (message: StoredMessage) => StoredMessage) {
    const tx = (await database()).transaction(messages, 'readwrite');
    const store = tx.objectStore(messages);
    const found = (await done(store.get(key))) as StoredMessage | undefined;
    if (found) store.put(change(found));
    await done(tx);
  }

  return {
    async add(seen) {
      const tx = (await database()).transaction(messages, 'readwrite');
      const store = tx.objectStore(messages);
      const wanted: string[] = [];
      await Promise.all(
        seen.map(async ({ message, hasMedia, noMedia }) => {
          const found = (await done(store.get(message.key))) as StoredMessage | undefined;
          if (found) {
            if (found.mediaState === 'pending') wanted.push(found.key);
            // Edited (or streamed in): keep the latest text, and the first one once.
            if (found.deletedAt === undefined && message.text !== undefined && message.text !== found.text) {
              const originalText = found.originalText ?? found.text;
              store.put({ ...found, text: message.text, ...(originalText !== undefined ? { originalText } : {}) } satisfies StoredMessage);
            }
            return;
          }
          const mediaState: StoredMessage['mediaState'] = !message.media ? undefined : hasMedia ? 'pending' : { failed: noMedia ?? 'not downloaded' };
          store.put({ ...message, ...(mediaState ? { mediaState } : {}) } satisfies StoredMessage);
          if (mediaState === 'pending') wanted.push(message.key);
        }),
      );
      await done(tx);
      return wanted;
    },

    async putMedia(key, blob) {
      if (blob.size > maxMediaBytes) throw new Error('too large to keep');
      const tx = (await database()).transaction([messages, media], 'readwrite');
      const found = (await done(tx.objectStore(messages).get(key))) as StoredMessage | undefined;
      if (found) {
        tx.objectStore(media).put(blob, key);
        tx.objectStore(messages).put({ ...found, mediaState: 'kept' } satisfies StoredMessage);
      }
      await done(tx);
    },

    async mediaFailed(key, detail) {
      await update(key, (message) => ({ ...message, mediaState: { failed: detail } }));
    },

    async setForwarded(key, forwarded) {
      await update(key, (message) => ({ ...message, forwarded }));
    },

    async markDeleted(deletions) {
      const tx = (await database()).transaction(messages, 'readwrite');
      const store = tx.objectStore(messages);
      let marked = 0;
      await Promise.all(
        deletions.map(async ({ key, shownKey, chatId, at }) => {
          const found = (await done(store.get(key))) as StoredMessage | undefined;
          // Only a deletion in the message's own Chat counts: a key named from elsewhere deletes nothing.
          if (!found || found.deletedAt !== undefined || found.chatId !== chatId) return;
          // A placeholder key that is another kept message's own key would show this one under that message's bubble.
          const clash = shownKey !== undefined && (await done(store.get(shownKey))) !== undefined;
          store.put({ ...found, deletedAt: at, ...(shownKey && !clash ? { shownKey } : {}) } satisfies StoredMessage);
          marked++;
        }),
      );
      await done(tx);
      if (marked) await announce();
      return marked;
    },

    async recovered() {
      const found = (await all()).filter((message) => message.deletedAt !== undefined);
      found.sort((a, b) => b.deletedAt! - a.deletedAt!);
      return withMedia(found);
    },

    async all() {
      const found = await all();
      found.sort((a, b) => b.sentAt - a.sentAt);
      return withMedia(found);
    },

    async get(keys) {
      const tx = (await database()).transaction(messages);
      const store = tx.objectStore(messages);
      const found = (await Promise.all(keys.map((key) => done(store.get(key)) as Promise<StoredMessage | undefined>))).filter(
        (message): message is StoredMessage => message !== undefined,
      );
      const missing = keys.filter((key) => !found.some((message) => message.key === key));
      if (missing.length) found.push(...(await all()).filter((message) => message.shownKey !== undefined && missing.includes(message.shownKey)));
      return withMedia(found);
    },

    async remove(keys) {
      const tx = (await database()).transaction([messages, media], 'readwrite');
      for (const key of keys) {
        tx.objectStore(messages).delete(key);
        tx.objectStore(media).delete(key);
      }
      await done(tx);
      await announce();
    },

    async prune() {
      const before = now() - keepForMs;
      const old = (await all()).filter((message) => message.deletedAt === undefined && message.sentAt < before);
      if (!old.length) return;
      const tx = (await database()).transaction([messages, media], 'readwrite');
      for (const { key } of old) {
        tx.objectStore(messages).delete(key);
        tx.objectStore(media).delete(key);
      }
      await done(tx);
    },

    async usage() {
      const found = await all();
      const tx = (await database()).transaction(media);
      const blobs = (await done(tx.objectStore(media).getAll())) as Blob[];
      return {
        kept: found.length,
        recovered: found.filter((message) => message.deletedAt !== undefined).length,
        bytes: blobs.reduce((sum, blob) => sum + blob.size, 0),
      };
    },
  };
}
