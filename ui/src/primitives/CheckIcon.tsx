import { Text } from 'react-native';

/** Native stand-in until the Android shell picks an icon library. */
export function CheckIcon({ color }: { color: string }) {
  return <Text style={{ color, fontWeight: '700' }}>✓</Text>;
}
