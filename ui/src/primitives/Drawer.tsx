import { Modal as NativeModal, Pressable, ScrollView, Text, View } from 'react-native';
import { useTheme } from '../theme';
import { DRAWER_SIZE, type DrawerProps } from './drawerTypes';

export type { DrawerProps } from './drawerTypes';

/** Native twin of the web Drawer: a sheet that slides up (or in from the right) over a dimmed screen. */
export function Drawer({ opened, onClose, title, children, position = 'bottom', size = 'md', withCloseButton = true, closeLabel = 'Close', closeOnClickOutside = true, testID }: DrawerProps) {
  const theme = useTheme();
  const bottom = position === 'bottom';
  const length = theme.rem(DRAWER_SIZE[size]);
  return (
    <NativeModal visible={opened} transparent animationType="slide" onRequestClose={onClose} testID={testID}>
      <View style={{ flex: 1, flexDirection: bottom ? 'column' : 'row', justifyContent: 'flex-end' }}>
        <Pressable accessible={false} onPress={closeOnClickOutside ? onClose : undefined} style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}>
          <View style={{ flex: 1, backgroundColor: 'black', opacity: 0.6 }} />
        </Pressable>
        <View
          role="dialog"
          aria-modal
          aria-label={title}
          style={{
            backgroundColor: theme.color('--mantine-color-body'),
            ...(bottom ? { height: length, maxHeight: '100%' } : { width: length, maxWidth: '100%', height: '100%' }),
          }}
        >
          {title || withCloseButton ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: theme.length('--mantine-spacing-md') }}>
              {title ? <Text role="heading" style={{ fontSize: theme.length('--mantine-font-size-md'), color: theme.color('--mantine-color-text') }}>{title}</Text> : <View />}
              {withCloseButton ? (
                <Pressable role="button" aria-label={closeLabel} onPress={onClose} style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}>
                  <Text style={{ color: theme.color('--mantine-color-text') }}>✕</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
          <ScrollView contentContainerStyle={{ padding: theme.length('--mantine-spacing-md'), paddingTop: 0 }}>{children}</ScrollView>
        </View>
      </View>
    </NativeModal>
  );
}
