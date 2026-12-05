/**
 * The Message Probe (see GLOSSARY.md and docs/adr/0007): WhatsApp Web's own
 * message store, read in the page's world.
 *
 * WhatsApp Web keeps every message it receives, in any Chat, in a collection
 * its module system hands out (`require('WAWebCollections').Msg`). The probe
 * listens to it: each incoming message added is handed over (`seen`), and a
 * message turning `revoked` (deleted for everyone) is reported (`deleted`).
 * On request it downloads a message's media from WhatsApp's media server and
 * decrypts it with the message's own keys. It calls none of WhatsApp Web's
 * functions; it only reads the collection's events and the messages'
 * attributes. The content script talks to it with `window.postMessage` (the
 * Message Tap, `createMessageTap`).
 *
 * Checked against the real page on 2026-12-03: the collection, its `add`
 * and `change:type` events, a revoked message's empty body and type
 * `revoked`, and the media attributes.
 */
import { keepForMs, skippedTypes, maxMediaBytes, type Deletion, type KeptMessage } from '../core/kept/kept-message';
import { decryptMedia, hasMediaKeys } from './media-crypto';

const channel = 'wa-assistant-messages';
/** How long a changing message must stay still before it is handed over again (a bot's reply streams in). */
export const changeSettleMs = 1_000;
const mediaServer = 'https://mmg.whatsapp.net';

/** The parts of a WhatsApp Web message model the probe reads. Its attributes are getters on the model. */
export interface StoreMessage {
  id?: { id?: string; fromMe?: boolean; remote?: unknown };
  type?: string;
  subtype?: string;
  t?: number;
  body?: unknown;
  caption?: unknown;
  author?: unknown;
  from?: unknown;
  notifyName?: unknown;
  senderObj?: { formattedName?: unknown; name?: unknown; pushname?: unknown };
  lat?: unknown;
  lng?: unknown;
  loc?: unknown;
  pollName?: unknown;
  /** A bot's reply: its text in fragments. */
  richResponse?: { fragments?: { text?: unknown }[] };
  directPath?: unknown;
  mediaKey?: unknown;
  filehash?: unknown;
  mimetype?: unknown;
  filename?: unknown;
  size?: unknown;
  isViewOnce?: unknown;
  revokeTimestamp?: unknown;
  /** On a `revoked` placeholder: the key of the message it replaced. */
  protocolMessageKey?: { id?: unknown; remote?: unknown };
}

/** The parts of WhatsApp Web's message collection the probe uses (a Backbone-like collection). */
export interface MessageStore {
  getModelsArray(): StoreMessage[];
  on(event: string, listener: (message: StoreMessage) => void): void;
  off?(event: string, listener: (message: StoreMessage) => void): void;
}

/** What it takes to download and decrypt a message's media. */
export interface MediaKeys {
  type: string;
  directPath: string;
  mediaKey: string;
  fileHash: string;
  size: number;
  mimeType: string;
}

/** A message as the probe hands it over: what is kept, and its media's keys (they stay in the page). */
export interface Seen {
  message: KeptMessage;
  media?: MediaKeys;
  /** Why its media isn't downloaded (view-once, too large, keys missing). */
  noMedia?: string;
}

const text = (value: unknown) => (typeof value === 'string' && value !== '' ? value : undefined);
const idText = (value: unknown) => {
  const serialized = (value as { _serialized?: unknown } | undefined)?._serialized;
  return typeof serialized === 'string' ? serialized : value == null ? '' : String(value);
};

/** When a message was deleted, from its `revokeTimestamp` (seconds, or ms), else now. */
function deletedAt(message: StoreMessage, now: number): number {
  const at = typeof message.revokeTimestamp === 'number' ? message.revokeTimestamp : 0;
  if (at <= 0) return now;
  return at > 1e12 ? at : at * 1000;
}

/**
 * The Kept Message of an incoming message (undefined for notifications, messages without a key, and the user's
 * own, unless `keepOwn`: a testing switch, so deleting a message can be tried out alone).
 */
export function readMessage(
  message: StoreMessage,
  chatName: (chatId: string) => string | undefined,
  options: { keepOwn?: boolean } = {},
): Seen | undefined {
  const key = message.id?.id;
  const type = message.type ?? '';
  const own = message.id?.fromMe === true;
  if (!key || !type || (own && !options.keepOwn) || skippedTypes.includes(type)) return undefined;
  const chatId = idText(message.id?.remote);
  const sender = own
    ? 'You'
    : (text(message.senderObj?.formattedName) ??
      text(message.senderObj?.name) ??
      text(message.notifyName) ??
      text(message.senderObj?.pushname) ??
      idText(message.author ?? message.from));
  let body: string | undefined;
  if (type === 'chat' || type === 'vcard' || type === 'multi_vcard') body = text(message.body);
  else if (type === 'location') {
    body = typeof message.lat === 'number' && typeof message.lng === 'number' ? `${message.lat}, ${message.lng}` : undefined;
    const place = text(message.loc);
    if (place) body = body ? `${place} (${body})` : place;
  } else if (type === 'poll_creation') body = text(message.pollName);
  else if (type === 'rich_response') body = richText(message);
  // A media message's `body` is its thumbnail, not text.
  else if (hasMediaKeys(type)) body = text(message.caption);
  else body = text(message.caption) ?? text(message.body);
  const kept: KeptMessage = {
    key,
    chatId,
    chatName: chatName(chatId) ?? chatId,
    sender,
    sentAt: (typeof message.t === 'number' ? message.t : 0) * 1000,
    type,
    ...(body !== undefined ? { text: body } : {}),
  };
  if (!hasMediaKeys(type)) return { message: kept };
  const size = typeof message.size === 'number' ? message.size : 0;
  const mimeType = text(message.mimetype) ?? 'application/octet-stream';
  kept.media = { mimeType, size, ...(text(message.filename) ? { fileName: text(message.filename) } : {}) };
  const directPath = text(message.directPath);
  const mediaKey = text(message.mediaKey);
  const fileHash = text(message.filehash);
  if (message.isViewOnce === true) return { message: kept, noMedia: 'view-once media is not kept' };
  if (size > maxMediaBytes) return { message: kept, noMedia: `too large to keep (${Math.round(size / 1024 / 1024)} MB)` };
  if (!directPath || !mediaKey || !fileHash) return { message: kept, noMedia: 'WhatsApp Web had no keys for its media' };
  return { message: kept, media: { type, directPath, mediaKey, fileHash, size, mimeType } };
}

/** A bot's reply's text, from its fragments (checked on the real page, 2026-12-03). */
function richText(message: StoreMessage): string | undefined {
  const fragments = message.richResponse?.fragments;
  if (!Array.isArray(fragments)) return text(message.body);
  return text(fragments.map((fragment) => (typeof fragment?.text === 'string' ? fragment.text : '')).join('\n').trim());
}

/**
 * The key of the message a store message says was deleted: only a message
 * WhatsApp Web itself turned `revoked`, after checking who may delete it.
 * Revoke protocol messages are not trusted on their own: they only name a
 * key, and anyone can send one.
 */
export function deletedKey(message: StoreMessage): { key: string; shownKey?: string } | undefined {
  const own = message.id?.id;
  if (message.type !== 'revoked' || !own) return undefined;
  // An incoming message deleted for everyone is replaced by a new placeholder
  // with its own key; `protocolMessageKey` names the deleted one, in the same Chat.
  const replaced = message.protocolMessageKey;
  if (typeof replaced?.id === 'string' && replaced.id !== '' && replaced.id !== own && idText(replaced.remote) === idText(message.id?.remote)) {
    return { key: replaced.id, shownKey: own };
  }
  return { key: own };
}

export interface StoreWatch {
  stop(): void;
}

/**
 * Hands over incoming messages already in the store (sent within the keeping
 * time) and deletions it already shows, then every message and deletion as
 * they come.
 */
export function watchMessageStore(
  store: MessageStore,
  options: {
    chatName: (chatId: string) => string | undefined;
    seen: (seen: Seen[]) => void;
    deleted: (deletions: Deletion[]) => void;
    now?: () => number;
    /** Keep the user's own messages too (testing). */
    keepOwn?: boolean;
  },
): StoreWatch {
  const now = options.now ?? Date.now;
  const read = (message: StoreMessage) => {
    try {
      return readMessage(message, options.chatName, { keepOwn: options.keepOwn === true });
    } catch {
      return undefined;
    }
  };
  const deletion = (message: StoreMessage): Deletion | undefined => {
    const found = deletedKey(message);
    return found ? { ...found, chatId: idText(message.id?.remote), at: deletedAt(message, now()) } : undefined;
  };

  const existing = store.getModelsArray();
  const since = now() - keepForMs;
  const seenNow = existing.map(read).filter((seen): seen is Seen => seen !== undefined && seen.message.sentAt >= since);
  if (seenNow.length) options.seen(seenNow);
  const deletedNow = existing.map(deletion).filter((d): d is Deletion => d !== undefined);
  if (deletedNow.length) options.deleted(deletedNow);

  const onAdd = (message: StoreMessage) => {
    const gone = deletion(message);
    if (gone) {
      options.deleted([gone]);
      return;
    }
    const seen = read(message);
    if (seen) options.seen([seen]);
  };
  // A message changes after it came: edited, or a bot's reply streamed in.
  // It is handed over again (once the changes settle), so the latest text is kept.
  const changed = new Map<StoreMessage, ReturnType<typeof setTimeout>>();
  const onChange = (message: StoreMessage) => {
    clearTimeout(changed.get(message));
    changed.set(
      message,
      setTimeout(() => {
        changed.delete(message);
        const seen = read(message);
        if (seen) options.seen([seen]);
      }, changeSettleMs),
    );
  };
  const onType = (message: StoreMessage) => {
    const gone = message.type === 'revoked' ? deletion(message) : undefined;
    if (gone) {
      clearTimeout(changed.get(message));
      changed.delete(message);
      options.deleted([gone]);
    } else onChange(message);
  };
  const changeEvents = ['change:body', 'change:caption', 'change:richResponse'];
  store.on('add', onAdd);
  store.on('change:type', onType);
  for (const event of changeEvents) store.on(event, onChange);
  return {
    stop() {
      store.off?.('add', onAdd);
      store.off?.('change:type', onType);
      for (const event of changeEvents) store.off?.(event, onChange);
      for (const timer of changed.values()) clearTimeout(timer);
      changed.clear();
    },
  };
}

/**
 * The URL of a media file on WhatsApp's media server. `directPath` comes in
 * the sender's message, so it must be a plain path there: anything that
 * would make the URL point at another host is refused.
 */
export function mediaUrl(directPath: string): string {
  if (!directPath.startsWith('/') || directPath.startsWith('//') || /[@\\\s]/.test(directPath)) {
    throw new Error('its media path is not on WhatsApp\'s media server');
  }
  const url = new URL(directPath, mediaServer);
  if (url.origin !== mediaServer) throw new Error('its media path is not on WhatsApp\'s media server');
  return url.href;
}

/**
 * A response's body, refused as soon as it passes `limit` bytes: the size a
 * message states is the sender's word, so the cap holds for what actually
 * comes, before it is all in memory.
 */
export async function readCapped(response: Response, limit: number): Promise<ArrayBuffer> {
  if (Number(response.headers.get('content-length') ?? 0) > limit) throw new Error('too large to keep');
  if (!response.body) throw new Error("WhatsApp's media server sent no file");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      throw new Error('too large to keep');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out.buffer;
}

type Request = { kind: 'start'; id: number; keepOwn?: boolean } | { kind: 'stop'; id: number } | { kind: 'media'; id: number; key: string };

/** Probe → content script, unasked. */
type Event = { kind: 'seen'; seen: { message: KeptMessage; hasMedia: boolean; noMedia?: string }[] } | { kind: 'deleted'; deletions: Deletion[] };

/** Media keys kept in the page for messages handed over, for their download. */
const keysKept = 2000;

/** Runs in the page's world (a MAIN-world content script). Waits for `start` from the content script. */
export function installMessageProbe(win: Window & typeof globalThis): void {
  const marker = '__waAssistantMessageProbe';
  if ((win as unknown as Record<string, unknown>)[marker]) return;
  (win as unknown as Record<string, unknown>)[marker] = true;

  const keys = new Map<string, MediaKeys>();
  let watch: StoreWatch | undefined;
  const post = (body: Record<string, unknown>) => win.postMessage({ channel, to: 'tap', ...body }, '*');
  const emit = (event: Event) => post({ event });

  /** WhatsApp Web's collections, once its module system has loaded them. */
  function collections(): { Msg?: MessageStore; Chat?: { get(id: unknown): unknown } } | undefined {
    const require = (win as unknown as { require?: (name: string) => unknown }).require;
    if (typeof require !== 'function') return undefined;
    try {
      return require('WAWebCollections') as ReturnType<typeof collections>;
    } catch {
      return undefined;
    }
  }

  function start(keepOwn: boolean): string | undefined {
    if (watch) return undefined;
    const found = collections();
    const store = found?.Msg;
    if (!store || typeof store.getModelsArray !== 'function' || typeof store.on !== 'function') {
      return found ? 'WhatsApp Web has no message collection where the extension looks for it' : 'WhatsApp Web has not loaded its message store yet';
    }
    const chats = found.Chat;
    watch = watchMessageStore(store, {
      keepOwn,
      chatName(chatId) {
        try {
          const chat = chats?.get(chatId) as { formattedTitle?: unknown; name?: unknown } | undefined;
          return text(chat?.formattedTitle) ?? text(chat?.name);
        } catch {
          return undefined;
        }
      },
      seen(seen) {
        for (const { message, media } of seen) {
          if (!media) continue;
          keys.set(message.key, media);
          if (keys.size > keysKept) keys.delete(keys.keys().next().value!);
        }
        emit({ kind: 'seen', seen: seen.map(({ message, media, noMedia }) => ({ message, hasMedia: !!media, ...(noMedia ? { noMedia } : {}) })) });
      },
      deleted(deletions) {
        emit({ kind: 'deleted', deletions });
      },
    });
    return undefined;
  }

  async function media(key: string): Promise<Blob> {
    const found = keys.get(key);
    if (!found) throw new Error('its media keys are no longer known (WhatsApp Web was reloaded)');
    const response = await win.fetch(mediaUrl(found.directPath), { credentials: 'omit', redirect: 'error' });
    if (!response.ok) throw new Error(`WhatsApp's media server answered ${response.status}`);
    const encrypted = await readCapped(response, maxMediaBytes + 64);
    const plain = await decryptMedia(encrypted, found, win.crypto.subtle);
    return new win.Blob([plain], { type: found.mimeType });
  }

  win.addEventListener('message', (event) => {
    const data = event.data as { channel?: string; to?: string; request?: Request } | undefined;
    if (event.origin !== win.origin || data?.channel !== channel || data.to !== 'probe' || !data.request) return;
    const request = data.request;
    const answer = (body: Record<string, unknown>) => post({ id: request.id, ...body });
    switch (request.kind) {
      case 'start': {
        const problem = start(request.keepOwn === true);
        answer(problem ? { problem } : { started: true });
        return;
      }
      case 'stop':
        watch?.stop();
        watch = undefined;
        answer({});
        return;
      case 'media':
        media(request.key).then(
          (blob) => answer({ blob }),
          (error: unknown) => answer({ error: error instanceof Error ? error.message : String(error) }),
        );
        return;
    }
  });
}

type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never;

/** The content script's side of the Message Probe. */
export interface MessageTap {
  /** Starts the probe (keeping the user's own messages too, if `keepOwn`); resolves with why it couldn't (WhatsApp Web not loaded yet, or changed), or undefined. */
  start(options?: { keepOwn?: boolean }): Promise<string | undefined>;
  stop(): Promise<void>;
  /** A message's media, downloaded and decrypted. */
  media(key: string): Promise<Blob>;
}

export function createMessageTap(
  win: Window,
  events: {
    seen(seen: { message: KeptMessage; hasMedia: boolean; noMedia?: string }[]): void;
    deleted(deletions: Deletion[]): void;
  },
  options: { answerWaitMs?: number } = {},
): MessageTap {
  const answerWaitMs = options.answerWaitMs ?? 2_000;
  let nextId = 1;

  win.addEventListener('message', (event: MessageEvent) => {
    const data = event.data as { channel?: string; to?: string; event?: Event } | undefined;
    if (event.origin !== win.origin || data?.channel !== channel || data.to !== 'tap' || !data.event) return;
    if (data.event.kind === 'seen') events.seen(data.event.seen);
    else if (data.event.kind === 'deleted') events.deleted(data.event.deletions);
  });

  function ask(request: WithoutId<Request>, waitMs = answerWaitMs): Promise<Record<string, unknown> | undefined> {
    const id = nextId++;
    return new Promise((resolve) => {
      const done = (value: Record<string, unknown> | undefined) => {
        win.removeEventListener('message', listen);
        win.clearTimeout(timer);
        resolve(value);
      };
      const listen = (event: MessageEvent) => {
        const data = event.data as { channel?: string; to?: string; id?: number } | undefined;
        if (event.origin === win.origin && data?.channel === channel && data.to === 'tap' && data.id === id) done(data as Record<string, unknown>);
      };
      win.addEventListener('message', listen);
      const timer = win.setTimeout(() => done(undefined), waitMs);
      win.postMessage({ channel, to: 'probe', request: { ...request, id } }, '*');
    });
  }

  return {
    async start(options = {}) {
      const answer = await ask({ kind: 'start', keepOwn: options.keepOwn === true });
      if (!answer) return 'the Message Probe in WhatsApp Web did not answer; reload WhatsApp Web';
      return answer.started ? undefined : String(answer.problem ?? 'the Message Probe did not start');
    },
    async stop() {
      await ask({ kind: 'stop' });
    },
    async media(key) {
      const answer = await ask({ kind: 'media', key }, 120_000);
      const blob = answer?.blob;
      if (blob && typeof (blob as Blob).arrayBuffer === 'function') return blob as Blob;
      throw new Error(answer?.error ? String(answer.error) : 'the Message Probe did not answer');
    },
  };
}
