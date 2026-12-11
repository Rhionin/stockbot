import { Badge } from '@stockbot/ui/primitives';
import type { ExpiryStatus, ItemInstanceWithStatus } from '@stockbot/shared/types';
import { computeExpiryStatus } from '../../utils/expiry';

export interface ItemInstanceListProps {
  itemId: string;
  instances: ItemInstanceWithStatus[];
}

const formatDate = (value: string): string =>
  new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(value));

const expiryBadge = (status: ExpiryStatus) => {
  if (status === 'expired') return <Badge color="red">Expired</Badge>;
  if (status === 'near_expiry') return <Badge color="yellow">Near expiry</Badge>;
  return null;
};

/** Packages that use first come first: dated ones by expiry, then the rest by when they came in. */
function sortUseFirst(instances: ItemInstanceWithStatus[]): ItemInstanceWithStatus[] {
  return [...instances].sort((left, right) => {
    if (left.expiresAt !== null && right.expiresAt !== null) {
      return new Date(left.expiresAt).getTime() - new Date(right.expiresAt).getTime();
    }
    if (left.expiresAt !== null) return -1;
    if (right.expiresAt !== null) return 1;
    return new Date(left.stockInAt).getTime() - new Date(right.stockInAt).getTime();
  });
}

/**
 * The individual packages on hand. A recorded expiry date shows only where one
 * exists; a package without one is not flagged or prompted for a date.
 */
export function ItemInstanceList({ itemId, instances }: ItemInstanceListProps) {
  const now = new Date();
  if (instances.length === 0) return <p className="item-detail-note">No packages on hand.</p>;
  return (
    <ul className="item-detail-packages" id={`instances-${itemId}`}>
      {sortUseFirst(instances).map((instance) => (
        <li key={instance.id} className="item-detail-package">
          <span>{`Stocked in ${formatDate(instance.stockInAt)}`}</span>
          {instance.expiresAt !== null && <span className="item-detail-package-expiry">{`Expires ${formatDate(instance.expiresAt)}`}</span>}
          {expiryBadge(computeExpiryStatus(instance.expiresAt, now))}
        </li>
      ))}
    </ul>
  );
}
