import type { ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { webHookProps } from '../theme';
import { htmlFlow } from './flow';

export interface CollapseProps {
  expanded: boolean;
  children?: ReactNode;
  /**
   * Keeps the hidden content mounted (and out of the accessibility tree) so its
   * state survives a close; otherwise it unmounts when collapsed.
   */
  keepMounted?: boolean;
  id?: string;
  testID?: string;
  webHook?: string;
  style?: StyleProp<ViewStyle>;
}

/** Content shown or hidden by a disclosure control. */
export function Collapse({ expanded, children, keepMounted = true, id, testID, webHook, style }: CollapseProps) {
  if (!expanded && !keepMounted) return null;
  return (
    <View
      id={id}
      testID={testID}
      aria-hidden={expanded ? undefined : true}
      {...webHookProps(webHook)}
      style={[htmlFlow, { flexDirection: 'column' }, expanded ? null : { display: 'none' }, style]}
    >
      {children}
    </View>
  );
}
