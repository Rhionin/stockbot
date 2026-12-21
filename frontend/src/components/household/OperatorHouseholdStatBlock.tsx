import { Stack } from '@stockbot/ui/primitives';
import type { OperatorHouseholdView } from '@stockbot/shared/contract';
import { keyedByOccurrence } from '@stockbot/shared/indexed';
import {
  formatOperatorHouseholdStatLines,
  splitOperatorStatLine,
} from './operatorHouseholdCopy';

function StatLine({ text }: { text: string }) {
  const parts = splitOperatorStatLine(text);
  return (
    <div className="admin-household-stat-line" data-testid="stat-line">
      {keyedByOccurrence(parts, (part) => part).map(({ key, item: part }, index) => (
        <span key={key}>
          <span className="admin-household-stat-part" data-testid="stat-part">
            {part}
            {index < parts.length - 1 && '\u00a0·'}
          </span>
          {index < parts.length - 1 && ' '}
        </span>
      ))}
    </div>
  );
}

export function OperatorHouseholdStatBlock({ row, now }: { row: OperatorHouseholdView; now?: Date }) {
  const lines = formatOperatorHouseholdStatLines(row, now);
  return (
    <Stack gap={2} webHook="admin-household-stats" testID="operator-household-stats">
      <StatLine text={lines.inventory} />
      <StatLine text={lines.scanners} />
      <StatLine text={lines.scans} />
      <StatLine text={lines.lastActivity} />
    </Stack>
  );
}
