import { describe, expect, test } from 'vitest';
import { createTelegram } from './telegram';

/** A fetch that answers every Bot API call with message id 7 and records the calls. */
function recordingFetch() {
  const calls: { url: string; form: FormData }[] = [];
  const fetchFn = async (url: string, init?: RequestInit) => {
    calls.push({ url, form: init?.body as FormData });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 7 } }));
  };
  return { calls, fetchFn };
}

describe('sending a file to Telegram', () => {
  test('uses the Bot API method and field for its kind, with its name, caption and the message it replies to', async () => {
    const { calls, fetchFn } = recordingFetch();
    const telegram = createTelegram('TOKEN', fetchFn);

    const id = await telegram.sendFile('42', new Blob(['%PDF'], { type: 'application/pdf' }), {
      as: 'document',
      fileName: 'contract.pdf',
      caption: 'from Contact A',
      replyTo: 3,
    });

    expect(id).toBe(7);
    expect(calls[0]!.url).toBe('https://api.telegram.org/botTOKEN/sendDocument');
    const form = calls[0]!.form;
    expect(form.get('chat_id')).toBe('42');
    expect((form.get('document') as File).name).toBe('contract.pdf');
    expect(form.get('caption')).toBe('from Contact A');
    expect(JSON.parse(form.get('reply_parameters') as string)).toEqual({ message_id: 3, allow_sending_without_reply: true });
  });

  test('sends photos, videos, voice notes and audio as such', async () => {
    const { calls, fetchFn } = recordingFetch();
    const telegram = createTelegram('TOKEN', fetchFn);

    for (const as of ['photo', 'video', 'voice', 'audio'] as const) await telegram.sendFile('42', new Blob(['x']), { as });

    expect(calls.map((call) => call.url.split('/').pop())).toEqual(['sendPhoto', 'sendVideo', 'sendVoice', 'sendAudio']);
    expect(calls.map((call) => [...call.form.keys()].find((key) => key !== 'chat_id'))).toEqual(['photo', 'video', 'voice', 'audio']);
  });
});
