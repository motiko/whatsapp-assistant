/**
 * The options page's "Deleted messages" card (see docs/adr/0007): the Keep
 * switch, whether the Message Probe works, and every Recovered Message,
 * newest deletion first. Reads the extension's IndexedDB directly (same
 * origin as the background worker).
 */
import { typeLabel } from '../../core/kept/kept-message';
import { createSettingsStore } from '../../extension/settings';
import { createKeptStore, probeStatusKey, recoveredKeysKey, type ProbeStatus, type Recovered } from '../../extension/kept-store';
import { mediaElement } from '../../whatsapp-web/recovered-messages';

const time = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const megabytes = (bytes: number) => (bytes < 100 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

export function showRecoveredMessages(doc: Document): void {
  const $ = <T extends HTMLElement>(id: string) => doc.getElementById(id) as T;
  const keep = $<HTMLInputElement>('keep-messages');
  const status = $('keep-status');
  const usage = $('keep-usage');
  const removeAll = $<HTMLButtonElement>('remove-all-recovered');
  const list = $<HTMLUListElement>('recovered-list');
  const store = createKeptStore();
  const settings = createSettingsStore();
  let urls: string[] = [];
  let shown: Recovered[] = [];

  settings.watch((current) => {
    keep.checked = current.keepMessages;
  });
  keep.addEventListener('change', () => void settings.update({ keepMessages: keep.checked }));

  function showStatus(value: ProbeStatus | undefined) {
    status.className = 'note';
    if (!value) {
      status.textContent = 'Open or reload WhatsApp Web to start keeping messages.';
      return;
    }
    if (value.ok) {
      status.textContent = `Keeping messages in WhatsApp Web (since ${time(value.at)}).`;
      status.classList.add('ok');
    } else {
      status.textContent = `Not keeping messages: ${value.detail ?? 'unknown reason'}.`;
      if (value.detail !== 'keeping is off') status.classList.add('warn');
    }
  }

  async function render() {
    const [recovered, used] = await Promise.all([store.recovered(), store.usage()]);
    for (const url of urls) URL.revokeObjectURL(url);
    urls = [];
    shown = recovered;
    usage.textContent = `${used.kept} message${used.kept === 1 ? '' : 's'} kept (${megabytes(used.bytes)} of media), ${used.recovered} recovered.`;
    removeAll.hidden = recovered.length === 0;
    list.replaceChildren(
      ...recovered.map((message) => {
        const item = doc.createElement('li');
        const head = doc.createElement('div');
        head.className = 'recovered-head';
        const chat = doc.createElement('span');
        chat.className = 'chat';
        chat.textContent = message.chatName === message.sender ? message.chatName : `${message.sender} · ${message.chatName}`;
        const when = doc.createElement('span');
        when.className = 'when';
        when.textContent = `sent ${time(message.sentAt)}, deleted ${time(message.deletedAt!)}`;
        const remove = doc.createElement('button');
        remove.type = 'button';
        remove.className = 'remove';
        remove.textContent = 'Remove';
        remove.addEventListener('click', () => void store.remove([message.key]).then(render));
        head.append(chat, when, remove);

        const body = doc.createElement('div');
        body.className = 'recovered-body';
        let mediaUrl: string | undefined;
        if (message.blob) {
          mediaUrl = URL.createObjectURL(message.blob);
          urls.push(mediaUrl);
        }
        const media = mediaElement(doc, { ...message, ...(mediaUrl ? { mediaUrl } : {}) });
        if (media) {
          if (!mediaUrl) media.className = 'media-note';
          body.append(media);
          if (mediaUrl && !(media instanceof HTMLAnchorElement) && !media.querySelector('a')) {
            const download = doc.createElement('a');
            download.href = mediaUrl;
            download.download = message.media?.fileName ?? `${typeLabel(message.type)} ${message.key}`;
            download.textContent = 'Download';
            body.append(download);
          }
        }
        if (message.text) body.append(doc.createTextNode(message.text));
        else if (!message.media) body.append(doc.createTextNode(typeLabel(message.type)));
        item.append(head, body);
        return item;
      }),
    );
  }

  removeAll.addEventListener('click', () => void store.remove(shown.map((message) => message.key)).then(render));

  void chrome.storage.local.get(probeStatusKey).then((stored) => showStatus(stored[probeStatusKey] as ProbeStatus | undefined));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (probeStatusKey in changes) showStatus(changes[probeStatusKey].newValue as ProbeStatus | undefined);
    if (recoveredKeysKey in changes) void render();
  });
  void render();
}
