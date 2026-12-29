import { Text } from 'react-native';
import type { ChevronIconProps } from './chevronIconTypes';

/** Native stand-in until the Android shell picks an icon library. */
export function ChevronIcon({ direction }: ChevronIconProps) {
  return <Text>{direction === 'up' ? '▴' : '▾'}</Text>;
}
