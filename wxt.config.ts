import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { defineConfig } from 'wxt';

/**
 * Unique per build. Baked into the code as __BUILD_ID__ and written to
 * `build-id.txt` next to the manifest: the running (unpacked) extension
 * compares the two and reloads itself, and WhatsApp Web, when a newer build
 * lands in its folder (see src/extension/self-reload.ts).
 */
const buildId = String(Date.now());

// See https://wxt.dev/api/config.html
export default defineConfig({
  srcDir: 'src',
  manifest: {
    name: 'WhatsApp Assistant',
    // Fixes the extension id (hmoffnnoppecdefnjgmchpopopmnhlpj) wherever it is loaded unpacked from, so
    // chrome.storage.sync (hidden profile pics) syncs between computers. Only the public key; the
    // private one isn't needed to load it unpacked.
    key: 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA4oT1vslg62n35BiabILOlTAYJQSbsy6u/Ukms/gT+lBbM85qpTJTGGFGjgTxhi/UET2k5X7sRFaaC0QtQ57dJkeLb4Av+kR0JJqr+t2DuNeo6/CZfGjJcHOPmA3D5INBcbXI0+0Ho5iJZpOkroC6fVZ6l/G9uSQU8ZKhrx4TYyRPsd5NTvx+bGlM3zXXq8o3SP2+NQYRRGzIYZwBZDgJBiB3/T9j9jJnJ+hR9H2ciLYjtvjDHmQM1lQXuwO2iELPZ9MkHkyTg5HG8zJ2rFYFE+Ea24M7sNT2hEUoaSEZHCOpg65AERibtGFMP/d6ZGFWcqI5qQ/UdJSv8w7/gUH8awIDAQAB',
    description: 'Makes Chat Records of WhatsApp Web Chats, translates Chats through a Telegram bot, and recovers deleted messages.',
    // api.telegram.org: the auto-translation bot. translate.googleapis.com:
    // the default (free) translator. See docs/adr/0005.
    host_permissions: ['https://web.whatsapp.com/*', 'https://api.telegram.org/*', 'https://translate.googleapis.com/*'],
    // The LLM translator's API, whatever host the user configures; asked for
    // on the options page, for that one origin only.
    optional_host_permissions: ['https://*/*'],
    // debugger: captures the WhatsApp tab with Page.captureScreenshot, also
    // while it is in the background, and keeps it rendering meanwhile; attached
    // only for the length of one Chat Record (see docs/adr/0004).
    // clipboardWrite: writing the PNG to the clipboard.
    // storage: chrome.storage.session, for pending Continuations (ids and
    // dates only; in memory, cleared when Chrome closes); chrome.storage.local
    // for the translation settings and bot state; chrome.storage.sync for the
    // WhatsApp Web settings (hidden profile pics, src/extension/settings.ts).
    // No `downloads`: Download clicks a download link in the content script,
    // which needs no permission (see src/extension/download.ts).
    // alarms: restarts the Telegram bot's polling after Chrome stops the worker.
    // unlimitedStorage: Kept Messages and their media, in the extension's
    // IndexedDB, kept 3 days (deleted ones until removed), see docs/adr/0007.
    permissions: ['debugger', 'clipboardWrite', 'storage', 'alarms', 'unlimitedStorage'],
    action: { default_title: 'WhatsApp Assistant: Chat Record' },
  },
  vite: () => ({
    define: { __BUILD_ID__: JSON.stringify(buildId) },
  }),
  hooks: {
    'build:done': async (wxt) => {
      await writeFile(join(wxt.config.outDir, 'build-id.txt'), buildId);
    },
  },
});
