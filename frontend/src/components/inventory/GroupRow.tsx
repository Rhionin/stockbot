import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Button, Text } from '@mantine/core';
import { Menu, MenuItem } from '@stockbot/ui/primitives';
import { RowMenuButton } from './RowMenuButton';
import { b4A11y, b4Label, b5A11y, b5Label } from '../groups/groupGoalCopy';
import { removeGroupMember, setMemberRestock } from '../../api/client';
import { ProductEditor } from '../product/ProductEditor';
import { memberLine } from '../groups/copy';
import { ItemInstanceList } from './ItemInstanceList';
import { ProductPhoto } from './ProductPhoto';
import type { ShelfGroupRow, ShelfMember } from './shelf';
import { groupStock } from '../../stockState';
import { inlineFailure } from '@stockbot/shared/contract';

export interface GroupRowProps {
  row: ShelfGroupRow;
  expanded: boolean;
  onToggle: () => void;
  onMove: (member: ShelfMember) => void;
  onChanged: () => void;
  onHandChange: (itemId: string, delta: number) => void;
}

function PinIcon() {
  return (
    <svg className="shelf-pin-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" d="M16 12V4h1V2H7v2h1v8l-2 2v2h5.2v6h1.6v-6H18v-2l-2-2z" />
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


export function GroupRow({ row, expanded, onToggle, onMove, onChanged, onHandChange }: GroupRowProps) {
  const [instancesFor, setInstancesFor] = useState<string | null>(null);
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
    <article className="shelf-row" data-stock={stock}>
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
                  component={Link}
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
            <div key={member.productId} className="shelf-member">
              <ProductPhoto src={member.imageUrl} name={member.name} />
              <div className="shelf-member-copy">
                <p className="shelf-member-name">{member.name}</p>
                <Text size="sm" c="dimmed">{memberLine(member)}</Text>
                {member.noRestock && <span className="shelf-aside">⊘ no restock</span>}
                {member.nearExpiryCount > 0 && <Badge size="sm" color="yellow">{member.nearExpiryCount} near expiry</Badge>}
                {member.expiredCount > 0 && <Badge size="sm" color="red">{member.expiredCount} expired</Badge>}
                {(member.barcodes ?? []).length > 0 && (
                  <Text size="xs" c="dimmed" className="copyable-barcode">Barcode: {(member.barcodes ?? []).join(', ')}</Text>
                )}
                {instancesFor === member.productId && member.itemId && (
                  <>
                    <ItemInstanceList
                      itemId={member.itemId}
                      productName={member.name}
                      onHand={member.onHand}
                      onHandChange={(delta) => onHandChange(member.itemId ?? '', delta)}
                      onInventoryChanged={onChanged}
                    />
                    <ProductEditor
                      productId={member.productId}
                      group={row.group}
                      onSaved={onChanged}
                    />
                  </>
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
                    <MenuItem onPress={() => setInstancesFor((current) => current === member.productId ? null : member.productId)}>
                      {instancesFor === member.productId ? 'Hide instances' : 'View instances'}
                    </MenuItem>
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
