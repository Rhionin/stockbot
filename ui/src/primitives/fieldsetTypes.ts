import type { ReactNode } from 'react';
import type { Spacing } from './spacing';

export interface FieldsetProps {
  legend: string;
  children?: ReactNode;
  /** Padding on every side. Without it, Mantine's default: `xs` above, `lg` on the other sides. */
  padding?: Spacing;
  /** Web-only CSS hook (`data-ui`). */
  webHook?: string;
}
