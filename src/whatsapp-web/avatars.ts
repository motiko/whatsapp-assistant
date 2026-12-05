import type { NamedPhoto } from '../extension/settings';
import { selectors } from './selectors';

const styleId = 'whatsapp-assistant-hidden-avatars';

/**
 * The Avatar Key of a profile photo: the file name in its URL. WhatsApp Web
 * shows the same photo under several URLs (sizes and signatures change in the
 * query string), but the file name stays, so one key hides it everywhere.
 * Undefined for anything that isn't a profile photo.
 */
export function avatarKey(photo: Element): string | undefined {
  if (!photo.matches(selectors.avatarPhoto)) return undefined;
  const url =
    photo.getAttribute('src') ?? photo.getAttribute('href') ?? photo.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
  if (!url) return undefined;
  const name = new URL(url, photo.ownerDocument.baseURI).pathname.split('/').pop() ?? '';
  return /^[\w.-]+$/.test(name) ? name : undefined;
}

/**
 * Every profile photo on the page whose owner's name is shown with it: in
 * Chat list rows, the open Chat's header and contact or group info.
 */
export function namedPhotos(doc: Document): NamedPhoto[] {
  const found: NamedPhoto[] = [];
  const add = (name: string | null | undefined, holder: Element | null | undefined, inChatList = false) => {
    const photo = holder?.querySelector(selectors.avatarPhoto);
    const key = photo ? avatarKey(photo) : undefined;
    const trimmed = name?.trim();
    if (trimmed && key) found.push({ name: trimmed, photo: key, ...(inChatList ? { inChatList } : {}) });
  };
  for (const row of doc.querySelectorAll(selectors.chatListRowFrame)) {
    add(row.querySelector(selectors.chatListRowName)?.getAttribute('title'), row, true);
  }
  add(doc.querySelector(selectors.chatHeaderName)?.textContent, doc.querySelector(selectors.chatHeaderAvatar));
  const panel = contactInfoPanel(doc);
  if (panel) add(panel.name, panel.section);
  return found;
}

/**
 * Contact or group info, if open: its panel (the section holding WhatsApp
 * Web's options, such as Add to favourites) and the name of whom it is
 * about, or the open Chat's name where the panel shows none we know.
 */
export function contactInfoPanel(doc: Document): { section: Element; name: string } | undefined {
  for (const option of doc.querySelectorAll(selectors.contactInfoOption)) {
    const section = option.closest(selectors.contactInfoPanel);
    if (!section) continue;
    const name = (
      section.querySelector(selectors.contactInfoName)?.textContent ?? doc.querySelector(selectors.chatHeaderName)?.textContent
    )?.trim();
    return name ? { section, name } : undefined;
  }
  return undefined;
}

/**
 * Hides the profile photos with these keys wherever WhatsApp Web shows them
 * (Chat list, Chat headers, group messages, contact and group info…), including ones it adds
 * later, and shows every other. Hidden photos keep their space, so nothing
 * moves.
 */
export function setHiddenAvatars(doc: Document, keys: readonly string[]): void {
  const valid = keys.filter((key) => /^[\w.-]+$/.test(key));
  const existing = doc.getElementById(styleId);
  if (valid.length === 0) {
    existing?.remove();
    return;
  }
  const style = existing ?? doc.createElement('style');
  style.id = styleId;
  const hidden = valid
    .flatMap((key) => {
      const url = `${selectors.avatarPhotoPath}${key}`;
      return [`img[src*="${url}"]`, `image[*|href*="${url}"]`];
    })
    .join(',\n');
  style.textContent = `${hidden} { opacity: 0 !important; }`;
  if (!existing) (doc.head ?? doc.documentElement).append(style);
}
