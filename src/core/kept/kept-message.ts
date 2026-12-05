/**
 * Kept and Recovered Messages (see GLOSSARY.md and docs/adr/0007).
 */

/** What is kept of an incoming message as WhatsApp Web received it. */
export interface KeptMessage {
  /** The message's key (WhatsApp's message id, without the Chat): what a bubble's `data-id` holds. */
  key: string;
  /** The Chat's WhatsApp id (`…@c.us`, `…@g.us`, `…@lid`). */
  chatId: string;
  /** The Chat's name as WhatsApp Web showed it when the message came. */
  chatName: string;
  /** Who sent it (in a group, the member; else the contact). */
  sender: string;
  /** When it was sent, ms since the epoch. */
  sentAt: number;
  /** WhatsApp's message type: chat, image, video, ptt, audio, document, sticker, location, vcard… */
  type: string;
  /** Its text, or a media message's caption: the latest version, if it was edited (or streamed in, as a bot's reply). */
  text?: string;
  /** Its first text, when it was later edited to `text`. */
  originalText?: string;
  /** A media message's file. */
  media?: KeptMediaInfo;
}

export interface KeptMediaInfo {
  mimeType: string;
  /** A document's file name. */
  fileName?: string;
  /** Size in bytes, as WhatsApp says. */
  size: number;
}

/** A Kept Message as stored, with what became of it. */
export interface StoredMessage extends KeptMessage {
  /** When it was deleted for everyone, ms since the epoch; absent while it wasn't. */
  deletedAt?: number;
  /** The key of the "This message was deleted" placeholder WhatsApp Web shows in its place, when it isn't the message's own (see Deletion). */
  shownKey?: string;
  /** Its media's state: kept (its blob is stored apart), still to fetch, or why it couldn't be had. */
  mediaState?: 'kept' | 'pending' | { failed: string };
  /** What of it was sent to Telegram, once deleted (see `deleted-forwarder.ts`). */
  forwarded?: Forwarded;
}

/** A Recovered Message sent to Telegram: the message that says so, and whether its media followed. */
export interface Forwarded {
  messageId: number;
  media: boolean;
}

/** A Kept Message deleted for everyone: when. */
export interface Deletion {
  /** The deleted message's key. */
  key: string;
  /**
   * The key of the placeholder WhatsApp Web shows in its place (its bubble's
   * `data-id`), when it differs: an incoming message deleted for everyone is
   * replaced by a new `revoked` message with its own key, pointing back at the
   * deleted one (checked on the real page, 2026-12-03).
   */
  shownKey?: string;
  /** The Chat the deletion came in: it only counts for a kept message of that Chat. */
  chatId: string;
  at: number;
}

/** How long a Kept Message that wasn't deleted is kept, from when it was sent: past WhatsApp's limit for deleting for everyone (about two days). */
export const keepForMs = 3 * 24 * 60 * 60 * 1000;

/** Media bigger than this is not downloaded (runtime messages carry it as base64, at most 64 MB). */
export const maxMediaBytes = 40 * 1024 * 1024;

/**
 * Message types that are not kept: notifications and WhatsApp's own
 * bookkeeping. Everything else is (a bot's `rich_response`, `interactive`,
 * and types WhatsApp adds later), so no kind of message is missed.
 */
export const skippedTypes = [
  'revoked',
  'protocol',
  'ciphertext',
  'e2e_notification',
  'gp2',
  'notification',
  'notification_template',
  'broadcast_notification',
  'newsletter_notification',
  'call_log',
  'pinned_message',
  'biz_content_placeholder',
  'reaction',
  'poll_update',
  'keep_in_chat',
  'debug',
  'unknown',
];

/** The message key in a bubble's `data-id`: the whole of it on current WhatsApp Web, `true_<chat>_<key>[_<member>]` on older pages. */
export function keyOfDataId(dataId: string): string {
  if (!/^(true|false)_/.test(dataId)) return dataId;
  const parts = dataId.split('_');
  // parts: [true|false, chat@server, key, member@server?]; the key is the first part after the Chat without an "@".
  return parts.slice(2).find((part) => !part.includes('@')) ?? dataId;
}

/** A short, readable label for a message type, for media without a preview. */
export function typeLabel(type: string): string {
  const labels: Record<string, string> = {
    chat: 'Message',
    image: 'Photo',
    video: 'Video',
    ptt: 'Voice message',
    audio: 'Audio',
    document: 'Document',
    sticker: 'Sticker',
    location: 'Location',
    vcard: 'Contact',
    multi_vcard: 'Contacts',
    poll_creation: 'Poll',
    rich_response: 'Bot reply',
    album: 'Album',
    interactive: 'Message',
  };
  return labels[type] ?? type;
}
