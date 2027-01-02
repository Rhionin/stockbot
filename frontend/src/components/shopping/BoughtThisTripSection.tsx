import { Button, Text, Title } from '@stockbot/ui/primitives';
import type { ShoppingListBoughtLine } from '@stockbot/shared/types';

export const BOUGHT_SECTION_TITLE = 'Bought this trip';

export interface BoughtThisTripSectionProps {
  lines: ShoppingListBoughtLine[];
  /** The row name: the server's name, else the pantry name for the item. */
  nameFor: (line: ShoppingListBoughtLine) => string;
  busyIds: ReadonlySet<string>;
  onMoveBack: (line: ShoppingListBoughtLine) => void;
}

/**
 * Lines marked bought since the trip started, under the list, so a mark made
 * by mistake can be moved back at any time, not only while a toast shows.
 */
export const BoughtThisTripSection = ({ lines, nameFor, busyIds, onMoveBack }: BoughtThisTripSectionProps) => {
  if (lines.length === 0) return null;
  return (
    <section className="shopping-section" aria-label={BOUGHT_SECTION_TITLE}>
      <Title order={2} size="h5">{`${BOUGHT_SECTION_TITLE} (${lines.length})`}</Title>
      <ul className="shopping-bought" aria-label={BOUGHT_SECTION_TITLE}>
        {lines.map((line) => {
          const name = nameFor(line);
          return (
            <li key={line.id} className="shopping-bought__row" aria-label={name}>
              <Text size="sm">
                {name}
                <Text span size="xs" c="dimmed">{` ×${line.quantity}`}</Text>
              </Text>
              <Button
                size="xs"
                variant="subtle"
                aria-label={`Move ${name} back to the list`}
                loading={busyIds.has(line.id)}
                onPress={() => onMoveBack(line)}
              >
                Move back
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
};
