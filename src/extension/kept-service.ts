/**
 * The background worker's side of Kept and Recovered Messages (see
 * docs/adr/0007): stores what WhatsApp Web's content script hands over, and
 * hands Recovered Messages back to show in place. They are sent nowhere,
 * except to the user's own Telegram chat when they turned that on.
 */
import { createDeletedForwarder } from '../core/kept/deleted-forwarder';
import { createTranslationStore } from '../core/translation/store';
import { createTelegram } from '../core/translation/telegram';
import { fromBase64, toBase64 } from '../whatsapp-web/media-crypto';
import { createKeptStore } from './kept-store';
import { isKeptRequest, type KeptGetAnswer, type KeptRequest } from './messages';

/** How often, at most, old Kept Messages are dropped. */
const pruneEveryMs = 10 * 60 * 1000;

export function serveKeptMessages(): void {
  const store = createKeptStore();
  const settings = createTranslationStore(chrome.storage.local);
  const forwarder = createDeletedForwarder({
    store,
    async target() {
      const { forwardDeleted, telegramToken, telegramChatId } = await settings.settings();
      return forwardDeleted && telegramToken && telegramChatId ? { telegram: createTelegram(telegramToken), chatId: telegramChatId } : undefined;
    },
  });
  const forward = () => void forwarder.forward().catch((error: unknown) => console.warn('[kept] sending to Telegram failed; tried again later', error));
  let prunedAt = 0;

  async function handle(request: KeptRequest): Promise<Record<string, unknown>> {
    switch (request.type) {
      case 'kept/seen': {
        const want = await store.add(request.seen);
        if (Date.now() - prunedAt > pruneEveryMs) {
          prunedAt = Date.now();
          await store.prune();
          forward(); // also retries what Telegram refused before
        }
        return { ok: true, want };
      }
      case 'kept/media':
        if ('failed' in request.media) await store.mediaFailed(request.key, request.media.failed);
        else await store.putMedia(request.key, new Blob([fromBase64(request.media.base64)], { type: request.media.mimeType }));
        // Media that came after its message was deleted follows it to Telegram.
        if ((await store.get([request.key])).some((message) => message.deletedAt !== undefined)) forward();
        return { ok: true };
      case 'kept/deleted': {
        const marked = await store.markDeleted(request.deletions);
        if (marked) forward();
        return { ok: true, marked };
      }
      case 'kept/get': {
        const found = await store.get(request.keys);
        const answer: KeptGetAnswer = {
          ok: true,
          messages: await Promise.all(
            found.map(async ({ blob, ...message }) => ({
              ...message,
              ...(blob ? { mediaBase64: toBase64(new Uint8Array(await blob.arrayBuffer())) } : {}),
            })),
          ),
        };
        return answer as unknown as Record<string, unknown>;
      }
    }
  }

  chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
    if (!isKeptRequest(message)) return false;
    handle(message).then(sendResponse, (error: unknown) => sendResponse({ ok: false, error: String(error) }));
    return true; // answered asynchronously
  });
}
