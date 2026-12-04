import { Text } from 'react-native';

/** Native stand-in until the Android shell picks an icon library: a word, not a glyph. */
export function VisibilityIcon({ reveal, size, color }: { reveal: boolean; size: number; color: string }) {
  return <Text style={{ fontSize: Math.max(10, size / 2), color }}>{reveal ? 'Hide' : 'Show'}</Text>;
}
