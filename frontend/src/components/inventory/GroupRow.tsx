import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Button, Menu, MenuItem, Text } from '@stockbot/ui/primitives';
import { RowMenuButton } from './RowMenuButton';
import { b4A11y, b4Label, b5A11y, b5Label } from '../groups/groupGoalCopy';
import { removeGroupMember, setMemberRestock } from '../../api/client';
import { memberLine } from '../groups/copy';
import { ProductPhoto } from './ProductPhoto';
import type { ShelfGroupRow, ShelfMember } from './shelf';
import { ProductLink } from './ProductLink';
import { groupStock } from '../../stockState';
import { inlineFailure } from '@stockbot/shared/contract';

export interface GroupRowProps {
  row: ShelfGroupRow;
  expanded: boolean;
  onToggle: () => void;
  onMove: (member: ShelfMember) => void;
  onOpenMember: (member: ShelfMember) => void;
  onChanged: () => void;
  highlightedItemId?: string | null;
}

function PinIcon() {
  return (
    <svg className="shelf-pin-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" d="M16 12V4h1V2H7v2h1v8l-2 2v2h5.2v6h1.6v-6H18v-2l-2z" />
    </svg>
  );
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
  onMove,
  onOpenMember,
  onChanged,
  highlightedItemId = null,
}: GroupRowProps) {
  const [error, setError] = useState('');
  const panelId = `shelf-group-${row.id}`;
  const fill = row.meter.max > 0 ? Math.min(100, (row.meter.now / row.meter.max) * 100) : 0;
  const onHand = row.members.reduce((sum, member) => sum + member.onHand, 0);
  const stock = groupStock(onHand, row.group.runningLow, row.members.length);

  const restock = async (member: ShelfMember, noRestock: boolean) => {
    setError('');
    try {
      await setMemberRestock(row.id, member.productId, noRestock);
      onChanged();
    } catch (requestError) {
      setError(inlineFailure(requestError, 'Unable to update that product.') ?? '');
    }
  };

  const remove = async (member: ShelfMember) => {
    setError('');
    try {
      await removeGroupMember(row.id, member.productId);
      onChanged();
    } catch (requestError) {
      setError(inlineFailure(requestError, 'Unable to remove that product.') ?? '');
    }
  };

  return (
    <article className={expanded ? 'shelf-row is-expanded' : 'shelf-row'} id={`shelf-row-${row.id}`} data-stock={stock}>
      <div className="shelf-head">
        <ProductPhoto src={row.photoSrc} name={row.photoName} stacked />
        <div className="shelf-copy">
          <div className="shelf-title">
            <h2 className="shelf-name">{row.group.name}</h2>
            <span className="shelf-count">{row.group.members.length}</span>
          </div>
          <p className="shelf-meta">
            <span>{row.status}</span>
            {row.rulePill && <span className="shelf-pill">{row.rulePill}</span>}
          </p>
          {row.goalWarning && (
            <p className="shelf-goal-warning">
              <span>{row.goalWarning.text}</span>
              {row.goalWarning.singleBlocker ? (
                <Button
                  size="compact-xs"
                  variant="light"
                  to={`/products/${row.goalWarning.singleBlocker.productId}`}
                  aria-label={
                    row.goalWarning.singleBlocker.reason === 'size_missing'
                      ? b4A11y(row.goalWarning.singleBlocker.name)
                      : b5A11y(row.goalWarning.singleBlocker.name)
                  }
                >
                  {row.goalWarning.singleBlocker.reason === 'size_missing' ? b4Label : b5Label}
                </Button>
              ) : (
                <Link className="shelf-settings" to={`/groups/${row.id}#keep`}>Open group settings ›</Link>
              )}
            </p>
          )}
          <div
            className="shelf-meter"
            role="meter"
            aria-label="Stock on hand"
            aria-valuemin={0}
            aria-valuemax={row.meter.max}
            aria-valuenow={row.meter.now}
            aria-valuetext={row.meter.text}
          >
            <span className="shelf-meter-fill" style={{ width: `${fill}%` }} />
          </div>
          <p className="shelf-pin">
            <PinIcon />
            <span>{row.pinLabel}</span>
          </p>
          <Link className="shelf-history" to={`/groups/${row.id}/history`} onPointerDown={(event) => event.stopPropagation()}>History</Link>
        </div>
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
              onClick={(event) => {
                const target = event.target;
                if (target instanceof Element && target.closest('a, button, input, [role="button"], [role="menuitem"]')) return;
                if (member.itemId) onOpenMember(member);
              }}
            >
              <ProductLink itemId={member.itemId} label={`Photo of ${member.name}`} onActivate={() => onOpenMember(member)}><ProductPhoto src={member.imageUrl} name={member.name} /></ProductLink>
              <div className="shelf-member-copy">
                <ProductLink
                    itemId={member.itemId}
                    id={`shelf-open-${member.itemId}`}
                    className="shelf-open"
                    label={`Details for ${member.name}`}
                    onActivate={() => onOpenMember(member)}
                  >
                    <p className="shelf-member-name">{member.name}</p>
                  </ProductLink>
                <Text size="sm" c="dimmed">{memberLine(member)}</Text>
                {member.noRestock && <span className="shelf-aside">⊘ no restock</span>}
                {member.nearExpiryCount > 0 && <Badge size="sm" color="yellow">{member.nearExpiryCount} near expiry</Badge>}
                {member.expiredCount > 0 && <Badge size="sm" color="red">{member.expiredCount} expired</Badge>}
                {(member.barcodes ?? []).length > 0 && (
                  <Text size="xs" c="dimmed" webHook="copyable-barcode">Barcode: {(member.barcodes ?? []).join(', ')}</Text>
                )}
              </div>
              <Menu
                position="bottom-end"
                dropdownWebHook="bin-member-menu"
                target={(props) => <RowMenuButton {...props} aria-label={`Actions for ${member.name}`} />}
              >
                {member.noRestock ? (
                  <MenuItem onPress={() => void restock(member, false)}>Keep in rotation</MenuItem>
                ) : (
                  <MenuItem onPress={() => void restock(member, true)}>Don't restock</MenuItem>
                )}
                <MenuItem onPress={() => onMove(member)}>Move to another group</MenuItem>
                <MenuItem onPress={() => void remove(member)}>Remove from group</MenuItem>
                {member.itemId && (
                  <>
                    <MenuItem to={`/inventory/${member.itemId}/history`}>View history</MenuItem>
                    <MenuItem onPress={() => onOpenMember(member)}>View details</MenuItem>
                  </>
                )}
              </Menu>
            </div>
          ))}
          {error !== '' && <Text size="sm" c="red">{error}</Text>}
          <Link className="shelf-settings" to={`/groups/${row.id}`}>Open group settings ›</Link>
        </div>
      )}
    </article>
  );
}
