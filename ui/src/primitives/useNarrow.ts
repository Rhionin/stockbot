import { useWindowDimensions } from 'react-native';

/** Mantine's `sm` breakpoint (48em at 16px) minus a hair, as in `@media (max-width: 47.99em)`. */
const NARROW_MAX_WIDTH = 767.84;

/** True on phone-width windows, where touch targets grow to 44px. */
export function useNarrow(): boolean {
  return useWindowDimensions().width <= NARROW_MAX_WIDTH;
}
