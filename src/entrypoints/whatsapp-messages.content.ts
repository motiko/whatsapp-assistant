import { installMessageProbe } from '../whatsapp-web/message-probe';

/**
 * The Message Probe, in WhatsApp Web's own world: it reads WhatsApp Web's
 * message store, to keep messages and recover deleted ones. It does nothing
 * until the content script starts it. See `message-probe.ts` and
 * docs/adr/0007.
 */
export default defineContentScript({
  matches: ['https://web.whatsapp.com/*'],
  world: 'MAIN',
  runAt: 'document_start',
  main() {
    installMessageProbe(window);
  },
});
