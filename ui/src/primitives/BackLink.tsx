import { Linking, Platform, Text as NativeText } from 'react-native';
import { useTheme, webHookProps, webProps, webStyle } from '../theme';
import { useAppNavigate } from './navigation';

export interface BackLinkProps {
  /** The parent page's name, shown after the chevron and used in the accessible name. */
  label: string;
  /** The parent's path; the link's address when a click is opened in a new tab. */
  to: string;
  /** Replaces the default move to `to`, for example to go back one history entry. */
  onBack?: () => void;
  testID?: string;
  webHook?: string;
}

/**
 * The page-header back control of an inner page: a chevron plus the parent's name,
 * at least 44 px tall. On the web it is a real `<a href>` so it is reachable by keyboard
 * and a modified click opens the parent in a new tab.
 */
export function BackLink({ label, to, onBack, testID, webHook }: BackLinkProps) {
  const theme = useTheme();
  const navigate = useAppNavigate();
  const go = () => {
    if (onBack) onBack();
    else if (navigate) navigate(to);
    else void Linking.openURL(to);
  };
  const onWebClick = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (!onBack && !navigate) return;
    event.preventDefault();
    go();
  };
  return (
    <NativeText
      testID={testID}
      role="link"
      aria-label={`Back to ${label}`}
      onPress={Platform.OS === 'web' ? undefined : go}
      {...webProps({ href: to, onClick: onWebClick })}
      {...webHookProps(webHook ? `back-link ${webHook}` : 'back-link')}
      style={[
        base,
        {
          color: theme.color('--stock-color-anchor'),
          fontSize: theme.length('--stock-font-size-md'),
          fontWeight: String(theme.number('--stock-font-weight-medium')) as '500',
        },
      ]}
    >
      {'‹ '}
      {label}
    </NativeText>
  );
}

const base = webStyle({
  display: 'inline-flex',
  alignItems: 'center',
  alignSelf: 'flex-start',
  minHeight: 44,
  fontFamily: 'inherit',
  cursor: 'pointer',
  WebkitTapHighlightColor: 'transparent',
});
