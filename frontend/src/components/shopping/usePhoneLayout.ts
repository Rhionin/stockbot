import { useEffect, useState } from 'react';

/** The phone breakpoint the Shopping List uses for sheets and compact rows. */
export const PHONE_QUERY = '(max-width: 47.99em)';

const matchesPhone = () => typeof window.matchMedia === 'function' && window.matchMedia(PHONE_QUERY).matches;

/** True while the window is phone-sized; follows rotation and resizes. */
export function usePhoneLayout(): boolean {
  const [phone, setPhone] = useState(matchesPhone);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined;
    const media = window.matchMedia(PHONE_QUERY);
    const update = () => setPhone(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return phone;
}
