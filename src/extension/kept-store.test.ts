import { describe, expect, test } from 'vitest';
import type { KeptMessage } from '../core/kept/kept-message';
import { createKeptStore } from './kept-store';

const now = Date.UTC(2026, 11, 3, 12);
const day = 24 * 3600 * 1000;
let n = 0;

function setup() {
  const announced: string[][] = [];
  const store = createKeptStore({ name: `kept-test-${n++}-${Math.random()}`, now: () => now, recoveredChanged: (keys) => void announced.push(keys) });
  return { store, announced };
}

const text = (key: string, sentAt = now - 60_000): KeptMessage => ({ key, chatId: 'joy@c.us', chatName: 'Joy', sender: 'Joy', sentAt, type: 'chat', text: `text ${key}` });
const photo = (key: string): KeptMessage => ({ ...text(key), type: 'image', text: undefined, media: { mimeType: 'image/jpeg', size: 3 } });

describe('Kept Messages', () => {
  test('keeps each message once and asks for media it lacks', async () => {
    const { store } = setup();
    expect(await store.add([{ message: text('A'), hasMedia: false }, { message: photo('P'), hasMedia: true }])).toEqual(['P']);
    // Seen again (WhatsApp Web reloaded): the media is still wanted, the message not kept twice.
    expect(await store.add([{ message: text('A'), hasMedia: false }, { message: photo('P'), hasMedia: true }])).toEqual(['P']);
    await store.putMedia('P', new Blob(['abc'], { type: 'image/jpeg' }));
    expect(await store.add([{ message: photo('P'), hasMedia: true }])).toEqual([]);
    expect(await store.usage()).toEqual({ kept: 2, recovered: 0, bytes: 3 });
  });

  test('a deleted message becomes a Recovered Message, with its media', async () => {
    const { store, announced } = setup();
    await store.add([{ message: text('A'), hasMedia: false }, { message: photo('P'), hasMedia: true }, { message: text('B'), hasMedia: false }]);
    await store.putMedia('P', new Blob(['abc'], { type: 'image/jpeg' }));

    expect(await store.markDeleted([{ key: 'A', chatId: 'joy@c.us', at: now - 10 }, { key: 'P', chatId: 'joy@c.us', at: now }, { key: 'UNKNOWN', chatId: 'joy@c.us', at: now }])).toBe(2);
    // A second report of the same deletion changes nothing.
    expect(await store.markDeleted([{ key: 'A', chatId: 'joy@c.us', at: now }])).toBe(0);

    const recovered = await store.recovered();
    expect(recovered.map((m) => m.key)).toEqual(['P', 'A']);
    expect(await recovered[0]!.blob?.text()).toBe('abc');
    expect(recovered[1]).toMatchObject({ text: 'text A', deletedAt: now - 10 });
    expect(announced.at(-1)?.sort()).toEqual(['A', 'P']);
  });

  test('remembers what of a Recovered Message was sent to Telegram', async () => {
    const { store } = setup();
    await store.add([{ message: text('A'), hasMedia: false }]);
    await store.markDeleted([{ key: 'A', chatId: 'joy@c.us', at: now }]);

    await store.setForwarded('A', { messageId: 7, media: false });

    expect((await store.recovered())[0]).toMatchObject({ key: 'A', forwarded: { messageId: 7, media: false } });
  });

  test("a message replaced by a placeholder with its own key is shown under the placeholder's key", async () => {
    const { store, announced } = setup();
    await store.add([{ message: text('ORIGINAL'), hasMedia: false }]);
    expect(await store.markDeleted([{ key: 'ORIGINAL', shownKey: 'PLACEHOLDER', chatId: 'joy@c.us', at: now }])).toBe(1);
    expect(announced.at(-1)).toEqual(['PLACEHOLDER']);
    expect((await store.get(['PLACEHOLDER'])).map((m) => m.text)).toEqual(['text ORIGINAL']);
    expect((await store.get(['ORIGINAL'])).map((m) => m.shownKey)).toEqual(['PLACEHOLDER']);

    // A placeholder key naming another kept message is not taken.
    await store.add([{ message: text('SECOND'), hasMedia: false }, { message: text('OTHER'), hasMedia: false }]);
    await store.markDeleted([{ key: 'SECOND', shownKey: 'OTHER', chatId: 'joy@c.us', at: now }]);
    expect((await store.get(['OTHER'])).map((m) => m.text)).toEqual(['text OTHER']);
    expect(announced.at(-1)?.sort()).toEqual(['PLACEHOLDER', 'SECOND']);
  });

  test('drops messages not deleted after 3 days, keeps Recovered Messages until removed', async () => {
    const { store, announced } = setup();
    await store.add([
      { message: text('OLD', now - 4 * day), hasMedia: false },
      { message: text('GONE', now - 4 * day), hasMedia: false },
      { message: text('NEW'), hasMedia: false },
    ]);
    await store.markDeleted([{ key: 'GONE', chatId: 'joy@c.us', at: now - 3 * day }]);

    await store.prune();
    expect((await store.get(['OLD', 'GONE', 'NEW'])).map((m) => m.key).sort()).toEqual(['GONE', 'NEW']);

    await store.remove(['GONE']);
    expect(await store.recovered()).toEqual([]);
    expect(announced.at(-1)).toEqual([]);
  });

  test('a deletion only counts in the message\'s own Chat', async () => {
    const { store } = setup();
    await store.add([{ message: text('A'), hasMedia: false }]);
    expect(await store.markDeleted([{ key: 'A', chatId: 'mallory@c.us', at: now }])).toBe(0);
    expect(await store.recovered()).toEqual([]);
  });

  test('refuses media over the cap, whatever size the message stated', async () => {
    const { store } = setup();
    await store.add([{ message: photo('P'), hasMedia: true }]);
    await expect(store.putMedia('P', new Blob([new Uint8Array(40 * 1024 * 1024 + 1)]))).rejects.toThrow(/too large/);
  });

  test('lists every kept message, newest sent first, deleted or not', async () => {
    const { store } = setup();
    await store.add([{ message: text('OLDER', now - 2 * day), hasMedia: false }, { message: text('NEWER'), hasMedia: false }]);
    await store.markDeleted([{ key: 'OLDER', chatId: 'joy@c.us', at: now }]);
    const all = await store.all();
    expect(all.map((m) => [m.key, m.deletedAt !== undefined])).toEqual([['NEWER', false], ['OLDER', true]]);
  });

  test('keeps the latest text of an edited message, and its first version', async () => {
    const { store } = setup();
    await store.add([{ message: text('A'), hasMedia: false }]);
    await store.add([{ message: { ...text('A'), text: 'second' }, hasMedia: false }]);
    await store.add([{ message: { ...text('A'), text: 'third' }, hasMedia: false }]);
    expect((await store.get(['A']))[0]).toMatchObject({ text: 'third', originalText: 'text A' });
    // Once deleted, the text stays as it was.
    await store.markDeleted([{ key: 'A', chatId: 'joy@c.us', at: now }]);
    await store.add([{ message: { ...text('A'), text: undefined }, hasMedia: false }]);
    expect((await store.get(['A']))[0]).toMatchObject({ text: 'third' });
  });

  test('notes media that could not be had', async () => {
    const { store } = setup();
    await store.add([{ message: photo('P'), hasMedia: true }, { message: photo('V'), hasMedia: false, noMedia: 'view-once media is not kept' }]);
    await store.mediaFailed('P', "WhatsApp's media server answered 403");
    const found = await store.get(['P', 'V']);
    expect(found.find((m) => m.key === 'P')?.mediaState).toEqual({ failed: "WhatsApp's media server answered 403" });
    expect(found.find((m) => m.key === 'V')?.mediaState).toEqual({ failed: 'view-once media is not kept' });
  });
});
