import { useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation } from 'react-router-dom';
import { Alert, Badge, Button, Group, Loader, Text } from '@stockbot/ui/primitives';
import { getProduct, listItemInstances } from '../../api/client';
import type { InventoryItem } from '@stockbot/shared/types';
import { ProvenanceBadge } from '../product/ProvenanceBadge';
import { ProductEditor } from '../product/ProductEditor';
import { TargetCard } from '../restock/TargetCard';
import type { RestockItem } from '../../restock/types';
import { ItemInstanceList } from './ItemInstanceList';
import { ProductPhoto } from './ProductPhoto';
import { visibleCategory } from './inventoryUtils';
import { itemHand } from './shelf';
import { HistoryPage } from '../history/HistoryPage';
import { PaneContext } from './paneContext';
import { readSavedPosition, writeSavedPosition } from './listViewState';
import type { PaneNavigationState } from './usePaneNavigation';

const formatDate = (value: string): string =>
  new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(value));

function DetailsLoading() {
  return <div className="item-detail-loading-status" role="status"><Loader size="sm" /> <span>Loading item details…</span></div>;
}

function DetailRecords({
  item,
  children,
}: {
  item: InventoryItem;
  children: (barcodes: string[] | null, nextExpiry: string | null | undefined) => ReactNode;
}) {
  const [barcodes, setBarcodes] = useState<string[] | null>(null);
  const [nextExpiry, setNextExpiry] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    let active = true;
    void getProduct(item.item.productId)
      .then((product) => {
        if (active) setBarcodes(product.barcodes);
      })
      .catch(() => {
        if (active) setBarcodes([]);
      });
    void listItemInstances(item.item.id)
      .then((instances) => {
        if (!active) return;
        const dated = instances
          .map((instance) => instance.expiresAt)
          .filter((value): value is string => value !== null)
          .sort();
        setNextExpiry(dated[0] ?? null);
      })
      .catch(() => {
        if (active) setNextExpiry(null);
      });
    return () => {
      active = false;
    };
  }, [item.item.id, item.item.productId]);

  return children(barcodes, nextExpiry);
}

export interface ItemDetailSheetProps {
  itemId: string | null;
  item: InventoryItem | null;
  previewItem?: InventoryItem | null;
  previewQuietLine?: string;
  hand: string;
  loading: boolean;
  loadError: string;
  offlineWithData: boolean;
  knownAt: string;
  groupName: string | null;
  groupId: string | null;
  restockItem: RestockItem | null;
  section: 'instances' | 'categories' | null;
  child: PaneNavigationState['overlay'] | null;
  onClose: () => void;
  onEditTarget: () => void;
  onUseBroader?: () => void;
  onOpenCategory: (id: string) => void;
  onAddCategory?: () => void;
  onRemoveCategory: (id: string) => void;
  onAddToGroup: () => void;
  onHandChange: (delta: number) => void;
  onQuietSaved: () => void;
}

export function ItemDetailSheet({
  itemId,
  item,
  previewItem,
  previewQuietLine,
  hand,
  loading,
  loadError,
  offlineWithData,
  knownAt,
  groupName,
  groupId,
  restockItem,
  section,
  child,
  onClose,
  onEditTarget,
  onUseBroader,
  onOpenCategory,
  onAddCategory,
  onRemoveCategory,
  onAddToGroup,
  onHandChange,
  onQuietSaved,
}: ItemDetailSheetProps) {
  const location = useLocation();
  const pane = useContext(PaneContext);
  const [expanded, setExpanded] = useState(true);
  const [paneHeight, setPaneHeight] = useState<number | null>(null);
  const drag = useRef<{ start: number; moved: boolean } | null>(null);
  const childWas = useRef<PaneNavigationState['overlay'] | null>(child);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const goneRef = useRef<HTMLParagraphElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const opened = itemId !== null;
  const missing = opened && !loading && loadError === '' && item === null;
  const loadedItemId = item?.item.id;

  const [wasOpened, setWasOpened] = useState(opened);
  if (wasOpened !== opened) {
    setWasOpened(opened);
    if (opened) {
      setExpanded(true);
      setPaneHeight(null);
    }
  }

  useEffect(() => {
    if (!opened || child !== null) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('[role="dialog"][aria-modal="true"]')) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [opened, child, onClose]);

  useEffect(() => {
    const previous = childWas.current;
    childWas.current = child;
    if (!opened || child !== null) return undefined;
    const timer = window.setTimeout(() => {
      if (previous === 'target' || previous === 'group') {
        const id = previous === 'target' ? 'item-detail-target-opener' : 'item-detail-group-opener';
        const opener = document.getElementById(id);
        if (opener) {
          opener.focus();
          return;
        }
      }
      if (missing) goneRef.current?.focus();
      else titleRef.current?.focus();
    });
    return () => window.clearTimeout(timer);
  }, [opened, child, missing, item?.item.id]);

  useEffect(() => {
    if (!opened || !item || !section) return;
    const targetId = section === 'instances' ? `instances-${item.item.id}` : 'item-detail-categories';
    const frame = window.requestAnimationFrame(() => {
      document.getElementById(targetId)?.scrollIntoView({ block: 'start' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [opened, item, section]);

  useEffect(() => {
    if (!opened || !item || location.hash !== '#history') return undefined;
    const frame = window.requestAnimationFrame(() => {
      const heading = document.getElementById('item-detail-history-heading');
      const scroller = heading?.closest<HTMLElement>('.item-pane-body');
      if (!heading || !scroller) return;
      scroller.scrollTop += heading.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      heading.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [opened, item, location.hash]);

  useEffect(() => {
    const body = bodyRef.current;
    if (!itemId || loadedItemId !== itemId || !body) return undefined;
    const key = `item:${itemId}`;
    let moved = false;
    const onMove = () => { moved = true; };
    const save = () => writeSavedPosition(key, body.scrollTop);
    body.addEventListener('wheel', onMove, { passive: true });
    body.addEventListener('touchstart', onMove, { passive: true });
    body.addEventListener('scroll', save, { passive: true });
    const frame = window.requestAnimationFrame(() => {
      const saved = readSavedPosition(key);
      if (!moved && location.hash !== '#history') body.scrollTop = saved ?? 0;
    });
    return () => {
      window.cancelAnimationFrame(frame);
      save();
      body.removeEventListener('wheel', onMove);
      body.removeEventListener('touchstart', onMove);
      body.removeEventListener('scroll', save);
    };
  }, [itemId, loadedItemId, location.hash]);

  const displayedItem = item ?? previewItem;
  const name = displayedItem?.item.product.name ?? '';
  const category = displayedItem ? visibleCategory(displayedItem.item.product.category) : null;
  const sequence = pane?.sequence ?? [];
  const sequenceIndex = sequence.findIndex((entry) => entry.itemId === itemId);
  const available = new Set(pane?.available ?? []);
  const previous = sequence.slice(0, Math.max(0, sequenceIndex)).reverse().find((entry) => available.has(entry.itemId));
  const next = sequence.slice(sequenceIndex + 1).find((entry) => available.has(entry.itemId));

  if (!opened) return null;
  return createPortal(
    <div className="item-pane-layer">
      <div className="item-pane-dim" aria-hidden="true" />
      <section role="dialog" aria-labelledby="item-detail-title" className={`bin-page item-detail${expanded ? ' is-expanded' : ''}`}
        style={paneHeight === null ? undefined : { '--item-pane-height': `${paneHeight}px` } as CSSProperties}>
        <button type="button" className="item-pane-handle" aria-label={expanded ? 'Shrink details' : 'Expand details'}
          onPointerDown={(event) => { drag.current = { start: event.clientY, moved: false }; event.currentTarget.setPointerCapture(event.pointerId); }}
          onPointerMove={(event) => {
            if (!drag.current || Math.abs(event.clientY - drag.current.start) < 4) return;
            drag.current.moved = true;
            setExpanded(false);
            const available = window.innerHeight;
            setPaneHeight(Math.max(available * 0.5, Math.min(available, window.innerHeight - event.clientY)));
          }}
          onPointerCancel={() => { drag.current = null; }}
          onClick={() => {
            if (drag.current?.moved) { drag.current = null; return; }
            drag.current = null;
            setPaneHeight(null);
            setExpanded((value) => !value);
          }}><span /></button>
        <div className="item-pane-header">
          {displayedItem ? (
            <h2 id="item-detail-title" ref={titleRef} tabIndex={-1} className="item-detail-title">{name}</h2>
          ) : missing ? (
            <h2 id="item-detail-title" className="shelf-sr">Inventory</h2>
          ) : (
            <h2 id="item-detail-title" className="item-detail-title-skeleton"><span className="shelf-sr">Loading item</span></h2>
          )}
          <button type="button" className="item-pane-close" aria-label="Close" onClick={onClose}>×</button>
        </div>
        <div ref={bodyRef} className="item-pane-body">
          {missing && (
            <p ref={goneRef} tabIndex={-1} data-autofocus role="status" className="item-detail-gone">
              This product is no longer in your inventory.
            </p>
          )}
          {!item && !missing && loadError !== '' && <Alert color="red">{loadError}</Alert>}
          {!item && !missing && loadError === '' && (
            <div className="item-detail-body item-detail-loading">
              <ProductPhoto src={previewItem?.item.product.imageUrl} name={name} detail showSkeleton />
              {previewItem && <div className="item-detail-facts">
                {category !== null && <p className="shelf-category">{category}</p>}
                <p className="item-detail-hand">{itemHand(previewItem)}</p>
                <div className="shelf-meta">
                  {previewQuietLine && <span className={previewQuietLine.startsWith('Keep') ? 'restock-quiet is-own' : 'restock-quiet'}>{previewQuietLine}</span>}
                  {previewItem.nearExpiryCount > 0 && <Badge size="sm" color="yellow">{previewItem.nearExpiryCount} near expiry</Badge>}
                  {previewItem.expiredCount > 0 && <Badge size="sm" color="red">{previewItem.expiredCount} expired</Badge>}
                </div>
                <ProvenanceBadge quiet externalSource={previewItem.item.product.externalSource} />
              </div>}
              <DetailsLoading />
            </div>
          )}
          {item && (
            <DetailRecords key={item.item.id} item={item}>
            {(barcodes, nextExpiry) => (
            <div className="item-detail-body">
              {offlineWithData && (
                <p className="item-detail-offline" role="status">
                  {`You're offline. This is what we knew at ${knownAt}.`}
                </p>
              )}
              <ProductPhoto src={item.item.product.imageUrl} name={name} detail showSkeleton />
              {(barcodes === null || nextExpiry === undefined) && <DetailsLoading />}
              <div className="item-detail-facts">
                {category !== null && <p className="shelf-category">{category}</p>}
                <p className="item-detail-hand">{hand}</p>
                <div className="shelf-meta">
                  {item.nearExpiryCount > 0 && <Badge size="sm" color="yellow">{item.nearExpiryCount} near expiry</Badge>}
                  {item.expiredCount > 0 && <Badge size="sm" color="red">{item.expiredCount} expired</Badge>}
                </div>
                <p className="item-detail-expiry">
                  {nextExpiry === undefined ? <span className="item-detail-line-skeleton" aria-hidden="true" /> : nextExpiry === null ? 'No expiration date' : `Expires ${formatDate(nextExpiry)}`}
                </p>
                <ProvenanceBadge quiet externalSource={item.item.product.externalSource} />
                <div className="item-detail-barcode">
                  {barcodes === null ? (
                    <span className="item-detail-line-skeleton" aria-hidden="true" />
                  ) : barcodes.length > 0 ? (
                    <Text span size="xs" c="dimmed" webHook="copyable-barcode">Barcode: {barcodes.join(', ')}</Text>
                  ) : null}
                </div>
              </div>
              <div className="item-detail-group-slot">
                {groupName && groupId && (
                  <>
                    <p>{`This product is part of the ${groupName} group.`}</p>
                    <Link className="shelf-settings" to={`/groups/${groupId}`}>Open group settings ›</Link>
                  </>
                )}
              </div>
              {(loading || restockItem) && (
                <div className="item-detail-target-slot">
                  {restockItem ? (
                    <TargetCard
                      item={restockItem}
                      editButtonId="item-detail-target-opener"
                      onEdit={onEditTarget}
                      onUseBroader={onUseBroader}
                      onOpen={restockItem.level === 'category' && restockItem.categories[0]
                        ? () => {
                          const match = restockItem.categories.find((entry) => entry.name === restockItem.levelName);
                          const categoryId = match?.id ?? restockItem.categories[0]?.id;
                          if (categoryId) onOpenCategory(categoryId);
                        }
                        : undefined}
                    />
                  ) : (
                    <div className="item-detail-block-skeleton" aria-hidden="true" />
                  )}
                </div>
              )}
              <div id="item-detail-categories" className="item-detail-categories">
                <Group gap={6}>
                  {restockItem?.categories.map((entry) => (
                    <Button key={entry.id} variant="default" onPress={() => onOpenCategory(entry.id)}>
                      {entry.name}
                    </Button>
                  ))}
                  {onAddCategory && (
                    <Button variant="default" onPress={onAddCategory}>+ Category</Button>
                  )}
                  {restockItem?.categories.map((entry) => (
                    <Button key={`remove-${entry.id}`} variant="subtle" onPress={() => onRemoveCategory(entry.id)}>
                      {`Remove ${entry.name}`}
                    </Button>
                  ))}
                </Group>
              </div>
              <div className="item-detail-actions">
                <Button id="item-detail-group-opener" variant="default" onPress={onAddToGroup}>Add to a group…</Button>
              </div>
              <section id="history" aria-labelledby="item-detail-history-heading">
                <h2 id="item-detail-history-heading" tabIndex={-1}>History</h2>
                <HistoryPage key={item.item.id} inlineItemId={item.item.id} onChanged={onQuietSaved} />
              </section>
              <div className="item-detail-instances">
                <ItemInstanceList
                  itemId={item.item.id}
                  productName={name}
                  onHand={item.instanceCount}
                  onHandChange={onHandChange}
                  onInventoryChanged={onQuietSaved}
                />
              </div>
              <ProductEditor
                productId={item.item.productId}
                group={null}
                onSaved={onQuietSaved}
              />
              {loadError !== '' && <Alert color="red">{loadError}</Alert>}
            </div>
            )}
            </DetailRecords>
          )}
        </div>
        {sequenceIndex >= 0 && pane && <nav className="item-pane-navigation" aria-label="Item navigation">
          <button type="button" disabled={!previous} onClick={() => { if (previous) pane.openItem(previous.itemId); }} aria-label={previous ? `Previous: ${previous.name}` : 'Previous'}>{previous?.name ?? 'Previous'}</button>
          <span>{sequenceIndex + 1} of {sequence.length}</span>
          <button type="button" disabled={!next} onClick={() => { if (next) pane.openItem(next.itemId); }} aria-label={next ? `Next: ${next.name}` : 'Next'}>{next?.name ?? 'Next'}</button>
        </nav>}
      </section>
    </div>, document.body,
  );
}
