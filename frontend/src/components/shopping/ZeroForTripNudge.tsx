import { Button, Group, Loader, Text } from '@stockbot/ui/primitives';
import { useTheme, webStyle } from '@stockbot/ui/theme';
import {
  ZERO_FOR_TRIP_NUDGE_OFFLINE,
} from '@stockbot/shared/zeroForTripCopy';
import {
  type RestockNudgeTarget,
  zeroForTripNudgeButtonAria,
  zeroForTripNudgeButtonLabel,
  zeroForTripNudgePrompt,
} from '@stockbot/shared/zeroForTripNudge';

export type ZeroForTripNudgeProps = {
  line: RestockNudgeTarget;
  offline?: boolean;
  loading?: boolean;
  error?: string;
  onDontRestock: () => void;
};

const wrapAnywhere = webStyle({ overflowWrap: 'anywhere' });

export function ZeroForTripNudge({
  line,
  offline = false,
  loading = false,
  error = '',
  onDontRestock,
}: ZeroForTripNudgeProps) {
  const theme = useTheme();
  const prompt = zeroForTripNudgePrompt(line);
  const busy = loading || offline;
  // Prompt and error share the row with the button and wrap under it on a phone.
  const flowing = { flexGrow: 1, flexShrink: 1, flexBasis: theme.rem(192), minWidth: 0 };

  return (
    <Group gap="xs" align="flex-start" wrap="wrap" webHook="zero-for-trip-nudge" aria-busy={loading || undefined}>
      <Text size="sm" style={[flowing, wrapAnywhere]}>
        {prompt}
      </Text>
      <Button
        size="compact-sm"
        variant="light"
        webHook="zero-for-trip-nudge-button"
        aria-label={zeroForTripNudgeButtonAria(line)}
        disabled={busy}
        onPress={onDontRestock}
        // A fixed floor keeps the button from narrowing when the spinner replaces the label.
        style={{ minHeight: 44, minWidth: theme.rem(120) }}
      >
        {loading ? <Loader size="xs" webHook="zero-for-trip-nudge-spinner" /> : zeroForTripNudgeButtonLabel()}
      </Button>
      {error !== '' && (
        <Text role="alert" size="sm" c="red" style={[flowing, { maxWidth: theme.rem(224) }, wrapAnywhere]}>
          {error}
        </Text>
      )}
      {offline && (
        <Text size="sm" c="dimmed">
          {ZERO_FOR_TRIP_NUDGE_OFFLINE}
        </Text>
      )}
    </Group>
  );
}
