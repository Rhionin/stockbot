import { vi } from 'vitest';
import { PHONE_QUERY } from '../components/shopping/usePhoneLayout';

/** Makes the Shopping List's phone breakpoint match, as on a phone-sized window. Undo with vi.restoreAllMocks(). */
export function mockPhoneLayout() {
  return vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
    matches: query === PHONE_QUERY,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }) as unknown as MediaQueryList);
}
