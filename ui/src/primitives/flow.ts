import { webStyle } from '../theme';

/**
 * react-native-web gives every View flex-shrink 0, min sizes of 0, and a
 * stacking context. Mantine's layout boxes are plain divs, so on the web the
 * shared layout primitives put the HTML defaults back. Native keeps Yoga's.
 */
export const htmlFlow = webStyle({
  flexShrink: 1,
  minWidth: 'auto',
  minHeight: 'auto',
  zIndex: 'auto',
});
