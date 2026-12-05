import { describe, expect, test } from 'vitest';
import { createSettingsStore, hiddenPhotos, learnPhotos, photosKept, type Settings } from './settings';
import { memoryArea } from './testing/memory-area';

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The settings with these people hidden, and the rest as by default. */
const hiding = (hiddenPeople: Settings['hiddenPeople']): Settings => ({ hiddenPeople, keepMessages: true, keepOwnMessages: false });

describe('settings', () => {
  test('no profile pic is hidden until the user hides one', async () => {
    const store = createSettingsStore(memoryArea(), memoryArea());

    expect(await store.get()).toEqual(hiding([]));
  });

  test('hides people one by one, each once, and shows them again', async () => {
    const store = createSettingsStore(memoryArea(), memoryArea());

    await store.setPersonHidden('Contact A', 'a.jpg', true);
    await store.setPersonHidden('Contact B', 'b.jpg', true);
    await store.setPersonHidden('Contact A', 'a2.jpg', true);
    expect(await store.get()).toEqual(
      hiding([
        { name: 'Contact B', photos: ['b.jpg'] },
        { name: 'Contact A', photos: ['a.jpg', 'a2.jpg'] },
      ]),
    );

    await store.setPersonHidden('Contact B', 'b.jpg', false);
    expect(await store.get()).toEqual(hiding([{ name: 'Contact A', photos: ['a.jpg', 'a2.jpg'] }]));
  });

  test('keeps the photos learned for hidden people, and nothing for others', async () => {
    const store = createSettingsStore(memoryArea(), memoryArea());
    await store.setPersonHidden('Contact A', 'a.jpg', true);

    await store.learnPhotos([
      { name: 'Contact A', photo: 'a-new.jpg' },
      { name: 'Contact B', photo: 'b.jpg' },
    ]);

    expect(await store.get()).toEqual(hiding([{ name: 'Contact A', photos: ['a.jpg', 'a-new.jpg'] }]));
  });

  test('tells a watcher the settings now and after each change', async () => {
    const stored = hiding([{ name: 'Contact A', photos: ['a.jpg'] }]);
    const store = createSettingsStore(memoryArea({ 'whatsappWeb.settings': stored }), memoryArea());
    const seen: Settings[] = [];

    store.watch((settings) => seen.push(settings));
    await settled();
    await store.update({ hiddenPeople: [] });

    expect(seen).toEqual([stored, hiding([])]);
  });

  test('falls back to the default for a malformed value, and drops older avatar settings', async () => {
    const read = (stored: unknown) => createSettingsStore(memoryArea({ 'whatsappWeb.settings': stored }), memoryArea()).get();

    expect(await read({ hiddenPeople: 'Contact A' })).toEqual(hiding([]));
    expect(await read({ hiddenPeople: [{ name: 'Contact A' }, { name: 'Contact B', photos: ['b.jpg', 3] }] })).toEqual(hiding([{ name: 'Contact B', photos: ['b.jpg'] }]));
    expect(await read({ hideAvatars: true, hiddenAvatars: ['a.jpg'] })).toEqual(hiding([]));
    expect(await read({ keepMessages: false, keepOwnMessages: true })).toEqual({ hiddenPeople: [], keepMessages: false, keepOwnMessages: true });
  });
});

describe('syncing', () => {
  test('moves settings an earlier version kept on this computer only to the synced area, once', async () => {
    const synced = memoryArea();
    const local = memoryArea({ 'whatsappWeb.settings': { hiddenPeople: [{ name: 'Contact A', photos: ['a.jpg'] }] } });
    const store = createSettingsStore(synced, local);

    expect(await store.get()).toEqual(hiding([{ name: 'Contact A', photos: ['a.jpg'] }]));
    expect(await synced.get('whatsappWeb.settings')).toEqual({
      'whatsappWeb.settings': hiding([{ name: 'Contact A', photos: ['a.jpg'] }]),
    });
    expect(await local.get('whatsappWeb.settings')).toEqual({});
  });

  test('prefers what is synced over what an earlier version left on this computer', async () => {
    const synced = memoryArea({ 'whatsappWeb.settings': { hiddenPeople: [] } });
    const local = memoryArea({ 'whatsappWeb.settings': { hiddenPeople: [{ name: 'Contact A', photos: ['a.jpg'] }] } });

    expect(await createSettingsStore(synced, local).get()).toEqual(hiding([]));
  });

  test("keeps only a person's newest photos, so the synced item stays small", async () => {
    const store = createSettingsStore(memoryArea(), memoryArea());
    await store.setPersonHidden('Contact A', 'a0.jpg', true);

    for (let i = 1; i <= photosKept + 2; i++) await store.learnPhotos([{ name: 'Contact A', photo: `a${i}.jpg` }]);

    const photos = (await store.get()).hiddenPeople[0]!.photos;
    expect(photos).toHaveLength(photosKept);
    expect(photos.at(-1)).toBe(`a${photosKept + 2}.jpg`);
  });
});

describe('learning hidden people\'s photos', () => {
  const people = [
    { name: 'Contact A', photos: ['a.jpg'] },
    { name: 'Contact B', photos: ['b.jpg'] },
  ];

  test('adds a new photo seen next to a hidden name, so all their photos are hidden', () => {
    const learned = learnPhotos(people, [
      { name: 'Contact A', photo: 'a-new.jpg' },
      { name: 'Contact A', photo: 'a-new.jpg' },
      { name: 'Contact C', photo: 'c.jpg' },
    ]);

    expect(learned).toEqual([
      { name: 'Contact A', photos: ['a.jpg', 'a-new.jpg'] },
      { name: 'Contact B', photos: ['b.jpg'] },
    ]);
    expect(hiddenPhotos(learned!)).toEqual(['a.jpg', 'a-new.jpg', 'b.jpg']);
  });

  test('learns a new photo while an old one still shows elsewhere (contact info not yet updated)', () => {
    expect(
      learnPhotos(people, [
        { name: 'Contact A', photo: 'a-new.jpg', inChatList: true },
        { name: 'Contact A', photo: 'a.jpg' },
      ]),
    ).toEqual([
      { name: 'Contact A', photos: ['a.jpg', 'a-new.jpg'] },
      { name: 'Contact B', photos: ['b.jpg'] },
    ]);
  });

  test('learns nothing from photos already known, two Chats of the same name, or two new photos at once', () => {
    expect(learnPhotos(people, [{ name: 'Contact A', photo: 'a.jpg' }])).toBeUndefined();
    expect(
      learnPhotos(people, [
        { name: 'Contact B', photo: 'b.jpg', inChatList: true },
        { name: 'Contact B', photo: 'other-b.jpg', inChatList: true },
      ]),
    ).toBeUndefined();
    expect(
      learnPhotos(people, [
        { name: 'Contact B', photo: 'b-1.jpg' },
        { name: 'Contact B', photo: 'b-2.jpg' },
      ]),
    ).toBeUndefined();
  });
});
