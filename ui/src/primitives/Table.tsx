import { useContext, type ReactNode } from 'react';
import { Text as NativeText, View } from 'react-native';
import { useTheme } from '../theme';
import { spacing } from './spacing';
import { TableSpacingContext, type TableCellProps, type TableProps, type TableSectionProps } from './tableTypes';

export type { TableCellProps, TableProps, TableSectionProps } from './tableTypes';

/** A data table: rows of equal-width cells with a hairline under every row. */
export function Table({ children, horizontalSpacing = 'xs', verticalSpacing = 7, 'aria-label': ariaLabel, testID }: TableProps) {
  return (
    <TableSpacingContext.Provider value={{ horizontal: horizontalSpacing, vertical: verticalSpacing }}>
      <View accessibilityLabel={ariaLabel} testID={testID} style={{ width: '100%' }}>
        {children}
      </View>
    </TableSpacingContext.Provider>
  );
}

export function TableHead({ children }: TableSectionProps) {
  return <View>{children}</View>;
}

export function TableBody({ children }: TableSectionProps) {
  return <View>{children}</View>;
}

export function TableRow({ children }: TableSectionProps) {
  const theme = useTheme();
  return (
    <View style={{ flexDirection: 'row', borderBottomWidth: 1, borderColor: theme.color('--ui-table-border') }}>{children}</View>
  );
}

function Cell({ children, colSpan = 1, bold }: TableCellProps & { bold: boolean }) {
  const theme = useTheme();
  const { horizontal, vertical } = useContext(TableSpacingContext);
  const fontSize = theme.length('--mantine-font-size-sm');
  const wrap = (node: ReactNode) =>
    typeof node === 'string' || typeof node === 'number' ? (
      <NativeText style={{ fontSize, color: theme.color('--mantine-color-text'), fontWeight: bold ? '700' : '400' }}>{node}</NativeText>
    ) : (
      node
    );
  return (
    <View style={{ flex: colSpan, paddingVertical: spacing(theme, vertical), paddingHorizontal: spacing(theme, horizontal) }}>
      {wrap(children)}
    </View>
  );
}

export function TableHeader(props: TableCellProps) {
  return <Cell {...props} bold />;
}

export function TableCell(props: TableCellProps) {
  return <Cell {...props} bold={false} />;
}
