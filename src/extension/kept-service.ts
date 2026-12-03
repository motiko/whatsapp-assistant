/**
 * The background worker's side of Kept and Recovered Messages (see
 * docs/adr/0007): stores what WhatsApp Web's content script hands over, and
 * hands Recovered Messages back to show in place. Nothing is sent anywhere.
 */
import { fromBase64, toBase64 } from '../whatsapp-web/media-crypto';
import { createKeptStore } from './kept-store';
import { isKeptRequest, type KeptGetAnswer, type KeptRequest } from './messages';

/** How often, at most, old Kept Messages are dropped. */
const pruneEveryMs = 10 * 60 * 1000;

export function serveKeptMessages(): void {
  const store = createKeptStore();
  let prunedAt = 0;

  async function handle(request: KeptRequest): Promise<Record<string, unknown>> {
    switch (request.type) {
      case 'kept/seen': {
        const want = await store.add(request.seen);
        if (Date.now() - prunedAt > pruneEveryMs) {
          prunedAt = Date.now();
          await store.prune();
        }
        return { ok: true, want };
      }
      case 'kept/media':
        if ('failed' in request.media) await store.mediaFailed(request.key, request.media.failed);
        else await store.putMedia(request.key, new Blob([fromBase64(request.media.base64)], { type: request.media.mimeType }));
        return { ok: true };
      case 'kept/deleted':
        return { ok: true, marked: await store.markDeleted(request.deletions) };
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
