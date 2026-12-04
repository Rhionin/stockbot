import type { ReactNode } from 'react';
import { Text, UnstyledButton } from '@stockbot/ui/primitives';
import { useTheme } from '@stockbot/ui/theme';

export interface SheetChoiceProps {
  onPress: () => void;
  disabled?: boolean;
  /** The bold first line. Omit it to lay out `children` yourself. */
  name?: string;
  /** A quieter second line under the name. */
  reason?: string;
  children?: ReactNode;
  webHook?: string;
}

/** One pressable row in a bottom sheet's list: a group to move into, a product to pick. */
export function SheetChoice({ onPress, disabled, name, reason, children, webHook }: SheetChoiceProps) {
  const theme = useTheme();
  return (
    <UnstyledButton
      onPress={onPress}
      disabled={disabled}
      webHook={webHook ? `shelf-sheet-choice ${webHook}` : 'shelf-sheet-choice'}
      style={{
        alignItems: 'flex-start',
        gap: 2,
        width: '100%',
        minHeight: theme.rem(44),
        paddingVertical: theme.length('--mantine-spacing-xs'),
        paddingHorizontal: theme.length('--mantine-spacing-sm'),
        borderRadius: theme.length('--mantine-radius-sm'),
      }}
    >
      {name !== undefined ? <SheetChoiceName>{name}</SheetChoiceName> : null}
      {reason !== undefined ? <Text size="sm" c="dimmed">{reason}</Text> : null}
      {children}
    </UnstyledButton>
  );
}

export function SheetChoiceName({ children }: { children: ReactNode }) {
  return <Text span fw={650}>{children}</Text>;
}
