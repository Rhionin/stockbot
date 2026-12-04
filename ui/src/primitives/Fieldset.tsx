import { Text as NativeText, View } from 'react-native';
import { useTheme } from '../theme';
import { spacing } from './spacing';
import type { FieldsetProps } from './fieldsetTypes';

export type { FieldsetProps } from './fieldsetTypes';

/** Mantine's default Fieldset on native: a bordered group named by its legend. */
export function Fieldset({ legend, children, padding }: FieldsetProps) {
  const theme = useTheme();
  return (
    <View
      role="group"
      aria-label={legend}
      style={{
        ...(padding === undefined
          ? {
              paddingTop: theme.length('--mantine-spacing-xs'),
              paddingHorizontal: theme.length('--mantine-spacing-lg'),
              paddingBottom: theme.length('--mantine-spacing-lg'),
            }
          : { padding: spacing(theme, padding) }),
        marginHorizontal: theme.rem(2),
        borderWidth: theme.rem(1),
        borderColor: theme.color('--ui-fieldset-border'),
        borderRadius: theme.length('--mantine-radius-default'),
        backgroundColor: theme.color('--ui-fieldset-bg'),
      }}
    >
      <NativeText
        style={{
          marginBottom: theme.length('--mantine-spacing-sm'),
          fontSize: theme.length('--mantine-font-size-sm'),
          color: theme.color('--mantine-color-text'),
        }}
      >
        {legend}
      </NativeText>
      {children}
    </View>
  );
}
