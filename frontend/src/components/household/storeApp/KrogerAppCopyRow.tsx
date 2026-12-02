import { useState } from 'react';
import { Button, Group, Stack, Text } from '@stockbot/ui/primitives';
import { useTheme, webOr, webStyle } from '@stockbot/ui/theme';
import { krogerAppCopy } from '@stockbot/shared/krogerAppCopy';

const breakAnywhere = webStyle({ wordBreak: 'break-all' });

export function KrogerAppCopyRow({
  label,
  value,
  copyLabel,
  copiedLabel,
  onCopied,
}: {
  label: string;
  value: string;
  copyLabel: string;
  copiedLabel?: string;
  onCopied?: (what: string) => void;
}) {
  const theme = useTheme();
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      onCopied?.(label);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  // storeApp.css stacks the row on very narrow screens and rules between rows.
  return (
    <Group
      gap="xs"
      align="flex-start"
      wrap="nowrap"
      webHook="store-app-copy-row"
      style={{ paddingVertical: theme.length('--mantine-spacing-xs') }}
    >
      <Stack gap={2} style={{ flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 }}>
        <Text size="sm" fw={500}>{label}</Text>
        <Text
          size="sm"
          style={[{ fontFamily: webOr('var(--mantine-font-family-monospace)', 'monospace') }, breakAnywhere]}
        >
          {value}
        </Text>
      </Stack>
      <Button
        variant="default"
        size="compact-sm"
        aria-label={copyLabel}
        onPress={() => { void copy(); }}
        style={{ minHeight: 44 }}
      >
        {copied ? (copiedLabel ?? krogerAppCopy.copyCopied) : krogerAppCopy.copy}
      </Button>
    </Group>
  );
}
