/**
 * Sends Recovered Messages to the user's Telegram chat (the one linked to the
 * Translation Bot), when the user turned that on in this browser: each
 * deleted message once, its text first, then its media as a reply, as soon as
 * the media is kept. See docs/adr/0007.
 */
import { escapeHtml, telegramMaxLength, type FileKind, type Telegram } from '../translation/telegram';
import type { Forwarded, StoredMessage } from './kept-message';

/** Messages deleted longer ago than this are not sent: turning sending on doesn't flood the chat with old ones. */
const sendWithinMs = 24 * 60 * 60 * 1000;

/** Telegram takes photos up to 10 MB; bigger ones go as documents. */
const maxPhotoBytes = 10 * 1024 * 1024;

/** What the forwarder needs of the Kept Store. */
export interface ForwarderStore {
  /** The Recovered Messages, newest deletion first, with their media. */
  recovered(): Promise<(StoredMessage & { blob?: Blob })[]>;
  setForwarded(key: string, forwarded: Forwarded): Promise<void>;
}

/** Where to send: undefined while sending is off or no Telegram chat is linked. */
export interface ForwardTarget {
  telegram: Pick<Telegram, 'sendMessage' | 'sendFile'>;
  chatId: string;
}

export interface DeletedForwarder {
  /** Sends what of the recent Recovered Messages wasn't sent yet. Rejects if Telegram fails; what failed is tried again next time. */
  forward(): Promise<void>;
}

export function createDeletedForwarder(deps: {
  store: ForwarderStore;
  target(): Promise<ForwardTarget | undefined>;
  now?: () => number;
  formatTime?: (ms: number) => string;
}): DeletedForwarder {
  const now = deps.now ?? Date.now;
  const formatTime = deps.formatTime ?? ((ms) => new Date(ms).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' }));
  let running: Promise<void> = Promise.resolve();

  async function forwardNow() {
    const target = await deps.target();
    if (!target) return;
    const recent = (await deps.store.recovered()).filter((message) => now() - message.deletedAt! <= sendWithinMs).reverse();
    for (const message of recent) {
      let forwarded = message.forwarded;
      if (!forwarded) {
        const messageId = await target.telegram.sendMessage(target.chatId, describe(message, formatTime));
        forwarded = { messageId, media: false };
        await deps.store.setForwarded(message.key, forwarded);
      }
      if (!forwarded.media && message.blob) {
        await target.telegram.sendFile(target.chatId, message.blob, { ...howToSend(message, message.blob), replyTo: forwarded.messageId });
        await deps.store.setForwarded(message.key, { ...forwarded, media: true });
      }
    }
  }

  return {
    forward() {
      // One run at a time, so nothing is sent twice.
      const run = running.then(forwardNow);
      running = run.catch(() => {});
      return run;
    },
  };
}

/** The Telegram message for a Recovered Message: who deleted what, where, when, and what it said. */
function describe(message: StoredMessage, formatTime: (ms: number) => string): string {
  const what = kindOf(message.type);
  const inGroup = message.chatId.endsWith('@g.us') && message.sender !== message.chatName;
  const who = `<b>${escapeHtml(message.sender || message.chatName)}</b>${inGroup ? ` in <b>${escapeHtml(message.chatName)}</b>` : ''}`;
  const lines = [`🗑 ${who} deleted ${/^[aeiou]/.test(what) ? 'an' : 'a'} ${what}`, `Sent ${formatTime(message.sentAt)}, deleted ${formatTime(message.deletedAt!)}`];
  const body: string[] = [];
  if (message.text) body.push(escapeHtml(message.text));
  if (message.originalText && message.originalText !== message.text) body.push(`<i>Before it was edited:</i>\n${escapeHtml(message.originalText)}`);
  if (typeof message.mediaState === 'object') body.push(`<i>The ${what} could not be kept: ${escapeHtml(message.mediaState.failed)}</i>`);
  const html = [lines.join('\n'), ...body].join('\n\n');
  return html.length > telegramMaxLength ? `${html.slice(0, telegramMaxLength - 1)}…` : html;
}

/** A message type in words, as in "deleted a photo". */
function kindOf(type: string): string {
  const kinds: Record<string, string> = {
    image: 'photo',
    video: 'video',
    ptt: 'voice message',
    audio: 'audio file',
    document: 'document',
    sticker: 'sticker',
    location: 'location',
    vcard: 'contact',
    multi_vcard: 'contact list',
    poll_creation: 'poll',
  };
  return kinds[type] ?? 'message';
}

/** How Telegram shows this media best. */
function howToSend(message: StoredMessage, blob: Blob): { as: FileKind; fileName?: string } {
  const mimeType = message.media?.mimeType ?? blob.type;
  if (message.type === 'image' && /^image\/(jpeg|png)/.test(mimeType) && blob.size <= maxPhotoBytes) return { as: 'photo' };
  if (message.type === 'video') return { as: 'video' };
  if (message.type === 'ptt') return { as: 'voice' };
  if (message.type === 'audio') return { as: 'audio' };
  const extension = mimeType.split(';')[0]!.split('/')[1] ?? 'bin';
  return { as: 'document', fileName: message.media?.fileName ?? `${message.type}.${extension}` };
}
