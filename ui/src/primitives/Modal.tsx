import { Modal as NativeModal, Pressable, ScrollView, Text, View } from 'react-native';
import { useTheme } from '../theme';
import { MODAL_WIDTH, type ModalProps } from './modalSizes';

export type { ModalProps } from './modalSizes';

/** Native twin of the web Modal: a transparent React Native Modal over a dimmed page. */
export function Modal({ opened, onClose, title, size = 'md', children, withCloseButton = true, closeLabel = 'Close', closeOnClickOutside = true, centered = false, fullScreen = false, testID }: ModalProps) {
  const theme = useTheme();
  return (
    <NativeModal visible={opened} transparent animationType="fade" onRequestClose={onClose} testID={testID}>
      <Pressable
        accessible={false}
        onPress={closeOnClickOutside ? onClose : undefined}
        style={{ flex: 1, justifyContent: centered ? 'center' : 'flex-start', alignItems: 'center', paddingTop: centered || fullScreen ? 0 : 24 }}
      >
        <View pointerEvents="none" style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'black', opacity: 0.6 }} />
        <Pressable
          role="dialog"
          aria-modal
          aria-label={title}
          style={{
            width: fullScreen ? '100%' : '90%',
            maxWidth: fullScreen ? '100%' : theme.rem(MODAL_WIDTH[size]),
            maxHeight: fullScreen ? '100%' : '90%',
            height: fullScreen ? '100%' : undefined,
            borderRadius: fullScreen ? 0 : theme.length('--mantine-radius-default'),
            backgroundColor: theme.color('--mantine-color-body'),
          }}
        >
          {title || withCloseButton ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: theme.length('--mantine-spacing-md') }}>
              {title ? <Text role="heading" style={{ fontSize: theme.length('--mantine-font-size-md'), color: theme.color('--mantine-color-text') }}>{title}</Text> : <View />}
              {withCloseButton ? (
                <Pressable role="button" aria-label={closeLabel} onPress={onClose}>
                  <Text style={{ color: theme.color('--mantine-color-text') }}>✕</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
          <ScrollView contentContainerStyle={{ padding: theme.length('--mantine-spacing-md'), paddingTop: title || withCloseButton ? 0 : theme.length('--mantine-spacing-md') }}>
            {children}
          </ScrollView>
        </Pressable>
      </Pressable>
    </NativeModal>
  );
}
