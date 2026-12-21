import { Link } from 'react-router-dom';
import { ProductPhoto } from './ProductPhoto';
import type { ShelfGroupRow, ShelfMember } from './shelf';
import { itemNote, packageQualifier, shelfQuantity } from './shelf';
import { ProductLink } from './ProductLink';
import { ShelfNote, ShelfQuantity } from './ShelfLine';
import { groupStock } from '../../stockState';

export interface GroupRowProps {
  row: ShelfGroupRow;
  expanded: boolean;
  onToggle: () => void;
  onOpenMember: (member: ShelfMember) => void;
  highlightedItemId?: string | null;
}

function Chevron({ expanded }: { expanded: boolean }) {
  return (
    <svg className={expanded ? 'shelf-chevron is-open' : 'shelf-chevron'} viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" d="M7.4 9.4 12 14l4.6-4.6L18 10.8l-6 6-6-6z" />
    </svg>
  );
}

export function GroupRow({
  row,
  expanded,
  onToggle,
  onOpenMember,
  highlightedItemId = null,
}: GroupRowProps) {
  const panelId = `shelf-group-${row.id}`;
  const onHand = row.members.reduce((sum, member) => sum + member.onHand, 0);
  const stock = groupStock(onHand, row.group.runningLow, row.members.length);

  return (
    <article className={expanded ? 'shelf-row is-expanded' : 'shelf-row'} id={`shelf-row-${row.id}`} data-stock={stock}>
      <div className="shelf-head">
        <button
          type="button"
          className="shelf-expand"
          aria-expanded={expanded}
          aria-controls={panelId}
          aria-label={`${expanded ? 'Collapse' : 'Expand'} ${row.group.name}`}
          onClick={onToggle}
        >
          <Chevron expanded={expanded} />
        </button>
        <ProductPhoto src={row.photoSrc} name={row.photoName} stacked />
        <div className="shelf-copy">
          <h2 className="shelf-name" title={row.group.name}>{row.group.name}</h2>
          <ShelfNote note={row.note} />
        </div>
        <ShelfQuantity value={row.quantity} caption={row.pooled ? 'combined' : undefined} />
      </div>
      {expanded && (
        <div id={panelId} className="shelf-members">
          {row.members.map((member) => (
            <div
              key={member.productId}
              className={[
                'shelf-member',
                member.itemId ? 'is-openable' : '',
                member.itemId && highlightedItemId === member.itemId ? 'is-return' : '',
              ].filter(Boolean).join(' ')}
              id={member.itemId ? `shelf-row-${member.itemId}` : undefined}
              role="group"
              aria-label={member.name}
              aria-current={member.itemId && highlightedItemId === member.itemId ? 'true' : undefined}
              onClick={(event) => {
                const target = event.target;
                if (target instanceof Element && target.closest('a, button, input, [role="button"], [role="menuitem"]')) return;
                if (member.itemId) onOpenMember(member);
              }}
            >
              <ProductLink itemId={member.itemId} label={`Photo of ${member.name}`} onActivate={() => onOpenMember(member)}>
                <ProductPhoto src={member.imageUrl} name={member.name} />
              </ProductLink>
              <div className="shelf-copy">
                <ProductLink
                  itemId={member.itemId}
                  id={`shelf-open-${member.itemId}`}
                  className="shelf-open"
                  label={`Details for ${member.name}`}
                  onActivate={() => onOpenMember(member)}
                >
                  <p className="shelf-name" title={member.name}>{member.name}</p>
                </ProductLink>
                <ShelfNote note={itemNote({
                  nearExpiryCount: member.nearExpiryCount,
                  expiredCount: member.expiredCount,
                  notRestocked: member.noRestock === true,
                  qualifier: packageQualifier(member),
                })}
                />
              </div>
              <ShelfQuantity value={shelfQuantity(member.onHand, member.unitOfMeasure)} />
            </div>
          ))}
          <Link className="shelf-settings" to={`/groups/${row.id}`}>Open group settings ›</Link>
        </div>
      )}
    </article>
  );
}
