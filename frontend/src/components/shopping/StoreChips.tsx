import { Button, Group } from '@stockbot/ui/primitives';

export const ALL_STORES_CHIP = 'all';

export interface StoreChipsProps {
  stores: { id: string; name: string }[];
  selected: string;
  counts: Record<string, number>;
  /** Extra text after a chip's count, keyed by store id. */
  notes?: Record<string, string>;
  onSelect: (id: string) => void;
}

/** One chip per store, plus All; each shows how many lines it holds. */
export const StoreChips = ({ stores, selected, counts, notes = {}, onSelect }: StoreChipsProps) => (
  <Group gap="xs" wrap="wrap" role="group" aria-label="Filter by store">
    {[{ id: ALL_STORES_CHIP, name: 'All' }, ...stores].map((chip) => (
      <Button
        key={chip.id}
        size="xs"
        variant={selected === chip.id ? 'filled' : 'default'}
        aria-pressed={selected === chip.id}
        onPress={() => onSelect(chip.id)}
      >
        {`${chip.name} ${counts[chip.id] ?? 0}${notes[chip.id] ?? ''}`}
      </Button>
    ))}
  </Group>
);
