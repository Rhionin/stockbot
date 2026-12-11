import { Children, isValidElement, type ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme, webHookProps, webStyle } from '../theme';
import { htmlFlow } from './flow';
import { marginStyle, spacing, type MarginProps, type Spacing } from './spacing';

export interface SimpleGridProps extends MarginProps {
  children?: ReactNode;
  cols?: number;
  spacing?: Spacing;
  verticalSpacing?: Spacing;
  testID?: string;
  webHook?: string;
  style?: StyleProp<ViewStyle>;
}

/** Equal-width columns; children fill them row by row. */
export function SimpleGrid({ children, cols = 1, spacing: gap = 'md', verticalSpacing, testID, webHook, style, ...margins }: SimpleGridProps) {
  const theme = useTheme();
  const columnGap = spacing(theme, gap) ?? 0;
  const rowGap = spacing(theme, verticalSpacing ?? gap) ?? 0;
  const items = Children.toArray(children);
  return (
    <View
      testID={testID}
      {...webHookProps(webHook)}
      style={[
        htmlFlow,
        { flexDirection: 'row', flexWrap: 'wrap', columnGap, rowGap },
        // The web lays it out as a grid so every cell is exactly 1/cols wide.
        webStyle({ display: 'grid', gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }),
        marginStyle(theme, margins),
        style,
      ]}
    >
      {items.map((item) => (
        <View
          // Children.toArray gives every element a key of its own; text children are keyed by their text.
          key={isValidElement(item) ? item.key : String(item)}
          style={[
            htmlFlow,
            { flexBasis: `${100 / cols}%`, flexGrow: 1, maxWidth: `${100 / cols}%` },
            webStyle({ maxWidth: 'none', flexBasis: 'auto' }),
          ]}
        >
          {item}
        </View>
      ))}
    </View>
  );
}
