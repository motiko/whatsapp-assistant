import { avatarKey, contactInfoPanel } from './avatars';
import { selectors } from './selectors';

/** What the Profile Pic option needs: whether a person's profile pic is hidden, and hiding or showing it. */
export interface ProfilePicOptionDeps {
  /** Whether the profile pic of the person (or group) with this name is hidden now. */
  isHidden(name: string): boolean;
  /** Hides this person's profile pic everywhere, `photo` (an Avatar Key) being the one shown now; or shows it again. */
  setHidden(name: string, photo: string, hidden: boolean): void;
}

export interface ProfilePicOption {
  /** Brings the option's label up to date, after a photo was hidden or shown. */
  refresh(): void;
  /** Takes the option off the page and stops adding it. */
  stop(): void;
}

const testId = 'li-whatsapp-assistant-profile-pic';

/**
 * Adds "Hide Profile Pic" (or "Show Profile Pic" for a hidden person) to the
 * options in contact and group info, after WhatsApp Web's first one (Add to
 * favourites), whenever the panel shows a profile photo. It is a copy of that
 * option, so it looks like WhatsApp Web's own. WhatsApp Web builds the panel
 * anew each time it opens, so the option is added again as it appears.
 */
export function keepProfilePicOption(doc: Document, deps: ProfilePicOptionDeps): ProfilePicOption {
  const place = () => {
    const panel = contactInfoPanel(doc);
    if (!panel) return;
    const photo = panel.section.querySelector(selectors.avatarPhoto);
    const key = photo ? avatarKey(photo) : undefined;
    const existing = panel.section.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
    if (!key) {
      optionBox(existing)?.remove();
    } else if (existing) {
      label(existing, panel.name, key, deps.isHidden(panel.name));
    } else {
      const template = [...panel.section.querySelectorAll<HTMLElement>(selectors.contactInfoOption)][0];
      if (template) optionBox(template)!.after(createOption(template, panel.name, key));
    }
  };

  /** A copy of WhatsApp Web's option `template` (with its wrapper, if it has one of its own), made ours. */
  const createOption = (template: HTMLElement, name: string, key: string): Element => {
    const box = optionBox(template)!.cloneNode(true) as Element;
    const option = (box.matches(`[data-testid="${template.dataset.testid}"]`)
      ? box
      : box.querySelector(`[data-testid="${template.dataset.testid}"]`)) as HTMLElement;
    option.dataset.testid = testId;
    option.querySelector('svg')?.replaceWith(icon(doc));
    const toggle = () => {
      const { personName, avatarKey: shown } = option.dataset;
      deps.setHidden(personName!, shown!, !deps.isHidden(personName!));
    };
    option.addEventListener('click', (event) => {
      event.stopPropagation();
      toggle();
    });
    option.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      event.stopPropagation();
      toggle();
    });
    label(option, name, key, deps.isHidden(name));
    return box;
  };

  const observer = new MutationObserver(place);
  observer.observe(doc.body, { childList: true, subtree: true });
  place();
  return {
    refresh: place,
    stop() {
      observer.disconnect();
      optionBox(doc.querySelector<HTMLElement>(`[data-testid="${testId}"]`))?.remove();
    },
  };
}

/** The element to copy or remove for an option: its wrapper, if the option is the wrapper's only child. */
function optionBox(option: HTMLElement | null): Element | undefined {
  if (!option) return undefined;
  const parent = option.parentElement;
  return parent && parent.childElementCount === 1 && parent.closest(selectors.contactInfoPanel) !== parent ? parent : option;
}

/** Sets the option for the person `name` and their photo `key`, writing only what changed (the page is being observed). */
function label(option: HTMLElement, name: string, key: string, hidden: boolean) {
  const text = hidden ? 'Show Profile Pic' : 'Hide Profile Pic';
  if (option.dataset.personName !== name) option.dataset.personName = name;
  if (option.dataset.avatarKey !== key) option.dataset.avatarKey = key;
  if (option.getAttribute('aria-label') !== text) option.setAttribute('aria-label', text);
  const span = [...option.querySelectorAll('span')].find((element) => element.childElementCount === 0 && element.textContent!.trim());
  if (span && span.textContent !== text) span.textContent = text;
  const path = option.querySelector('svg path');
  const shape = hidden ? eyePath : eyeOffPath;
  if (path && path.getAttribute('d') !== shape) path.setAttribute('d', shape);
}

/** A 24px icon in WhatsApp Web's style (it takes the option's colour). */
function icon(doc: Document): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(ns, 'svg');
  for (const [name, value] of Object.entries({ viewBox: '0 0 24 24', width: '24', height: '24', fill: 'currentColor' })) {
    svg.setAttribute(name, value);
  }
  const path = doc.createElementNS(ns, 'path');
  path.setAttribute('fill', 'currentColor');
  svg.append(path);
  return svg;
}

/** Material Symbols "visibility" and "visibility_off". */
const eyePath =
  'M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z';
const eyeOffPath =
  'M12 7c2.76 0 5 2.24 5 5 0 .65-.13 1.26-.36 1.83l2.92 2.92c1.51-1.26 2.7-2.89 3.43-4.75-1.73-4.39-6-7.5-11-7.5-1.4 0-2.74.25-3.98.7l2.16 2.16C10.74 7.13 11.35 7 12 7zM2 4.27l2.28 2.28.46.46C3.08 8.3 1.78 10.02 1 12c1.73 4.39 6 7.5 11 7.5 1.55 0 3.03-.3 4.38-.84l.42.42L19.73 22 21 20.73 3.27 3 2 4.27zM7.53 9.8l1.55 1.55c-.05.21-.08.43-.08.65 0 1.66 1.34 3 3 3 .22 0 .44-.03.65-.08l1.55 1.55c-.67.33-1.41.53-2.2.53-2.76 0-5-2.24-5-5 0-.79.2-1.53.53-2.2zm4.31-.78l3.15 3.15.02-.16c0-1.66-1.34-3-3-3l-.17.01z';
