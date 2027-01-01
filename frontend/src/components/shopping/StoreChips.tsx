import { useEffect, useRef } from 'react';
import { Button } from '@stockbot/ui/primitives';

export const ALL_STORES_CHIP = 'all';

export interface StoreChipsProps {
  stores: { id: string; name: string }[];
  selected: string;
  counts: Record<string, number>;
  /** Extra text after a chip's count, keyed by store id. */
  notes?: Record<string, string>;
  onSelect: (id: string) => void;
}

/** One chip per store, plus All; each shows how many lines it holds. A single row that scrolls sideways. */
export const StoreChips = ({ stores, selected, counts, notes = {}, onSelect }: StoreChipsProps) => {
  const row = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const active = row.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    active?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selected]);
  return (
    <div ref={row} className="store-chips" role="group" aria-label="Filter by store">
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
    </div>
  );
};
