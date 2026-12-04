import { ActionIcon, type MenuTargetProps } from '@stockbot/ui/primitives';
import { useTheme } from '@stockbot/ui/theme';

function KebabIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <circle cx="8" cy="3.1" r="1.35" fill="currentColor" />
      <circle cx="8" cy="8" r="1.35" fill="currentColor" />
      <circle cx="8" cy="12.9" r="1.35" fill="currentColor" />
    </svg>
  );
}

/** The ⋮ button that opens a shelf row's menu: a 44px target in the bin ink. */
export function RowMenuButton({ 'aria-label': ariaLabel, ...target }: MenuTargetProps & { 'aria-label': string }) {
  const theme = useTheme();
  return (
    <ActionIcon
      {...target}
      variant="subtle"
      webHook="shelf-menu"
      aria-label={ariaLabel}
      stopPointerDown
      style={{ width: theme.rem(44), height: theme.rem(44), minWidth: theme.rem(44), minHeight: theme.rem(44), borderRadius: theme.length('--mantine-radius-sm') }}
    >
      <KebabIcon />
    </ActionIcon>
  );
}
