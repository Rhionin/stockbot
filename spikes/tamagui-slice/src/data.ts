export type Status = 'pending' | 'flagged' | 'done'

export interface Row {
  id: number
  barcode: string
  name: string
  status: Status
  qty: number
}

const NAMES = ['Oat milk', 'Black beans', 'Penne', 'Greek yogurt', 'Almond butter', 'Sparkling water', 'Rice', 'Tomatoes', 'Coffee beans', 'Cheddar']
const STATUSES: Status[] = ['pending', 'pending', 'flagged', 'done']

// Deterministic, so every build and every run scrolls the same list.
export function makeRows(count: number): Row[] {
  return Array.from({ length: count }, (_, id) => ({
    id,
    barcode: String(1000000000000 + id * 7919).padStart(13, '0'),
    name: `${NAMES[id % NAMES.length] ?? 'Item'} ${String(Math.floor(id / NAMES.length) + 1)}`,
    status: STATUSES[id % STATUSES.length] ?? 'pending',
    qty: (id % 5) + 1,
  }))
}
