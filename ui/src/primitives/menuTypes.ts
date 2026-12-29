import type { ReactNode } from 'react';
import type { ThemeColor } from '../theme/themeVars';

/** What a Menu hands its target: spread these onto an ActionIcon or Button. */
export interface MenuTargetProps {
  ref: (node: unknown) => void;
  onPress: () => void;
  'aria-haspopup': 'menu';
  'aria-expanded': boolean;
  'aria-controls'?: string;
}

export interface MenuProps {
  /** Renders the button that opens the menu, given the props it must carry. */
  target: (props: MenuTargetProps) => ReactNode;
  children?: ReactNode;
  /** Where the list opens: under the target, aligned to its end (default) or start. */
  position?: 'bottom-end' | 'bottom-start';
  /** Web-only CSS and test hook on the dropdown (`data-ui`). */
  dropdownWebHook?: string;
  /** Web only: render into this element instead of the page body (the parity page's frames). */
  /** Opens on first render (the parity page). */
  defaultOpened?: boolean;
  /** Called when the menu opens or closes. */
  onOpenChange?: (opened: boolean) => void;
  portalTarget?: HTMLElement | null;
}

export interface MenuItemProps {
  children?: ReactNode;
  onPress?: () => void;
  /** An in-app path, moved to through the app's NavigationProvider. */
  to?: string;
  /** A theme color for a destructive or special action (`red`). */
  color?: ThemeColor;
  disabled?: boolean;
  leftSection?: ReactNode;
  /** At the end of the item (a count badge). */
  rightSection?: ReactNode;
  webHook?: string;
  'aria-expanded'?: boolean;
  'aria-controls'?: string;
}

export interface MenuLabelProps {
  children?: ReactNode;
  /** Web-only CSS hook (`data-ui`). */
  webHook?: string;
}
