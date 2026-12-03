/**
 * Recovered Messages shown in place (see docs/adr/0007): under each "This
 * message was deleted" bubble whose message was kept, a box with what it
 * said or sent, marked as recovered. Found by the message key in the
 * bubble's `data-id`; added again when WhatsApp Web re-renders the bubble.
 *
 * The boxes are not WhatsApp Web's pixels, so they are hidden (taking no
 * space) for the whole of a Chat Record run (ADR-0002).
 */
import { keyOfDataId, typeLabel, type StoredMessage } from '../core/kept/kept-message';
import { selectors } from './selectors';

export const recoveredClass = 'wa-assistant-recovered';
const styleId = 'wa-assistant-recovered-style';
const hiddenStyleId = 'wa-assistant-recovered-hidden';

/** A Recovered Message to show, its media as a URL the page can load. */
export type ShownMessage = StoredMessage & { mediaUrl?: string };

export interface RecoveredView {
  /** The keys of the Recovered Messages (from storage); boxes of others are removed. */
  setKeys(keys: string[]): void;
  /** Hides every box, taking no space, or shows them again. */
  setHidden(hidden: boolean): void;
  /** Looks for bubbles to fill in now (also done on every change to the page). */
  refresh(): void;
  stop(): void;
}

export function createRecoveredView(doc: Document, options: { load(keys: string[]): Promise<ShownMessage[]> }): RecoveredView {
  let keys = new Set<string>();
  const loaded = new Map<string, Promise<ShownMessage | undefined>>();
  addStyle(doc);

  function load(key: string): Promise<ShownMessage | undefined> {
    let found = loaded.get(key);
    if (!found) {
      found = options.load([key]).then(
        (messages) => messages.find((message) => message.key === key || message.shownKey === key),
        () => {
          loaded.delete(key); // tried again on the next change
          return undefined;
        },
      );
      loaded.set(key, found);
    }
    return found;
  }

  function refresh() {
    for (const box of doc.querySelectorAll<HTMLElement>(`.${recoveredClass}`)) {
      if (!keys.has(box.dataset.key ?? '')) box.remove();
    }
    if (!keys.size) return;
    for (const bubble of doc.querySelectorAll<HTMLElement>(`${selectors.conversationPane} ${selectors.message}`)) {
      const key = keyOfDataId(bubble.dataset.id ?? '');
      if (!keys.has(key) || bubble.querySelector(`:scope > .${recoveredClass}`)) continue;
      // A placeholder at once, so a second refresh doesn't add another.
      const box = doc.createElement('div');
      box.className = recoveredClass;
      box.dataset.key = key;
      bubble.append(box);
      void load(key).then((message) => {
        if (message) fill(box, message);
        else box.remove();
      });
    }
  }

  let scheduled = false;
  const observer = new MutationObserver((mutations) => {
    // Our own boxes changing doesn't need another look.
    if (mutations.every((mutation) => (mutation.target as Element).closest?.(`.${recoveredClass}`))) return;
    if (scheduled) return;
    scheduled = true;
    (doc.defaultView ?? window).setTimeout(() => {
      scheduled = false;
      refresh();
    }, 150);
  });
  observer.observe(doc.body ?? doc.documentElement, { childList: true, subtree: true });

  return {
    setKeys(next) {
      keys = new Set(next);
      for (const key of loaded.keys()) if (!keys.has(key)) loaded.delete(key);
      refresh();
    },
    setHidden(hidden) {
      const existing = doc.getElementById(hiddenStyleId);
      if (!hidden) {
        existing?.remove();
        return;
      }
      if (existing) return;
      const style = doc.createElement('style');
      style.id = hiddenStyleId;
      style.textContent = `.${recoveredClass} { display: none !important; }`;
      (doc.head ?? doc.documentElement).append(style);
    },
    refresh,
    stop() {
      observer.disconnect();
      for (const box of doc.querySelectorAll(`.${recoveredClass}`)) box.remove();
    },
  };
}

function addStyle(doc: Document) {
  if (doc.getElementById(styleId)) return;
  const style = doc.createElement('style');
  style.id = styleId;
  style.textContent = `
.${recoveredClass} {
  margin: 4px 0 6px; padding: 6px 10px; max-width: min(420px, 70%);
  border: 1px solid rgba(217, 119, 6, 0.45); border-radius: 6px;
  background: rgba(217, 119, 6, 0.10); color: inherit;
  font-size: 13.5px; line-height: 1.4; white-space: pre-wrap; overflow-wrap: anywhere;
}
.${recoveredClass}:empty { display: none; }
.${recoveredClass} .wa-assistant-recovered-label { display: block; font-size: 11.5px; font-weight: 600; color: #b45309; margin-bottom: 2px; }
.${recoveredClass} img, .${recoveredClass} video { display: block; max-width: 100%; max-height: 320px; border-radius: 4px; margin-top: 4px; }
.${recoveredClass} audio { display: block; width: 100%; margin-top: 4px; }
.${recoveredClass} a { color: inherit; text-decoration: underline; }
.${recoveredClass} .wa-assistant-first-version { margin-top: 4px; opacity: 0.75; font-size: 12.5px; }
`;
  (doc.head ?? doc.documentElement).append(style);
}

const time = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });

/** Fills a box with a Recovered Message. */
export function fill(box: HTMLElement, message: ShownMessage) {
  const doc = box.ownerDocument;
  box.replaceChildren();
  const label = doc.createElement('span');
  label.className = 'wa-assistant-recovered-label';
  label.textContent = `Recovered · deleted ${message.deletedAt ? time(message.deletedAt) : ''}`.trim();
  box.append(label);
  box.append(mediaElement(doc, message) ?? '');
  box.append(...textOf(doc, message));
}

/** A message's text, with its first version when it was edited; its type when it has neither text nor media. */
export function textOf(doc: Document, message: ShownMessage): Node[] {
  const nodes: Node[] = [];
  if (message.text) nodes.push(doc.createTextNode(message.text));
  else if (!message.media) nodes.push(doc.createTextNode(typeLabel(message.type)));
  if (message.originalText !== undefined && message.originalText !== message.text) {
    const first = doc.createElement('div');
    first.className = 'wa-assistant-first-version';
    first.textContent = `Edited. First version: ${message.originalText}`;
    nodes.push(first);
  }
  return nodes;
}

/** The media of a message as an element: a picture, a player, or a download link; a note when it wasn't kept. */
export function mediaElement(doc: Document, message: ShownMessage): HTMLElement | undefined {
  if (!message.media) return undefined;
  const url = message.mediaUrl;
  if (!url) {
    const note = doc.createElement('div');
    const why = typeof message.mediaState === 'object' ? message.mediaState.failed : message.mediaState === 'pending' ? 'not downloaded yet' : 'not kept';
    note.textContent = `${typeLabel(message.type)}: ${why}`;
    return note;
  }
  const mime = message.media.mimeType;
  if (message.type === 'image' || message.type === 'sticker' || mime.startsWith('image/')) {
    const img = doc.createElement('img');
    img.src = url;
    img.alt = typeLabel(message.type);
    return img;
  }
  if (message.type === 'video' || mime.startsWith('video/')) {
    const video = doc.createElement('video');
    video.src = url;
    video.controls = true;
    return video;
  }
  if (message.type === 'ptt' || message.type === 'audio' || mime.startsWith('audio/')) {
    const audio = doc.createElement('audio');
    audio.src = url;
    audio.controls = true;
    return audio;
  }
  const link = doc.createElement('a');
  link.href = url;
  link.download = message.media.fileName ?? 'document';
  link.textContent = `${typeLabel(message.type)}: ${message.media.fileName ?? mime}`;
  const wrap = doc.createElement('div');
  wrap.append(link);
  return wrap;
}
