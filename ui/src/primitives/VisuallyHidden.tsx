import type { ReactNode } from 'react';
import { Text as NativeText, type TextStyle } from 'react-native';
import { webStyle } from '../theme';

/**
 * Mantine's VisuallyHidden: text that screen readers announce and sighted users do
 * not see. Inside another Text it is an inline run of that text.
 */
export function VisuallyHidden({ children }: { children?: ReactNode }) {
  return <NativeText style={hidden}>{children}</NativeText>;
}

const hidden: TextStyle[] = [
  { position: 'absolute', width: 1, height: 1, overflow: 'hidden', padding: 0, margin: -1, borderWidth: 0 },
  webStyle({ clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' }) as TextStyle,
];
