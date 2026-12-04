import type { SizeKey } from '../theme/themeVars';

/** Mantine's --modal-size-* in design pixels (rem-scaled with the app's root size). */
export const MODAL_WIDTH: Record<SizeKey, number> = { xs: 320, sm: 380, md: 440, lg: 620, xl: 780 };

export interface ModalProps {
  opened: boolean;
  onClose: () => void;
  title?: string;
  size?: SizeKey;
  children?: import('react').ReactNode;
  /** Shows the close button in the header (default true). */
  withCloseButton?: boolean;
  /** The close button's accessible name (default "Close"). */
  closeLabel?: string;
  /** Web-only CSS and test hook on the close button (`data-ui`). */
  closeWebHook?: string;
  /** Web-only CSS and test hook on the title (`data-ui`). */
  titleWebHook?: string;
  closeOnClickOutside?: boolean;
  closeOnEscape?: boolean;
  /** Centers the dialog vertically instead of near the top. */
  centered?: boolean;
  /** Fills the screen, without the rounded frame (a phone's pairing code). */
  fullScreen?: boolean;
  /** Web-only CSS and test hook on the body that holds the children (`data-ui`). */
  bodyWebHook?: string;
  /** Web-only CSS and test hook on the dialog element (`data-ui`). */
  webHook?: string;
  testID?: string;
  /** Web only: render into this element instead of the page body (the parity page's frames). */
  portalTarget?: HTMLElement | null;
}
