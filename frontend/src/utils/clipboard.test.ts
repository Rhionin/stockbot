import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyTextIfSupported } from './clipboard';

describe('copyTextIfSupported', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('writes the text when the browser has a clipboard', () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });

    copyTextIfSupported('https://example.test/invite');

    expect(writeText).toHaveBeenCalledWith('https://example.test/invite');
  });

  it('does nothing on a page with no clipboard, such as plain HTTP', () => {
    vi.stubGlobal('navigator', {});

    expect(() => copyTextIfSupported('https://example.test/invite')).not.toThrow();
  });
});
