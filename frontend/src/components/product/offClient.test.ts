import { afterEach, describe, expect, it, vi } from 'vitest';
import { OffError, saveOffFields, uploadOffPhoto, verifyOffLogin } from './offClient';
import { TOO_SMALL_TEXT } from './offPhoto';

const account = { userId: 'ada', password: 'hunter2-secret' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

type Call = { url: string; init: RequestInit };
const stubFetch = (reply: () => Response) => {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit) => {
    calls.push({ url, init });
    return Promise.resolve(reply());
  }));
  return calls;
};

afterEach(() => vi.unstubAllGlobals());

describe('offClient', () => {
  it('saves fields as multipart to the right database host', async () => {
    const calls = stubFetch(() => json({ status: 1, status_verbose: 'fields saved' }));
    await saveOffFields(account, '123', { product_name: 'Beans' }, 'openpetfoodfacts');
    const [call] = calls;
    expect(call?.url).toBe('https://world.openpetfoodfacts.org/cgi/product_jqm2.pl');
    expect(call?.init.credentials).toBeUndefined();
    expect(call?.init.signal).toBeInstanceOf(AbortSignal);
    const form = call?.init.body as FormData;
    expect(Object.fromEntries(form.entries())).toMatchObject({
      code: '123', user_id: 'ada', password: 'hunter2-secret', product_name: 'Beans', app_name: 'Stockbot',
    });
  });

  it('uploads a photo with the slot field names', async () => {
    const calls = stubFetch(() => json({ status: 'status ok' }));
    await uploadOffPhoto(account, '123', 'front', new Blob(['x'], { type: 'image/jpeg' }), 'openbeautyfacts');
    expect(calls[0]?.url).toBe('https://world.openbeautyfacts.org/cgi/product_image_upload.pl');
    const form = calls[0]?.init.body as FormData;
    expect(form.get('imagefield')).toBe('front_en');
    expect(form.get('imgupload_front_en')).toBeInstanceOf(Blob);
    expect(form.get('code')).toBe('123');
  });

  it('turns a too-small picture into a friendly error', async () => {
    stubFetch(() => json({ status: 'status not ok', error: 'The picture is too small.' }));
    await expect(uploadOffPhoto(account, '1', 'front', new Blob(['x']), 'openfoodfacts'))
      .rejects.toMatchObject({ reason: 'too-small', message: TOO_SMALL_TEXT });
  });

  it('reports a wrong login without echoing the password', async () => {
    stubFetch(() => new Response('Incorrect user name or password', { status: 403 }));
    const failure = await verifyOffLogin(account).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(OffError);
    expect((failure as OffError).message).toBe("That username or password didn't work.");
    expect(JSON.stringify(failure)).not.toContain(account.password);
  });

  it('reports network failure and timeout', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))));
    await expect(verifyOffLogin(account)).rejects.toMatchObject({ reason: 'network' });
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new DOMException('slow', 'TimeoutError'))));
    await expect(verifyOffLogin(account)).rejects.toMatchObject({ reason: 'timeout' });
  });
});
