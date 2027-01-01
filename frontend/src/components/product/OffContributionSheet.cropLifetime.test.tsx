import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OffContributionSheet } from './OffContributionSheet';
import { LOCAL_OFF_OWNER, setOffAccount } from './offAccount';

// Every picture decode waits until the test answers it: the first decode of a
// file is "inspect" (opening the crop view), the next is "Use photo".
let decodes: Array<(bitmap: { width: number; height: number; close: () => void }) => void>;
let created: string[];
let revoked: string[];
const originalCreate = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
const originalRevoke = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');

beforeEach(() => {
  window.localStorage.clear();
  decodes = [];
  created = [];
  revoked = [];
  vi.stubGlobal('createImageBitmap', () => new Promise((resolve) => { decodes.push(resolve); }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({
    setTransform: () => undefined,
    drawImage: () => undefined,
  }) as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) => { cb(new Blob(['jpeg'], { type: 'image/jpeg' })); });
  URL.createObjectURL = () => {
    const url = `blob:${created.length + 1}`;
    created.push(url);
    return url;
  };
  URL.revokeObjectURL = (url: string) => { revoked.push(url); };
  vi.stubGlobal('fetch', () => Promise.reject(new Error('no request expected')));
  setOffAccount(LOCAL_OFF_OWNER, { userId: 'ada', password: 'correct-horse-battery' });
});
afterEach(() => {
  for (const [name, original] of [['createObjectURL', originalCreate], ['revokeObjectURL', originalRevoke]] as const) {
    if (original === undefined) Reflect.deleteProperty(URL, name);
    else Object.defineProperty(URL, name, original);
  }
  vi.restoreAllMocks();
});

const sheetProps = { onClose: () => undefined, barcode: '012345', database: 'openfoodfacts' as const, name: 'Oat milk' };
const renderSheet = () => render(<OffContributionSheet opened {...sheetProps} />);

const attach = (label: string) => {
  fireEvent.change(screen.getByLabelText(`${label} photo file`), {
    target: { files: [new File(['x'], `${label}.jpg`, { type: 'image/jpeg' })] },
  });
};

const decode = async (index: number) => {
  const answer = decodes[index];
  if (answer === undefined) throw new Error(`decode ${index} was not started`);
  await act(async () => { answer({ width: 1200, height: 900, close: () => undefined }); });
};

const cropOpen = () => screen.queryByRole('group', { name: 'Crop area' }) !== null;
const live = () => created.filter((url) => !revoked.includes(url));

describe('Open Food Facts crop preview lifetime', () => {
  it('revokes the crop preview when the sheet unmounts mid-crop', async () => {
    const view = renderSheet();
    attach('Front');
    await decode(0);
    expect(cropOpen()).toBe(true);
    expect(created).toEqual(['blob:1']);

    view.unmount();

    expect(live()).toEqual([]);
  });

  it('makes no preview when the sheet unmounts while the photo is still being read', async () => {
    const view = renderSheet();
    attach('Front');
    expect(decodes).toHaveLength(1);

    view.unmount();
    await decode(0);

    expect(created).toEqual([]);
  });

  it('crops only the newest pick when two are made before the first is read', async () => {
    renderSheet();
    attach('Front');
    attach('Nutrition facts');
    await decode(1);
    await decode(0);
    expect(cropOpen()).toBe(true);
    expect(created).toEqual(['blob:1']);

    fireEvent.click(screen.getByRole('button', { name: 'Use photo' }));
    await decode(2);

    expect(cropOpen()).toBe(false);
    expect(screen.getByAltText('Nutrition facts photo')).toBeInTheDocument();
    expect(screen.queryByAltText('Front photo')).not.toBeInTheDocument();
    expect(live()).toEqual(['blob:2']);
  });

  it('keeps a cancelled photo out of its slot when Cancel is pressed during Use photo', async () => {
    renderSheet();
    attach('Front');
    await decode(0);
    fireEvent.click(screen.getByRole('button', { name: 'Use photo' }));
    expect(decodes).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(cropOpen()).toBe(false);
    expect(live()).toEqual([]);
    await decode(1);

    expect(screen.queryByAltText('Front photo')).not.toBeInTheDocument();
    expect(created).toEqual(['blob:1']);
  });

  it('leaves a newer crop open when a cancelled Use photo finishes under it', async () => {
    renderSheet();
    attach('Front');
    await decode(0);
    fireEvent.click(screen.getByRole('button', { name: 'Use photo' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    attach('Nutrition facts');
    await decode(2);
    expect(cropOpen()).toBe(true);

    await decode(1);

    expect(cropOpen()).toBe(true);
    expect(screen.getByRole('button', { name: 'Use photo' })).toBeEnabled();
    expect(live()).toEqual(['blob:2']);
    expect(screen.queryByAltText('Front photo')).not.toBeInTheDocument();
  });

  it('shows the form, not the abandoned crop, after closing the sheet mid-crop and opening it again', async () => {
    const onClose = vi.fn();
    const view = render(<OffContributionSheet opened {...sheetProps} onClose={onClose} />);
    attach('Front');
    await decode(0);
    expect(cropOpen()).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    view.rerender(<OffContributionSheet opened={false} {...sheetProps} onClose={onClose} />);
    view.rerender(<OffContributionSheet opened {...sheetProps} onClose={onClose} />);

    expect(cropOpen()).toBe(false);
    expect(screen.getByLabelText('Front photo file')).toBeInTheDocument();
    expect(live()).toEqual([]);
  });
});
