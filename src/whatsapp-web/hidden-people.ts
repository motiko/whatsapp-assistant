import { hiddenPhotos, learnPhotos, type HiddenPerson, type SettingsStore } from '../extension/settings';
import { namedPhotos, setHiddenAvatars } from './avatars';
import { keepProfilePicOption } from './contact-info';

/**
 * Hidden profile pics on WhatsApp Web: offers "Hide Profile Pic" (or "Show
 * Profile Pic") in contact and group info, and hides every photo of the
 * people hidden. A new photo seen next to a hidden person's name (in the
 * Chat list, a Chat header or contact info) is hidden before it is drawn,
 * then kept. Returns a function that stops all of it.
 */
export function keepPeopleHidden(
  doc: Document,
  store: Pick<SettingsStore, 'watch' | 'setPersonHidden' | 'learnPhotos'>,
): () => void {
  let people: HiddenPerson[] = [];
  let stopped = false;
  const hide = () => setHiddenAvatars(doc, stopped ? [] : hiddenPhotos(people));

  let learning = false;
  const learnNewPhotos = () => {
    if (learning || stopped || people.length === 0) return;
    learning = true;
    queueMicrotask(() => {
      learning = false;
      const seen = namedPhotos(doc);
      const learned = learnPhotos(people, seen);
      if (!learned) return;
      people = learned;
      hide();
      void store.learnPhotos(seen);
    });
  };
  // WhatsApp Web swaps a photo by adding a new element or changing its URL in place.
  const observer = new MutationObserver(learnNewPhotos);
  observer.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'href'] });

  const option = keepProfilePicOption(doc, {
    isHidden: (name) => people.some((person) => person.name === name),
    setHidden: (name, photo, hidden) => void store.setPersonHidden(name, photo, hidden),
  });
  store.watch((current) => {
    people = current.hiddenPeople;
    hide();
    option.refresh();
    learnNewPhotos();
  });

  return () => {
    stopped = true;
    observer.disconnect();
    option.stop();
    hide();
  };
}
