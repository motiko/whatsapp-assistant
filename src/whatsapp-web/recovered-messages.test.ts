import { afterEach, describe, expect, test } from 'vitest';
import { createRecoveredView, recoveredClass, type ShownMessage } from './recovered-messages';
import { loadSnapshot } from './testing/load-snapshot';
import modernChat from './fixtures/modern-chat.html?raw';
import groupChat from './fixtures/group-chat.html?raw';

afterEach(() => {
  document.querySelectorAll('iframe').forEach((frame) => frame.remove());
});

const message = (key: string, change: Partial<ShownMessage> = {}): ShownMessage => ({
  key,
  chatId: 'joy@c.us',
  chatName: 'Joy',
  sender: 'Joy',
  sentAt: Date.UTC(2026, 11, 3, 10),
  deletedAt: Date.UTC(2026, 11, 3, 11),
  type: 'chat',
  text: 'what I really said',
  ...change,
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
const boxes = (doc: Document) => Array.from(doc.querySelectorAll<HTMLElement>(`.${recoveredClass}`));

describe('Recovered Messages in place', () => {
  test('fills in the bubble of a Recovered Message, by its key', async () => {
    const doc = await loadSnapshot(modernChat);
    const asked: string[][] = [];
    const view = createRecoveredView(doc, {
      load: async (keys) => {
        asked.push(keys);
        return keys.map((key) => message(key));
      },
    });
    view.setKeys(['3EB0A1B2C3D4E5F60002', 'NOT-LOADED']);
    await settle();

    expect(boxes(doc)).toHaveLength(1);
    expect(boxes(doc)[0]!.closest('[data-id]')?.getAttribute('data-id')).toBe('3EB0A1B2C3D4E5F60002');
    expect(boxes(doc)[0]!.textContent).toContain('what I really said');
    expect(boxes(doc)[0]!.textContent).toContain('Recovered');
    expect(asked).toEqual([['3EB0A1B2C3D4E5F60002']]);

    // Asked once, however often the page changes.
    view.refresh();
    view.refresh();
    expect(boxes(doc)).toHaveLength(1);
    view.stop();
  });

  test('matches older data-ids, and removes the box when the message is removed', async () => {
    const doc = await loadSnapshot(groupChat);
    const view = createRecoveredView(doc, { load: async (keys) => keys.map((key) => message(key)) });
    view.setKeys(['SYNTH0001']);
    await settle();
    expect(boxes(doc)).toHaveLength(1);

    view.setKeys([]);
    expect(boxes(doc)).toHaveLength(0);
    view.stop();
  });

  test('shows a photo, or why its media is missing', async () => {
    const doc = await loadSnapshot(modernChat);
    const view = createRecoveredView(doc, {
      load: async ([key = '']) => [
        key === '3EB0A1B2C3D4E5F60001'
          ? message(key, { type: 'image', text: 'caption', media: { mimeType: 'image/png', size: 1 }, mediaUrl: 'data:image/png;base64,' })
          : message(key, { type: 'ptt', text: undefined, media: { mimeType: 'audio/ogg', size: 1 }, mediaState: { failed: 'too large to keep (50 MB)' } }),
      ],
    });
    view.setKeys(['3EB0A1B2C3D4E5F60001', '3EB0A1B2C3D4E5F60002']);
    await settle();

    const [photo, voice] = boxes(doc) as [HTMLElement, HTMLElement];
    expect(photo.querySelector('img')).not.toBeNull();
    expect(photo.textContent).toContain('caption');
    expect(voice.textContent).toContain('Voice message: too large to keep (50 MB)');
    view.stop();
  });

  test("shows an edited message's first version", async () => {
    const doc = await loadSnapshot(modernChat);
    const view = createRecoveredView(doc, { load: async (keys) => keys.map((key) => message(key, { text: 'latest', originalText: 'first' })) });
    view.setKeys(['3EB0A1B2C3D4E5F60002']);
    await settle();
    expect(boxes(doc)[0]!.textContent).toContain('latest');
    expect(boxes(doc)[0]!.textContent).toContain('Edited. First version: first');
    view.stop();
  });

  test('hidden boxes take no space (for Chat Records)', async () => {
    const doc = await loadSnapshot(modernChat);
    const view = createRecoveredView(doc, { load: async (keys) => keys.map((key) => message(key)) });
    const bubble = doc.querySelector<HTMLElement>('[data-id="3EB0A1B2C3D4E5F60002"]')!;
    const height = bubble.getBoundingClientRect().height;
    view.setKeys(['3EB0A1B2C3D4E5F60002']);
    await settle();
    expect(bubble.getBoundingClientRect().height).toBeGreaterThan(height);

    view.setHidden(true);
    expect(bubble.getBoundingClientRect().height).toBe(height);
    view.setHidden(false);
    expect(bubble.getBoundingClientRect().height).toBeGreaterThan(height);
    view.stop();
  });
});
