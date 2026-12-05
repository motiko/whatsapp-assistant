import { describe, expect, test } from 'vitest';
import { createDeletedForwarder, type ForwarderStore } from './deleted-forwarder';
import type { Forwarded, StoredMessage } from './kept-message';
import type { Telegram } from '../translation/telegram';

const now = Date.UTC(2026, 11, 5, 12);
const minute = 60_000;

type Message = StoredMessage & { blob?: Blob };

/** Recovered Messages in memory, as the Kept Store keeps them. */
function memoryStore(messages: Message[]): ForwarderStore & { messages: Message[] } {
  return {
    messages,
    async recovered() {
      return messages.filter((message) => message.deletedAt !== undefined).sort((a, b) => b.deletedAt! - a.deletedAt!);
    },
    async setForwarded(key: string, forwarded: Forwarded) {
      const index = messages.findIndex((message) => message.key === key);
      messages[index] = { ...messages[index]!, forwarded };
    },
  };
}

/** A Telegram that records what was sent to it. */
function fakeTelegram() {
  const sent: { chatId: string; html?: string; file?: { as: string; fileName?: string; caption?: string; type: string }; replyTo?: number }[] = [];
  let failing = false;
  let nextId = 100;
  const telegram: Pick<Telegram, 'sendMessage' | 'sendFile'> = {
    async sendMessage(chatId, html, options = {}) {
      if (failing) throw new Error('Telegram is down');
      sent.push({ chatId, html, ...(options.replyTo ? { replyTo: options.replyTo } : {}) });
      return nextId++;
    },
    async sendFile(chatId, file, options) {
      if (failing) throw new Error('Telegram is down');
      const { replyTo, ...rest } = options;
      sent.push({ chatId, file: { ...rest, type: file.type }, ...(replyTo ? { replyTo } : {}) });
      return nextId++;
    },
  };
  return { telegram, sent, fail: (on: boolean) => (failing = on) };
}

const deletedText = (key: string, extra: Partial<Message> = {}): Message => ({
  key,
  chatId: 'family@g.us',
  chatName: 'Family',
  sender: 'Contact A',
  sentAt: now - 10 * minute,
  type: 'chat',
  text: `text ${key}`,
  deletedAt: now - minute,
  ...extra,
});

function setup(messages: Message[], linked = true) {
  const store = memoryStore(messages);
  const tg = fakeTelegram();
  const forwarder = createDeletedForwarder({
    store,
    target: async () => (linked ? { telegram: tg.telegram, chatId: '42' } : undefined),
    now: () => now,
    formatTime: (ms) => `${(ms - now) / minute}m`,
  });
  return { store, tg, forwarder };
}

describe('sending deleted messages to Telegram', () => {
  test('sends a deleted message with its Chat, sender, times and text, once', async () => {
    const { tg, forwarder } = setup([deletedText('A'), deletedText('KEPT', { deletedAt: undefined })]);

    await forwarder.forward();
    await forwarder.forward();

    expect(tg.sent).toEqual([
      { chatId: '42', html: '🗑 <b>Contact A</b> in <b>Family</b> deleted a message\nSent -10m, deleted -1m\n\ntext A' },
    ]);
  });

  test('a contact’s own Chat is named once, and the text is escaped and shows what it said before an edit', async () => {
    const { tg, forwarder } = setup([
      deletedText('A', { chatId: 'joy@c.us', chatName: 'Joy', sender: 'Joy', text: 'x < y & z', originalText: 'first' }),
    ]);

    await forwarder.forward();

    expect(tg.sent[0]!.html).toBe('🗑 <b>Joy</b> deleted a message\nSent -10m, deleted -1m\n\nx &lt; y &amp; z\n\n<i>Before it was edited:</i>\nfirst');
  });

  test('sends its media as a reply, also when the media arrives after the deletion', async () => {
    const photo = deletedText('P', { type: 'image', text: 'caption', media: { mimeType: 'image/jpeg', size: 3 }, mediaState: 'pending' });
    const { store, tg, forwarder } = setup([photo]);

    await forwarder.forward();
    expect(tg.sent).toHaveLength(1);

    store.messages[0] = { ...store.messages[0]!, mediaState: 'kept', blob: new Blob(['abc'], { type: 'image/jpeg' }) };
    await forwarder.forward();
    await forwarder.forward();

    expect(tg.sent).toEqual([
      { chatId: '42', html: '🗑 <b>Contact A</b> in <b>Family</b> deleted a photo\nSent -10m, deleted -1m\n\ncaption' },
      { chatId: '42', file: { as: 'photo', type: 'image/jpeg' }, replyTo: 100 },
    ]);
  });

  test('sends each kind of media the way Telegram shows it best', async () => {
    const file = (type: string, mimeType: string, size = 3, fileName?: string) =>
      deletedText(type, {
        type,
        text: undefined,
        media: { mimeType, size, ...(fileName ? { fileName } : {}) },
        mediaState: 'kept',
        blob: new Blob(['x'.repeat(size)], { type: mimeType }),
      });
    const { tg, forwarder } = setup([
      file('ptt', 'audio/ogg; codecs=opus'),
      file('video', 'video/mp4'),
      file('document', 'application/pdf', 3, 'contract.pdf'),
      file('sticker', 'image/webp'),
    ]);

    await forwarder.forward();

    const files = tg.sent.filter((sent) => sent.file).map((sent) => `${sent.file!.as} ${sent.file!.fileName ?? ''}`.trim());
    expect(files.sort()).toEqual(['document contract.pdf', 'document sticker.webp', 'video', 'voice']);
  });

  test('says why media could not be kept', async () => {
    const { tg, forwarder } = setup([
      deletedText('V', { type: 'video', text: undefined, media: { mimeType: 'video/mp4', size: 50e6 }, mediaState: { failed: 'over 40 MB' } }),
    ]);

    await forwarder.forward();

    expect(tg.sent).toEqual([{ chatId: '42', html: '🗑 <b>Contact A</b> in <b>Family</b> deleted a video\nSent -10m, deleted -1m\n\n<i>The video could not be kept: over 40 MB</i>' }]);
  });

  test('sends nothing unless it is on and a Telegram chat is linked, nor what was deleted over a day ago', async () => {
    expect((await run(setup([deletedText('A')], false))).sent).toEqual([]);
    expect((await run(setup([deletedText('OLD', { deletedAt: now - 25 * 60 * minute })]))).sent).toEqual([]);

    async function run({ tg, forwarder }: ReturnType<typeof setup>) {
      await forwarder.forward();
      return tg;
    }
  });

  test('tries again later when Telegram fails, in the order they were deleted', async () => {
    const { tg, forwarder } = setup([deletedText('LATER', { deletedAt: now - minute }), deletedText('EARLIER', { deletedAt: now - 2 * minute })]);
    tg.fail(true);

    await expect(forwarder.forward()).rejects.toThrow('Telegram is down');
    tg.fail(false);
    await forwarder.forward();

    expect(tg.sent.map((sent) => sent.html!.split('\n').at(-1))).toEqual(['text EARLIER', 'text LATER']);
  });

  test('sends each message once when asked again before it is done', async () => {
    const { tg, forwarder } = setup([deletedText('A')]);

    await Promise.all([forwarder.forward(), forwarder.forward(), forwarder.forward()]);

    expect(tg.sent).toHaveLength(1);
  });
});
