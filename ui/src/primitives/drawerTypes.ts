import type { ReactNode } from 'react';
import type { SizeKey } from '../theme/themeVars';

/** Mantine's --drawer-size-* in design pixels: the sheet's height (bottom) or width (right). */
export const DRAWER_SIZE: Record<SizeKey, number> = { xs: 320, sm: 380, md: 440, lg: 620, xl: 780 };

export interface DrawerProps {
  opened: boolean;
  onClose: () => void;
  title?: string;
  children?: ReactNode;
  /** A bottom sheet (default) or a panel from the right edge. */
  position?: 'bottom' | 'right';
  /** The sheet's height (bottom) or width (right), capped at the viewport. */
  size?: SizeKey;
  withCloseButton?: boolean;
  /** The close button's accessible name (default "Close"). */
  closeLabel?: string;
  closeOnClickOutside?: boolean;
  closeOnEscape?: boolean;
  /** Web-only CSS and test hook on the sheet (`data-ui`). */
  webHook?: string;
  /** Web-only CSS and test hook on the body that holds the children (`data-ui`). */
  bodyWebHook?: string;
  testID?: string;
  /** Web only: render into this element instead of the page body (the parity page's frames). */
  portalTarget?: HTMLElement | null;
}
