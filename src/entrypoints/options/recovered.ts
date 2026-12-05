/**
 * The options page's "Deleted messages" card (see docs/adr/0007): the Keep
 * switch, whether the Message Probe works, and every Recovered Message,
 * newest deletion first. Reads the extension's IndexedDB directly (same
 * origin as the background worker).
 */
import { typeLabel } from '../../core/kept/kept-message';
import { createSettingsStore } from '../../extension/settings';
import { createTranslationStore, settingsStorageKey } from '../../core/translation/store';
import { createKeptStore, probeStatusKey, recoveredKeysKey, type ProbeStatus, type Recovered } from '../../extension/kept-store';
import { mediaElement, textOf } from '../../whatsapp-web/recovered-messages';

const time = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const megabytes = (bytes: number) => (bytes < 100 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

export function showRecoveredMessages(doc: Document): void {
  const $ = <T extends HTMLElement>(id: string) => doc.getElementById(id) as T;
  const keep = $<HTMLInputElement>('keep-messages');
  const status = $('keep-status');
  const usage = $('keep-usage');
  const removeAll = $<HTMLButtonElement>('remove-all-recovered');
  const list = $<HTMLUListElement>('recovered-list');
  const allKept = $<HTMLDetailsElement>('all-kept');
  const allKeptList = $('all-kept-list');
  const allKeptEmpty = $('all-kept-empty');
  const store = createKeptStore();
  const settings = createSettingsStore();
  let urls: string[] = [];
  let shown: Recovered[] = [];

  const keepOwn = $<HTMLInputElement>('keep-own-messages');
  settings.watch((current) => {
    keep.checked = current.keepMessages;
    keepOwn.checked = current.keepOwnMessages;
  });
  keep.addEventListener('change', () => void settings.update({ keepMessages: keep.checked }));
  keepOwn.addEventListener('change', () => void settings.update({ keepOwnMessages: keepOwn.checked }));

  // Sending them to Telegram: a setting of this browser only, next to the bot's (chrome.storage.local).
  const forward = $<HTMLInputElement>('forward-deleted');
  const forwardStatus = $('forward-deleted-status');
  const translation = createTranslationStore(chrome.storage.local);
  async function showForwarding() {
    const { forwardDeleted, telegramToken, telegramChatId } = await translation.settings();
    forward.checked = forwardDeleted;
    const linked = Boolean(telegramToken && telegramChatId);
    forwardStatus.className = forwardDeleted && !linked ? 'note warn' : 'note';
    forwardStatus.textContent = !forwardDeleted ? '' : linked ? 'Sending deleted messages to Telegram from this browser.' : 'Link a Telegram chat under Auto-translation first: nothing is sent until then.';
  }
  forward.addEventListener('change', () => void translation.updateSettings({ forwardDeleted: forward.checked }));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && settingsStorageKey in changes) void showForwarding();
  });
  void showForwarding();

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
    list.replaceChildren(...recovered.map(item));
    if (allKept.open) await renderAll();
  }

  /** One message: its Chat and sender, times, media and text, and Remove. */
  function item(message: Recovered): HTMLLIElement {
    const item = doc.createElement('li');
    const head = doc.createElement('div');
    head.className = 'recovered-head';
    const chat = doc.createElement('span');
    chat.className = 'chat';
    chat.textContent = message.chatName === message.sender ? message.chatName : `${message.sender} · ${message.chatName}`;
    const when = doc.createElement('span');
    when.className = 'when';
    when.textContent = `sent ${time(message.sentAt)}${message.deletedAt !== undefined ? `, deleted ${time(message.deletedAt)}` : ''}`;
    if (message.deletedAt !== undefined) item.classList.add('deleted');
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
    body.append(...textOf(doc, message));
    item.append(head, body);
    return item;
  }

  /** Every kept message, by Chat (the Chat with the newest message first), newest first within each. */
  async function renderAll() {
    const kept = await store.all();
    const chats = new Map<string, Recovered[]>();
    for (const message of kept) chats.set(message.chatId, [...(chats.get(message.chatId) ?? []), message]);
    allKeptList.replaceChildren(
      ...Array.from(chats.values(), (messages) => {
        const group = doc.createElement('section');
        group.className = 'kept-chat';
        const heading = doc.createElement('h3');
        heading.textContent = `${messages[0]!.chatName} (${messages.length})`;
        const list = doc.createElement('ul');
        list.className = 'recovered-list';
        list.append(...messages.map(item));
        group.append(heading, list);
        return group;
      }),
    );
    allKeptEmpty.hidden = kept.length > 0;
  }

  allKept.addEventListener('toggle', () => {
    if (allKept.open) void renderAll();
    else allKeptList.replaceChildren();
  });
  $('refresh-kept').addEventListener('click', () => void render());

  removeAll.addEventListener('click', () => void store.remove(shown.map((message) => message.key)).then(render));

  void chrome.storage.local.get(probeStatusKey).then((stored) => showStatus(stored[probeStatusKey] as ProbeStatus | undefined));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (probeStatusKey in changes) showStatus(changes[probeStatusKey].newValue as ProbeStatus | undefined);
    if (recoveredKeysKey in changes) void render();
  });
  void render();
}
