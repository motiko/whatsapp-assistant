import { afterEach, describe, expect, test } from 'vitest';
import { createSettingsStore } from '../extension/settings';
import { memoryArea } from '../extension/testing/memory-area';
import { keepPeopleHidden } from './hidden-people';
import { loadSnapshot } from './testing/load-snapshot';
import oneToOneChat from './fixtures/one-to-one-chat.html?raw';

afterEach(() => {
  document.querySelectorAll('iframe').forEach((frame) => frame.remove());
});

/** The one-to-one Chat snapshot, with images blocked so a profile photo URL is never fetched. */
const withoutImageRequests = oneToOneChat.replace(
  '<head>',
  `<head><meta http-equiv="Content-Security-Policy" content="img-src 'none'">`,
);

const photoUrl = (file: string, size = 96) =>
  `https://media-fra5-1.cdn.whatsapp.net/v/t61.24694-24/${file}?stp=dst-jpg_s${size}x${size}_tt6&ccb=11-4&oh=01_Q5Aa&oe=6760&_nc_cat=1`;

function photo(doc: Document, file: string, size = 48) {
  const img = doc.createElement('img');
  img.src = photoUrl(file);
  img.style.cssText = `width:${size}px;height:${size}px;display:block`;
  return img;
}

/** A Chat list row as WhatsApp Web draws it (structure seen on the real page, Dec 2026). */
function addChatListRow(doc: Document, name: string, file: string) {
  const row = doc.createElement('div');
  row.dataset.testid = 'cell-frame-container';
  row.append(photo(doc, file));
  row.insertAdjacentHTML('beforeend', `<div data-testid="cell-frame-title"><span dir="auto" title="${name}">${name}</span></div>`);
  doc.querySelector('#pane-side')!.prepend(row);
  return row;
}

/** The open Chat's header photo and name, as WhatsApp Web draws them. */
function setChatHeader(doc: Document, name: string, file: string) {
  const header = doc.querySelector('#main header')!;
  header.querySelectorAll('[data-testid^="conversation-"]').forEach((element) => element.remove());
  const avatar = doc.createElement('div');
  avatar.dataset.testid = 'conversation-header-avatar';
  avatar.append(photo(doc, file, 40));
  header.prepend(avatar);
  header.insertAdjacentHTML('beforeend', `<span data-testid="conversation-info-header-chat-title">${name}</span>`);
}

/** A photo with no name next to it, as next to a message in a group Chat. */
function addMessagePhoto(doc: Document, file: string) {
  const img = photo(doc, file, 28);
  doc.querySelector('#main [data-id]')!.prepend(img);
  return img;
}

/** An option as WhatsApp Web draws it in contact info. */
const optionHtml = (testId: string, text: string) => `
  <div><div role="button" tabindex="0" data-testid="${testId}" aria-label="${text}">
    <div style="display:flex;padding:10px 20px">
      <div><span aria-hidden="true"><svg viewBox="0 0 24 24" width="24" height="24"><title>ic-x</title><path d="M0 0h24v24H0z"></path></svg></span></div>
      <div><span>${text}</span></div>
    </div>
  </div></div>`;

/** Opens contact info as WhatsApp Web does: the big photo (an SVG `<image>`, or a placeholder), the name, the options. */
function openContactInfo(doc: Document, name: string, file?: string) {
  doc.querySelector('[data-test="contact-info"]')?.remove();
  const panel = doc.createElement('div');
  panel.dataset.test = 'contact-info';
  panel.innerHTML = `<section>
      <div><button aria-label="View photo">${
        file
          ? `<svg width="200" height="200"><image width="200" height="200" xlink:href="${photoUrl(file, 640)}"></image></svg>`
          : '<span data-icon="default-user"></span>'
      }</button></div>
      <div><span data-testid="contact-info-subtitle selectable-text" dir="auto">${name}</span></div>
      ${optionHtml('li-favorite', 'Add to favourites')}
      ${optionHtml('li-block', `Block ${name}`)}
    </section>`;
  doc.body.append(panel);
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
const opacity = (element: Element) => element.ownerDocument.defaultView!.getComputedStyle(element).opacity;

/** WhatsApp Web with Contact A (photo a.jpg) open, and Contact B in the Chat list; hidden profile pics on. */
async function whatsApp() {
  const doc = await loadSnapshot(withoutImageRequests);
  const store = createSettingsStore(memoryArea(), memoryArea());
  const rowB = addChatListRow(doc, 'Contact B', 'b.jpg');
  const rowA = addChatListRow(doc, 'Contact A', 'a.jpg');
  setChatHeader(doc, 'Contact A', 'a.jpg');
  const inMessage = addMessagePhoto(doc, 'a.jpg');
  keepPeopleHidden(doc, store);
  await settled();
  const option = () => doc.querySelector<HTMLElement>('[data-testid="li-whatsapp-assistant-profile-pic"]');
  const options = () => [...doc.querySelectorAll('section [data-testid^="li-"]')].map((element) => element.getAttribute('aria-label'));
  /** Contact A's photos on the page now; and Contact B's. */
  const photosOfA = () => [...doc.querySelectorAll('img, image')].filter((element) => /\/a[^/]*\.jpg/.test(element.getAttribute('src') ?? element.getAttribute('xlink:href') ?? ''));
  const photoOfB = () => rowB.querySelector('img')!;
  const click = async () => {
    option()!.click();
    await settled();
  };
  return { doc, store, rowA, inMessage, option, options, photosOfA, photoOfB, click };
}

describe('Hide Profile Pic in contact info', () => {
  test('sits after the first option when contact info shows a photo, looking like it', async () => {
    const { doc, option, options } = await whatsApp();

    openContactInfo(doc, 'Contact A', 'a.jpg');
    await settled();

    expect(options()).toEqual(['Add to favourites', 'Hide Profile Pic', 'Block Contact A']);
    expect(option()!.textContent!.trim()).toBe('Hide Profile Pic');
    expect(option()!.getAttribute('role')).toBe('button');
    expect(option()!.querySelector('svg path')!.getAttribute('d')).not.toBe('M0 0h24v24H0z');
  });

  test("hides that person's photo everywhere, keeping its space, and no one else's", async () => {
    const { doc, store, option, photosOfA, photoOfB, click } = await whatsApp();
    openContactInfo(doc, 'Contact A', 'a.jpg');
    await settled();
    const widths = photosOfA().map((element) => element.getBoundingClientRect().width);

    await click();

    expect(photosOfA()).toHaveLength(4); // Chat list, header, next to a message, contact info
    expect(photosOfA().map(opacity)).toEqual(['0', '0', '0', '0']);
    expect(photosOfA().map((element) => element.getBoundingClientRect().width)).toEqual(widths);
    expect(opacity(photoOfB())).toBe('1');
    expect(option()!.textContent!.trim()).toBe('Show Profile Pic');
    expect((await store.get()).hiddenPeople).toEqual([{ name: 'Contact A', photos: ['a.jpg'] }]);
  });

  test('keeps them hidden after they change their photo, from the first time it shows next to their name', async () => {
    const { doc, store, rowA, inMessage, click } = await whatsApp();
    openContactInfo(doc, 'Contact A', 'a.jpg');
    await settled();
    await click();

    // WhatsApp Web shows the new photo: in the Chat list, next to their messages, everywhere.
    rowA.querySelector('img')!.src = photoUrl('a-new.jpg');
    const newInMessage = addMessagePhoto(doc, 'a-new.jpg');
    await settled();

    expect([rowA.querySelector('img')!, newInMessage, inMessage].map(opacity)).toEqual(['0', '0', '0']);
    expect((await store.get()).hiddenPeople).toEqual([{ name: 'Contact A', photos: ['a.jpg', 'a-new.jpg'] }]);
  });

  test('Show Profile Pic shows all their photos again, old and new', async () => {
    const { doc, rowA, option, photosOfA, click } = await whatsApp();
    openContactInfo(doc, 'Contact A', 'a.jpg');
    await settled();
    await click();
    rowA.querySelector('img')!.src = photoUrl('a-new.jpg');
    await settled();

    option()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settled();

    expect(photosOfA().map(opacity)).toEqual(['1', '1', '1', '1']);
    expect(option()!.textContent!.trim()).toBe('Hide Profile Pic');
  });

  test('is added again each time contact info opens, for whom it is about', async () => {
    const { doc, option, options, click } = await whatsApp();
    openContactInfo(doc, 'Contact A', 'a.jpg');
    await settled();
    await click();

    openContactInfo(doc, 'Contact B', 'b.jpg');
    await settled();
    expect(options()).toEqual(['Add to favourites', 'Hide Profile Pic', 'Block Contact B']);

    openContactInfo(doc, 'Contact A', 'a.jpg');
    await settled();
    expect(option()!.textContent!.trim()).toBe('Show Profile Pic');
  });

  test('is not offered for a contact without a photo', async () => {
    const { doc, option, options } = await whatsApp();

    openContactInfo(doc, 'Contact C');
    await settled();

    expect(option()).toBeNull();
    expect(options()).toEqual(['Add to favourites', 'Block Contact C']);
  });
});
