import { webStyle } from '@stockbot/ui/theme';

// The sign-in card's own type. These were CSS classes on Mantine elements
// (.login-brand, .login-lede); the colors are fixed because the card stays
// light in both color schemes.
export const loginBrand = [{ color: '#1c1915' }, webStyle({ letterSpacing: '-0.04em' })];
export const loginLede = { marginTop: 8, color: '#5e584e' } as const;
