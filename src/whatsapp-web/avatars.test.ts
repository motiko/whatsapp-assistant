import { afterEach, describe, expect, test } from 'vitest';
import { avatarKey, setHiddenAvatars } from './avatars';
import { loadSnapshot } from './testing/load-snapshot';
import groupChat from './fixtures/group-chat.html?raw';

afterEach(() => {
  document.querySelectorAll('iframe').forEach((frame) => frame.remove());
});

/** The group Chat snapshot, with images blocked so a profile photo URL is never fetched. */
const withoutImageRequests = groupChat.replace(
  '<head>',
  `<head><meta http-equiv="Content-Security-Policy" content="img-src 'none'">`,
);

const photoUrl = (file: string, size: number) =>
  `https://media-fra3-1.cdn.whatsapp.net/v/t61.24694-24/${file}?stp=dst-jpg_s${size}x${size}_tt6&ccb=11-4&oh=01_Q5Aa${size}&oe=6760&_nc_cat=1`;

/** Adds a profile photo of `size` px, as WhatsApp Web shows one. */
function addPhoto(container: Element, file: string, size = 49) {
  const photo = container.ownerDocument.createElement('img');
  photo.src = photoUrl(file, size);
  photo.style.cssText = `width:${size}px;height:${size}px;display:block`;
  container.prepend(photo);
  return photo;
}

/** Adds the big photo of contact info, which WhatsApp Web draws as an SVG `<image>` with an `xlink:href`. */
function addContactInfoPhoto(doc: Document, file: string) {
  const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', '120');
  svg.setAttribute('height', '120');
  svg.style.cssText = 'position:fixed;right:40px;top:80px';
  const image = doc.createElementNS('http://www.w3.org/2000/svg', 'image');
  image.setAttribute('width', '120');
  image.setAttribute('height', '120');
  image.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', photoUrl(file, 640).replace(/stp=[^&]*&/, ''));
  svg.append(image);
  doc.body.append(svg);
  return image;
}

/** The same person's photo in the Chat list, in the Chat header and in contact info, at other sizes; and someone else's. */
function addPhotos(doc: Document) {
  const listRow = doc.querySelector('#pane-side [role="row"]')!;
  return {
    inList: addPhoto(listRow, '123_456_n.jpg'),
    inHeader: addPhoto(doc.querySelector('#main header')!, '123_456_n.jpg', 40),
    inContactInfo: addContactInfoPhoto(doc, '123_456_n.jpg'),
    someoneElse: addPhoto(listRow, '789_000_n.jpg'),
  };
}

const opacity = (element: Element) => element.ownerDocument.defaultView!.getComputedStyle(element).opacity;

describe('avatar keys', () => {
  test('are the photo file name, the same at any size', async () => {
    const doc = await loadSnapshot(withoutImageRequests);
    const { inList, inHeader, inContactInfo } = addPhotos(doc);

    expect([inList, inHeader, inContactInfo].map(avatarKey)).toEqual(['123_456_n.jpg', '123_456_n.jpg', '123_456_n.jpg']);
  });
});

describe('hiding avatars', () => {
  test('hides that photo everywhere, at every size, keeping its space; others stay', async () => {
    const doc = await loadSnapshot(withoutImageRequests);
    const { inList, inHeader, inContactInfo, someoneElse } = addPhotos(doc);
    const widths = [inList, inHeader, inContactInfo].map((photo) => photo.getBoundingClientRect().width);

    setHiddenAvatars(doc, ['123_456_n.jpg']);

    expect([inList, inHeader, inContactInfo, someoneElse].map(opacity)).toEqual(['0', '0', '0', '1']);
    expect([inList, inHeader, inContactInfo].map((photo) => photo.getBoundingClientRect().width)).toEqual(widths);
  });

  test('also hides that photo where WhatsApp Web shows it afterwards', async () => {
    const doc = await loadSnapshot(withoutImageRequests);
    setHiddenAvatars(doc, ['123_456_n.jpg']);

    const { inList } = addPhotos(doc);

    expect(opacity(inList)).toBe('0');
  });

  test('shows them again when no longer hidden', async () => {
    const doc = await loadSnapshot(withoutImageRequests);
    const { inList, someoneElse } = addPhotos(doc);

    setHiddenAvatars(doc, ['123_456_n.jpg', '789_000_n.jpg']);
    setHiddenAvatars(doc, ['789_000_n.jpg']);
    expect([inList, someoneElse].map(opacity)).toEqual(['1', '0']);

    setHiddenAvatars(doc, []);
    expect([inList, someoneElse].map(opacity)).toEqual(['1', '1']);
  });
});
