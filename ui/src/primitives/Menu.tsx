import { createContext, useContext, useState, type ReactNode } from 'react';
import { Modal as NativeModal, Pressable, Text, View } from 'react-native';
import { useTheme } from '../theme';
import { useAppNavigate } from './navigation';
import type { MenuItemProps, MenuProps, MenuTargetProps } from './menuTypes';

export type { MenuItemProps, MenuProps, MenuTargetProps } from './menuTypes';

const MenuContext = createContext<{ close: () => void } | null>(null);

/** Native twin of the web Menu: the target opens an action sheet over a dimmed screen. */
export function Menu({ target, children, defaultOpened = false, onOpenChange }: MenuProps) {
  const theme = useTheme();
  const [opened, setOpenedState] = useState(defaultOpened);
  const setOpened = (next: boolean) => {
    setOpenedState(next);
    onOpenChange?.(next);
  };
  const targetProps: MenuTargetProps = {
    ref: () => undefined,
    onPress: () => setOpened(true),
    'aria-haspopup': 'menu',
    'aria-expanded': opened,
  };
  return (
    <>
      {target(targetProps)}
      <NativeModal visible={opened} transparent animationType="fade" onRequestClose={() => setOpened(false)}>
        <Pressable accessible={false} onPress={() => setOpened(false)} style={{ flex: 1, justifyContent: 'flex-end' }}>
          <View pointerEvents="none" style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'black', opacity: 0.4 }} />
          <View role="menu" style={{ backgroundColor: theme.color('--ui-popover-bg'), padding: theme.length('--mantine-spacing-xs') }}>
            <MenuContext.Provider value={{ close: () => setOpened(false) }}>{children}</MenuContext.Provider>
          </View>
        </Pressable>
      </NativeModal>
    </>
  );
}

export function MenuItem({ children, onPress, to, color, disabled = false, rightSection }: MenuItemProps) {
  const theme = useTheme();
  const menu = useContext(MenuContext);
  const navigate = useAppNavigate();
  return (
    <Pressable
      role="menuitem"
      aria-disabled={disabled}
      onPress={() => {
        if (disabled) return;
        menu?.close();
        if (to !== undefined && navigate) navigate(to);
        else onPress?.();
      }}
      style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', paddingHorizontal: theme.length('--mantine-spacing-sm') }}
    >
      <Text style={{ flex: 1, color: theme.color(color ? `--mantine-color-${color}-text` : '--mantine-color-text'), opacity: disabled ? 0.6 : 1 }}>{children}</Text>
      {rightSection}
    </Pressable>
  );
}

export function MenuLabel({ children }: { children?: ReactNode; webHook?: string }) {
  const theme = useTheme();
  return <Text style={{ color: theme.color('--mantine-color-dimmed'), fontSize: theme.length('--mantine-font-size-xs'), padding: theme.length('--mantine-spacing-xs') }}>{children}</Text>;
}

export function MenuDivider() {
  const theme = useTheme();
  return <View role="separator" style={{ height: 1, backgroundColor: theme.color('--ui-popover-border'), marginVertical: 4 }} />;
}
