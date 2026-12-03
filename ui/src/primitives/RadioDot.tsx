import { View } from 'react-native';

export function RadioDot({ size, color }: { size: number; color: string }) {
  return <View style={{ width: size, height: size, borderRadius: size, backgroundColor: color }} />;
}
