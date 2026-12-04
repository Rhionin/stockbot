import { createContext, type ReactNode } from 'react';
import type { Spacing } from './spacing';

export interface TableProps {
  children?: ReactNode;
  /** Cell padding at the sides; Mantine's default is `xs`. */
  horizontalSpacing?: Spacing;
  /** Cell padding above and below, in design pixels or a theme key. */
  verticalSpacing?: Spacing;
  'aria-label'?: string;
  testID?: string;
  /** Web-only CSS hook (`data-ui`) on the table element. */
  webHook?: string;
}

export interface TableSectionProps {
  children?: ReactNode;
}

export interface TableCellProps {
  children?: ReactNode;
  /** Web only: the column's name as a `data-label` attribute, for a stacked phone layout in page CSS. */
  dataLabel?: string;
  colSpan?: number;
  webHook?: string;
}

export interface TableSpacing {
  horizontal: Spacing;
  vertical: Spacing;
}

export const TableSpacingContext = createContext<TableSpacing>({ horizontal: 'xs', vertical: 7 });
