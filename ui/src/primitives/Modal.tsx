import { Modal as NativeModal, Pressable, ScrollView, Text, View } from 'react-native';
import { useTheme } from '../theme';
import { MODAL_WIDTH, type ModalProps } from './modalSizes';

export type { ModalProps } from './modalSizes';

/** Native twin of the web Modal: a transparent React Native Modal over a dimmed page. */
export function Modal({ opened, onClose, title, size = 'md', children, withCloseButton = true, closeOnClickOutside = true, centered = false, testID }: ModalProps) {
  const theme = useTheme();
  return (
    <NativeModal visible={opened} transparent animationType="fade" onRequestClose={onClose} testID={testID}>
      <Pressable
        accessible={false}
        onPress={closeOnClickOutside ? onClose : undefined}
        style={{ flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.6)', justifyContent: centered ? 'center' : 'flex-start', alignItems: 'center', paddingTop: centered ? 0 : 24 }}
      >
        <Pressable
          role="dialog"
          aria-modal
          aria-label={title}
          style={{
            width: '90%',
            maxWidth: theme.rem(MODAL_WIDTH[size]),
            maxHeight: '90%',
            borderRadius: theme.length('--mantine-radius-default'),
            backgroundColor: theme.color('--mantine-color-body'),
          }}
        >
          {title || withCloseButton ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: theme.length('--mantine-spacing-md') }}>
              {title ? <Text role="heading" style={{ fontSize: theme.length('--mantine-font-size-md'), color: theme.color('--mantine-color-text') }}>{title}</Text> : <View />}
              {withCloseButton ? (
                <Pressable role="button" aria-label="Close" onPress={onClose}>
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
