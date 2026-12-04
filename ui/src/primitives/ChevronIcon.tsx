import { Text } from 'react-native';

/** Native stand-in until the Android shell picks an icon library. */
export function ChevronIcon({ direction }: { direction: 'up' | 'down'; size?: string }) {
  return <Text>{direction === 'up' ? '▴' : '▾'}</Text>;
}
