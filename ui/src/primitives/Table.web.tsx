import { useContext, type CSSProperties } from 'react';
import { useTheme } from '../theme';
import { spacing } from './spacing';
import { TableSpacingContext, type TableCellProps, type TableProps, type TableSectionProps } from './tableTypes';

export type { TableCellProps, TableProps, TableSectionProps } from './tableTypes';

/**
 * A data table with Mantine's look: full width, small text, a hairline under
 * every row. The web renders real table elements so rows and headers keep
 * their semantics.
 */
export function Table({ children, horizontalSpacing = 'xs', verticalSpacing = 7, 'aria-label': ariaLabel, testID, webHook }: TableProps) {
  const theme = useTheme();
  return (
    <TableSpacingContext.Provider value={{ horizontal: horizontalSpacing, vertical: verticalSpacing }}>
      <table
        aria-label={ariaLabel}
        data-testid={testID}
        data-ui={['table', webHook].filter(Boolean).join(' ')}
        style={{
          width: '100%',
          borderCollapse: 'collapse',
          captionSide: 'bottom',
          lineHeight: 'var(--mantine-line-height)',
          fontSize: theme.length('--mantine-font-size-sm') as unknown as string,
          color: 'var(--mantine-color-text)',
        }}
      >
        {children}
      </table>
    </TableSpacingContext.Provider>
  );
}

export function TableHead({ children }: TableSectionProps) {
  return <thead>{children}</thead>;
}

export function TableBody({ children }: TableSectionProps) {
  return <tbody>{children}</tbody>;
}

export function TableRow({ children }: TableSectionProps) {
  return <tr style={{ borderBottom: '1px solid var(--ui-table-border)' }}>{children}</tr>;
}

function useCellStyle(): CSSProperties {
  const theme = useTheme();
  const { horizontal, vertical } = useContext(TableSpacingContext);
  return {
    padding: `${spacing(theme, vertical) as unknown as string} ${spacing(theme, horizontal) as unknown as string}`,
    textAlign: 'start',
  };
}

export function TableHeader({ children, colSpan, webHook, dataLabel }: TableCellProps) {
  const style = useCellStyle();
  return (
    <th colSpan={colSpan} data-ui={webHook} data-label={dataLabel} style={{ ...style, fontWeight: 700 }}>
      {children}
    </th>
  );
}

export function TableCell({ children, colSpan, webHook, dataLabel }: TableCellProps) {
  const style = useCellStyle();
  return (
    <td colSpan={colSpan} data-ui={webHook} data-label={dataLabel} style={style}>
      {children}
    </td>
  );
}
