# WhatsApp Web page snapshots

The WhatsApp Web adapter tests (`../whatsapp-web-page.test.ts`, `../chat-header.test.ts`)
load these HTML files into a real, 1280x800 browser frame and check what the adapter reads.

## These snapshots are SYNTHETIC

Every file here was **written by hand** to resemble WhatsApp Web's page structure as
best we know it (`#app`, the `#side` Chat list, the `#main` conversation pane with its
`header`, the scrolling message list with `role="application"` and `role="row"` items,
date divider chips, `data-pre-plain-text` messages, and the `footer` message box).
None of them is a saved copy of the real page, and the real page may differ.
Passing tests therefore prove the adapter matches these files, **not** that it matches
today's WhatsApp Web. Replace them with real snapshots as soon as possible.

| File | Represents |
| --- | --- |
| `one-to-one-chat.html` | An open one-to-one Chat, light theme |
| `group-chat.html` | An open group Chat (sender names on incoming messages), light theme |
| `multi-day-chat.html` | A one-to-one Chat over five days (date dividers "28/10/2026", "03/11/2026", "Monday", "Yesterday", "Today" as of Wed 11 Nov 2026, in the en-GB date order), with an "unread messages" banner, long enough to scroll. It fixes every row's height (see its `<style>`) so the tests can state exact positions. |
| `grouped-days-chat.html` | `multi-day-chat.html` with its message list nested the way WhatsApp Web nests it since late Nov 2026 (seen on the real page): each date divider is followed by one block holding all of that day's rows, each row in a wrapper of its own. Same layout, so the adapter must read it exactly like `multi-day-chat.html`. |
| `read-more-chat.html` | A one-to-one Chat of one day ("Today") in which three long messages are cut short behind a "Read more" button (`.read-more-button`, `role="button"`), long enough to scroll. Like `multi-day-chat.html` it fixes its layout (a 20px line of text, see its `<style>`) so the tests can state exact positions. A static file cannot expand anything, so the tests add WhatsApp Web's click behaviour with `../testing/emulate-read-more.ts`; with a real snapshot, check which element "Read more" really is and what a click on it does. |
| `older-messages-on-phone.html` | `multi-day-chat.html` with WhatsApp Web's prompt "Click here to get older messages from your phone." in a 40px row above the oldest day. The prompt's markup (a `role="button"` in its own row) is a guess; a real snapshot should be taken scrolled to the very top of a Chat whose older history is only on the phone. |
| `translated-chat.html` | For auto-translation: a one-to-one Chat "Contact A" open, a Chat list of three rows (one with an unread badge, `aria-label="2 unread messages"`), the search box above it, messages with text, an emoji `<img alt>` and a line break, a photo without text, a message cut short behind "Read more", and the message box with a send button. The tests add WhatsApp Web's behaviour (opening a clicked Chat, search results, sending) with `../testing/emulate-chats.ts`. The unread badge, search box and send button markup are guesses. |
| `modern-chat.html` | Shaped after a masked diagnosis of the real page (Nov 2026, the options page's **Diagnose WhatsApp Web**): message `data-id`s are only the message's key (no `true_`/`false_`), no `message-in`/`message-out` classes, Chat list rows are `role="row"`, no send icon while the message box is empty. Who sent a message shows only in which side its bubble sits on (`.wrap.start` / `.wrap.end`); one bubble has a small reaction chip beside it. The tests also run it right-to-left. |
| `unrelated-page.html` | A page that is not WhatsApp Web's Chat view |

A snapshot is static: WhatsApp Web's own scripts don't run in it, so nothing loads when the
adapter scrolls to the top or clicks the older-messages prompt. The tests of `loadOlder` play
WhatsApp Web's part themselves (they add rows of older messages to the snapshot when it
scrolls to the top or the prompt is clicked), and check what the adapter then reports.

The adapter reads divider labels relative to a given "today" and locale, so tests of
`multi-day-chat.html` pass `today: 11 Nov 2026` and `locale: 'en-GB'`; a real snapshot
needs the date it was taken and the language WhatsApp Web was showing.

Each snapshot embeds a small `<style>` block that fixes the layout the tests assert
(nav rail 64px, Chat list 400px, Chat header 59px, message box 62px, 6px scrollbar).
A real snapshot will carry WhatsApp's own stylesheet instead; update the expected
numbers in the tests to match the real layout at 1280x800.

## Replacing a snapshot with a real, scrubbed one

1. Open WhatsApp Web in Chrome, open a Chat, and resize the window so the page is
   1280x800 (DevTools device toolbar: Responsive, 1280 x 800, zoom 100%).
2. In DevTools, Elements panel, right-click the `<html>` element, **Copy > Copy outerHTML**,
   and paste it into a new file here.
3. Keep layout working offline: WhatsApp's CSS is in external `<link rel="stylesheet">`
   files. Either inline what the Chat view needs into a `<style>` block, or (simpler)
   keep only the Chat-view structure and a small `<style>` like the synthetic files.
   Remove every `<script>` element.
4. **Scrub personal content before committing.** Replace, at least:
   - Chat names, contact names and phone numbers (header, Chat list, sender names,
     `title`/`aria-label` attributes, `data-pre-plain-text`);
   - message text, link previews, captions, and `data-id` values (they contain phone
     numbers, e.g. `false_4915112345678@c.us_...`);
   - every `img`/`src`/`srcset`/`style="background-image"` (profile photos, media
     thumbnails): point them at nothing or a blank data URL.
   Search the file for digits runs (`[0-9]{6,}`) and `@c.us` / `@g.us` before committing.
5. Put a comment at the top saying it is a real, scrubbed snapshot and the date taken.
6. Run `npm test`. If the adapter fails, fix the selectors in `../selectors.ts`
   (and, if needed, `../whatsapp-web-page.ts`), not the tests' expectations about
   behaviour; only the layout numbers should change with a new snapshot.
