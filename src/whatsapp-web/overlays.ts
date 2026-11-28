import { messageScroller } from './whatsapp-web-page';
import { selectors } from './selectors';

/**
 * Hides what WhatsApp Web floats over the chat area, so it doesn't end up in
 * a Chat Record's pixels: the round "Scroll to bottom" button shown while
 * the Chat is scrolled up, and the date chip that fades in at the top after
 * each scroll (a copy of a date divider, which would show a day again in
 * the middle of it). Returns a function that shows them again.
 *
 * Both are absolutely positioned layers in the part of the conversation pane
 * that holds the message list's scroller, outside the scroller itself (seen
 * on the real page, Nov 2026). Every such layer that overlaps the chat area
 * is hidden; the wallpaper, header and footer are other parts of the pane,
 * and the messages are inside the scroller, so they stay. Hidden with
 * `visibility`, so nothing moves.
 */
export function hideFloatingControls(doc: Document): () => void {
  const pane = doc.querySelector(selectors.conversationPane);
  if (!pane) return () => {};
  let scroller: HTMLElement;
  try {
    scroller = messageScroller(doc);
  } catch {
    return () => {};
  }
  // The part of the pane that holds the scroller.
  let body: Element = scroller;
  while (body.parentElement && body.parentElement !== pane) body = body.parentElement;
  if (body.parentElement !== pane) return () => {};
  const view = doc.defaultView!;
  const area = scroller.getBoundingClientRect();
  const hidden: { element: HTMLElement; visibility: string; priority: string }[] = [];
  for (const element of body.querySelectorAll<HTMLElement>('*')) {
    if (element.contains(scroller) || scroller.contains(element)) continue;
    if (hidden.some(({ element: outer }) => outer.contains(element))) continue;
    const { position } = view.getComputedStyle(element);
    if (position !== 'absolute' && position !== 'fixed') continue;
    const box = element.getBoundingClientRect();
    const overlaps = box.width > 0 && box.height > 0 && box.left < area.right && box.right > area.left && box.top < area.bottom && box.bottom > area.top;
    if (!overlaps) continue;
    hidden.push({
      element,
      visibility: element.style.getPropertyValue('visibility'),
      priority: element.style.getPropertyPriority('visibility'),
    });
    element.style.setProperty('visibility', 'hidden', 'important');
  }
  return () => {
    for (const { element, visibility, priority } of hidden) {
      if (visibility) element.style.setProperty('visibility', visibility, priority);
      else element.style.removeProperty('visibility');
    }
  };
}
