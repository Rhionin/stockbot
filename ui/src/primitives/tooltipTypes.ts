import type { ReactNode } from 'react';

export interface TooltipProps {
  label: ReactNode;
  children: ReactNode;
  /** Wraps the label onto several lines, up to `maxWidth` design pixels wide. */
  multiline?: boolean;
  maxWidth?: number;
  withArrow?: boolean;
}
