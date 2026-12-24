import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OffContributionSheet } from './OffContributionSheet';
import { LOCAL_OFF_OWNER, setOffAccount } from './offAccount';

const PASSWORD = 'correct-horse-battery';
const PHOTO_BYTES = 'photo-bytes-marker';

let requests: { url: string; body: FormData }[];
let failSlots: Set<string>;
let dims: { width: number; height: number };

beforeEach(() => {
  window.localStorage.clear();
  requests = [];
  failSlots = new Set();
  dims = { width: 1200, height: 900 };
  vi.stubGlobal('createImageBitmap', () => Promise.resolve({ ...dims, close: () => {} }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: () => {} } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) => { cb(new Blob([PHOTO_BYTES], { type: 'image/jpeg' })); });
  URL.createObjectURL = () => 'blob:preview';
  URL.revokeObjectURL = () => {};
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    const body = init?.body as FormData;
    requests.push({ url, body });
    if (url.endsWith('/cgi/product_image_upload.pl')) {
      const slot = String(body.get('imagefield')).replace('_en', '');
      if (failSlots.has(slot)) return Promise.resolve(new Response(JSON.stringify({ status: 'error' }), { status: 200 }));
      return Promise.resolve(new Response(JSON.stringify({ status: 'status ok' }), { status: 200 }));
    }
    return Promise.resolve(new Response(JSON.stringify({ status: 1 }), { status: 200 }));
  });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const link = () => setOffAccount(LOCAL_OFF_OWNER, { userId: 'ada', password: PASSWORD });
const sheet = () => render(<OffContributionSheet opened onClose={() => {}} barcode="012345" database="openfoodfacts" name="Oat milk" />);
const attach = (label: string) => {
  const input = screen.getByLabelText(`${label} photo file`);
  fireEvent.change(input, { target: { files: [new File(['x'], 'p.jpg', { type: 'image/jpeg' })] } });
};
const send = () => fireEvent.click(screen.getByRole('button', { name: /^(Send to|Retry)/ }));

describe('Open Food Facts review sheet', () => {
  it('sends the fields before the photos and says thanks', async () => {
    link();
    sheet();
    fireEvent.change(screen.getByLabelText('Product name'), { target: { value: 'Oat drink' } });
    attach('Front');
    await screen.findByAltText('Front photo');
    expect(screen.getByRole('link', { name: /open licence/ })).toHaveAttribute('href', 'https://world.openfoodfacts.org/terms-of-use');
    send();
    expect(await screen.findByText('Added to Open Food Facts. Thanks!')).toBeVisible();
    expect(requests.map((r) => r.url.split('/').pop())).toEqual(['product_jqm2.pl', 'product_image_upload.pl']);
    expect(requests[0]?.body.get('product_name')).toBe('Oat drink');
    expect(requests[1]?.body.get('imagefield')).toBe('front_en');
    expect(screen.getByRole('link', { name: 'View on Open Food Facts ↗' })).toHaveAttribute('href', 'https://world.openfoodfacts.org/product/012345');
  });

  it('refuses a tiny photo before any request', async () => {
    link();
    sheet();
    dims = { width: 1000, height: 500 };
    attach('Front');
    expect(await screen.findByText('That picture is too small. Use a photo at least 640 pixels on its shorter side.')).toBeVisible();
    expect(screen.queryByAltText('Front photo')).not.toBeInTheDocument();
    expect(requests).toEqual([]);
  });

  it('names a photo that failed and retries only that one', async () => {
    link();
    sheet();
    attach('Front');
    await screen.findByAltText('Front photo');
    attach('Ingredients');
    await screen.findByAltText('Ingredients photo');
    failSlots.add('ingredients');
    send();
    expect(await screen.findByText("Some photos didn't send: Ingredients.")).toBeVisible();
    expect(requests.map((r) => String(r.body.get('imagefield') ?? 'fields'))).toEqual(['fields', 'front_en', 'ingredients_en']);
    requests.length = 0;
    failSlots.clear();
    send();
    expect(await screen.findByText('Added to Open Food Facts. Thanks!')).toBeVisible();
    expect(requests.map((r) => String(r.body.get('imagefield')))).toEqual(['ingredients_en']);
  });

  it('sends a name corrected after the fields went out before retrying the photo', async () => {
    link();
    sheet();
    attach('Ingredients');
    await screen.findByAltText('Ingredients photo');
    failSlots.add('ingredients');
    send();
    await screen.findByText("Some photos didn't send: Ingredients.");
    requests.length = 0;
    failSlots.clear();
    fireEvent.change(screen.getByLabelText('Product name'), { target: { value: 'Oat drink' } });
    send();
    expect(await screen.findByText('Added to Open Food Facts. Thanks!')).toBeVisible();
    expect(requests.map((r) => String(r.body.get('imagefield') ?? 'fields'))).toEqual(['fields', 'ingredients_en']);
    expect(requests[0]?.body.get('product_name')).toBe('Oat drink');
  });

  it('prefills the quantity it is given', () => {
    link();
    render(<OffContributionSheet opened onClose={() => {}} barcode="012345" database="openfoodfacts" name="Oat milk" quantity="12 oz" />);
    expect(screen.getByLabelText('Quantity')).toHaveValue('12 oz');
  });

  it('lets a photo be removed', async () => {
    link();
    sheet();
    attach('Front');
    await screen.findByAltText('Front photo');
    fireEvent.click(screen.getByRole('button', { name: 'Remove: Front' }));
    expect(screen.queryByAltText('Front photo')).not.toBeInTheDocument();
  });

  it('sends nothing and points to Settings when no account is linked', () => {
    sheet();
    expect(screen.getByText('Link your Open Food Facts account in Settings to add products from here.')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Open Settings' })).toHaveAttribute('href', '/settings');
    expect(screen.queryByRole('button', { name: /^Send to/ })).not.toBeInTheDocument();
    expect(requests).toEqual([]);
  });

  it("keeps the password and photo bytes away from Stockbot's own origin", async () => {
    link();
    sheet();
    attach('Front');
    await screen.findByAltText('Front photo');
    send();
    await screen.findByText('Added to Open Food Facts. Thanks!');
    await waitFor(() => { expect(requests.length).toBe(2); });
    const own = requests.filter((r) => !r.url.startsWith('https://world.openfoodfacts.org/'));
    expect(own).toEqual([]);
    expect(requests.every((r) => r.url.startsWith('https://world.openfoodfacts.org/'))).toBe(true);
  });
});
