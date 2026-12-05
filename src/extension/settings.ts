/**
 * The user's settings, kept in `chrome.storage.sync`: across restarts, and on
 * every computer where the user is signed in to Chrome with sync on (else only
 * on this one). Changed from WhatsApp Web and the options page, read by the
 * content script. Earlier versions kept them in `chrome.storage.local`; they
 * are moved over the first time they are read.
 */
export interface Settings {
  /** The people whose profile pics WhatsApp Web shows nowhere. */
  hiddenPeople: HiddenPerson[];
  /** Incoming messages are kept for 3 days, to recover the ones deleted for everyone (docs/adr/0007). */
  keepMessages: boolean;
  /** Testing: keep the user's own messages too, so deleting one of them can be tried out (docs/adr/0007). */
  keepOwnMessages: boolean;
}

/**
 * A person (or group) whose profile pic is hidden: known by the name
 * WhatsApp Web shows for them, as WhatsApp Web gives no other id. Every
 * photo seen next to that name is hidden, so a new photo is too.
 */
export interface HiddenPerson {
  name: string;
  /**
   * The Avatar Keys of their photos seen so far (see `src/whatsapp-web/avatars.ts`),
   * the newest `photosKept` only, as a synced item holds at most 8 KB.
   */
  photos: string[];
}

/** How many of a hidden person's photos are kept: their current one and a few before it. */
export const photosKept = 5;

const keepNewest = (photos: string[]) => photos.slice(-photosKept);

/** A profile photo seen on the page next to the name it belongs to. */
export interface NamedPhoto {
  name: string;
  photo: string;
  /** Seen in a Chat list row, where two rows of the same name are two different Chats. */
  inChatList?: boolean;
}

export const defaultSettings: Settings = { hiddenPeople: [], keepMessages: true, keepOwnMessages: false };

/** Every photo of these people: the ones to hide. */
export function hiddenPhotos(people: readonly HiddenPerson[]): string[] {
  return [...new Set(people.flatMap((person) => person.photos))];
}

/**
 * `people` with the photos seen next to their names added, or undefined if
 * none is new. A name that two Chat list rows show with different photos
 * (two Chats of the same name) teaches nothing, nor does a name seen with
 * two new photos at once; a photo already known (contact info still showing
 * the old one) does not count.
 */
export function learnPhotos(people: readonly HiddenPerson[], seen: readonly NamedPhoto[]): HiddenPerson[] | undefined {
  const photosOf = (name: string, inChatList: boolean) =>
    new Set(seen.filter((item) => item.name === name && (!inChatList || item.inChatList)).map((item) => item.photo));
  let changed = false;
  const learned = people.map((person) => {
    if (photosOf(person.name, true).size > 1) return person;
    const unknown = [...photosOf(person.name, false)].filter((photo) => !person.photos.includes(photo));
    if (unknown.length !== 1) return person;
    changed = true;
    return { ...person, photos: keepNewest([...person.photos, unknown[0]!]) };
  });
  return changed ? learned : undefined;
}

/** The part of `chrome.storage.sync` (or `.local`) and its change event the settings use. */
export interface SettingsArea {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(key: string): Promise<void>;
  onChanged: {
    addListener(listener: (changes: Record<string, { newValue?: unknown }>) => void): void;
  };
}

const key = 'whatsappWeb.settings';

export interface SettingsStore {
  get(): Promise<Settings>;
  update(change: Partial<Settings>): Promise<void>;
  /** Hides this person's profile pic, `photo` being the one shown now; or shows it again. */
  setPersonHidden(name: string, photo: string, hidden: boolean): Promise<void>;
  /** Adds photos seen next to hidden people's names (see `learnPhotos`). */
  learnPhotos(seen: readonly NamedPhoto[]): Promise<void>;
  /** Calls `listener` with the settings now and whenever they change, from any page of the extension. */
  watch(listener: (settings: Settings) => void): void;
}

/**
 * The settings in `area`. If it holds none yet, those in `legacy` (where
 * earlier versions kept them) are moved over.
 */
export function createSettingsStore(
  area: SettingsArea = chrome.storage.sync,
  legacy: Pick<SettingsArea, 'get' | 'remove'> | undefined = chrome.storage.local,
): SettingsStore {
  const get = async () => {
    const stored = (await area.get(key))[key];
    if (stored !== undefined || !legacy) return readSettings(stored);
    const old = (await legacy.get(key))[key];
    if (old === undefined) return readSettings(undefined);
    const settings = readSettings(old);
    await area.set({ [key]: settings });
    await legacy.remove(key);
    return settings;
  };
  const update = async (change: Partial<Settings>) => {
    await area.set({ [key]: { ...(await get()), ...change } });
  };
  return {
    get,
    update,
    async setPersonHidden(name, photo, hidden) {
      const people = (await get()).hiddenPeople;
      const others = people.filter((person) => person.name !== name);
      const before = people.find((person) => person.name === name)?.photos ?? [];
      await update({
        hiddenPeople: hidden ? [...others, { name, photos: keepNewest([...new Set([...before.filter((old) => old !== photo), photo])]) }] : others,
      });
    },
    async learnPhotos(seen) {
      const learned = learnPhotos((await get()).hiddenPeople, seen);
      if (learned) await update({ hiddenPeople: learned });
    },
    watch(listener) {
      area.onChanged.addListener((changes) => {
        if (key in changes) listener(readSettings(changes[key].newValue));
      });
      void get().then(listener, () => listener(defaultSettings));
    },
  };
}

/** `stored` as Settings, with the default for anything missing or malformed. */
function readSettings(stored: unknown): Settings {
  const value = (typeof stored === 'object' && stored !== null ? stored : {}) as { hiddenPeople?: unknown; keepMessages?: unknown; keepOwnMessages?: unknown };
  const people = Array.isArray(value.hiddenPeople) ? value.hiddenPeople : defaultSettings.hiddenPeople;
  return {
    hiddenPeople: people.flatMap((person: unknown) => {
      const { name, photos } = (typeof person === 'object' && person !== null ? person : {}) as Partial<HiddenPerson>;
      if (typeof name !== 'string' || !Array.isArray(photos)) return [];
      return [{ name, photos: keepNewest(photos.filter((photo): photo is string => typeof photo === 'string')) }];
    }),
    keepMessages: typeof value.keepMessages === 'boolean' ? value.keepMessages : defaultSettings.keepMessages,
    keepOwnMessages: value.keepOwnMessages === true,
  };
}
