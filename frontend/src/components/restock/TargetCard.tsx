import { Button } from '@stockbot/ui/primitives';
import type { RestockItem } from '../../restock/types';
import './restock.css';

/** The current target and where it comes from, with one way to change it. */
export function TargetCard({
  item,
  onEdit,
  editButtonId,
}: {
  item: RestockItem;
  onEdit: () => void;
  editButtonId?: string;
}) {
  const own = item.level === 'item';
  return (
    <div className="restock-target is-compact">
      <div className="restock-summary">
        <div className="restock-value">
          {item.valueLabel}
          {item.target.kind === 'months' && item.target.value > 0 && <span className="restock-unit"> of supply</span>}
          {item.target.kind === 'amount' && item.target.value > 0 && item.unit && <span className="restock-unit"> {item.unit}</span>}
        </div>
        <div className="restock-source">
          <span className={own ? 'restock-dot is-solid' : 'restock-dot'} />
          {own || item.level === 'household' ? <b>{item.sourceLabel}</b> : (
            <span>From <b>{item.level === 'group' ? `${item.levelName} group` : item.levelName}</b></span>
          )}
        </div>
      </div>
      <Button id={editButtonId} size="xs" variant="light" webHook="item-detail-target-edit" onPress={onEdit}>{item.setLabel}</Button>
    </div>
  );
}

/**
 * How the target is inherited (item, group, category, household default), with
 * the option to fall back to the broader setting. Shown while editing.
 */
export function TargetChain({
  item,
  onUseBroader,
  onOpenCategory,
}: {
  item: RestockItem;
  onUseBroader?: () => void;
  onOpenCategory?: () => void;
}) {
  return (
    <div className="restock-explain">
      <div className="restock-chain">
        {item.chain.map((cell) => (
          <div key={cell.key} className={`restock-cell${cell.win ? ' is-win' : ''}${cell.struck ? ' is-struck' : ''}`}>
            <div className="k">{cell.label}</div>
            <div className="v">{cell.value}</div>
          </div>
        ))}
      </div>
      {((item.useAction && onUseBroader) || (item.level === 'category' && onOpenCategory)) && (
        <div className="restock-explain-actions">
          {item.useAction && onUseBroader && (
            <Button size="xs" variant="subtle" onPress={onUseBroader}>{item.useAction}</Button>
          )}
          {item.level === 'category' && onOpenCategory && (
            <Button size="xs" variant="subtle" onPress={onOpenCategory}>{`Open ${item.levelName}`}</Button>
          )}
        </div>
      )}
    </div>
  );
}
