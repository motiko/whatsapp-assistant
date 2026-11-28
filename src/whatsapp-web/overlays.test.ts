import { afterEach, expect, test } from 'vitest';
import { hideFloatingControls } from './overlays';
import { loadSnapshot } from './testing/load-snapshot';
import multiDayChat from './fixtures/multi-day-chat.html?raw';

afterEach(() => {
  document.querySelectorAll('iframe').forEach((frame) => frame.remove());
});

/**
 * The multi-day Chat with what WhatsApp Web floats over the chat area (as on
 * the real page, Nov 2026), in the part of the pane that holds the message
 * list: the "Scroll to bottom" button and the date chip that fades in at the
 * top after a scroll, each in a positioned layer. And the wallpaper, a
 * positioned layer of the pane itself.
 */
async function chatWithFloatingButton() {
  const doc = await loadSnapshot(multiDayChat);
  const main = doc.querySelector<HTMLElement>('#main')!;
  main.style.position = 'relative';
  main.insertAdjacentHTML('afterbegin', '<div data-test="wallpaper" style="position: absolute; inset: 0; z-index: 0"></div>');
  const body = doc.querySelector<HTMLElement>('.copyable-area')!;
  body.style.position = 'relative';
  body.insertAdjacentHTML(
    'beforeend',
    '<div data-test="floating" style="position: absolute; right: 20px; bottom: 80px; z-index: 200">' +
      '<span><button type="button" aria-label="Scroll to bottom">v</button></span></div>' +
      '<div data-test="date-chip" style="position: absolute; top: 4px; left: 0; right: 0; z-index: 200; pointer-events: none">' +
      '<div tabindex="-1"><div class="_amjw"><span dir="auto">Wednesday</span></div></div></div>',
  );
  return doc;
}

const visibility = (element: Element) => element.ownerDocument.defaultView!.getComputedStyle(element).visibility;

test('hides the button floating over the chat area, and shows it again', async () => {
  const doc = await chatWithFloatingButton();
  const floating = doc.querySelector('[data-test="floating"]')!;

  const restore = hideFloatingControls(doc);
  expect(visibility(floating)).toBe('hidden');
  expect(visibility(floating.querySelector('button')!)).toBe('hidden');

  restore();
  expect(visibility(floating)).toBe('visible');
});

test('hides the date chip floating at the top of the chat area', async () => {
  const doc = await chatWithFloatingButton();
  const chip = doc.querySelector('[data-test="date-chip"]')!;

  const restore = hideFloatingControls(doc);
  expect(visibility(chip.querySelector('span')!)).toBe('hidden');

  restore();
  expect(visibility(chip.querySelector('span')!)).toBe('visible');
});

test('leaves the wallpaper, the messages, and the header and footer as they are', async () => {
  const doc = await chatWithFloatingButton();

  hideFloatingControls(doc);

  for (const selector of ['[data-test="wallpaper"]', '[data-pre-plain-text]', '._list ._amjw span', '#main header [role="button"]', '#main footer [contenteditable]']) {
    expect(visibility(doc.querySelector(selector)!), selector).toBe('visible');
  }
});

test('does nothing on a page without an open Chat', async () => {
  const doc = await loadSnapshot('<!doctype html><html><body><p>Not WhatsApp</p></body></html>');

  expect(() => hideFloatingControls(doc)()).not.toThrow();
});
