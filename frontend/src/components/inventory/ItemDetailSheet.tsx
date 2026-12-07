import { useContext, useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation } from 'react-router-dom';
import { Alert, Button, Group, Text } from '@stockbot/ui/primitives';
import type { InventoryItem, ItemInstanceWithStatus } from '@stockbot/shared/types';
import { ProvenanceBadge } from '../product/ProvenanceBadge';
import { ProductEditor } from '../product/ProductEditor';
import { TargetCard } from '../restock/TargetCard';
import type { RestockItem } from '../../restock/types';
import { Disclosure } from './Disclosure';
import { ItemInstanceList } from './ItemInstanceList';
import { ProductPhoto } from './ProductPhoto';
import { StockActions } from './StockActions';
import { visibleCategory } from './inventoryUtils';
import { HistoryPage } from '../history/HistoryPage';
import { PaneContext } from './paneContext';
import { readSavedPosition, writeSavedPosition } from './listViewState';
import { expiryNote, packageQualifier } from './shelf';
import { computeExpiryStatus } from '../../utils/expiry';
import type { PaneNavigationState } from './usePaneNavigation';

function packagesSummary(instances: ItemInstanceWithStatus[]): string {
  const count = instances.length;
  const packages = count === 1 ? '1 package' : `${count} packages`;
  const now = new Date();
  const statuses = instances.map((instance) => computeExpiryStatus(instance.expiresAt, now));
  const expiry = expiryNote(
    statuses.filter((status) => status === 'near_expiry').length,
    statuses.filter((status) => status === 'expired').length,
  );
  return expiry === '' ? packages : `${packages} · ${expiry}`;
}

export interface ItemDetailSheetProps {
  itemId: string | null;
  item: InventoryItem | null;
  /** Packages on hand, when the online read has them. */
  instances: ItemInstanceWithStatus[] | null;
  /** Barcodes from the product read; null until known. */
  barcodes: string[] | null;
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
  onOpenCategory: (id: string) => void;
  onAddCategory?: () => void;
  onRemoveCategory: (id: string) => void;
  onAddToGroup: () => void;
  onRemoveFromGroup?: () => void;
  onStartGroup?: () => void;
  onHandChange: (delta: number) => void;
  onQuietSaved: () => void;
  /** Bumps when stock changes, so recent activity reloads. */
  historyRevision: number;
}

export function ItemDetailSheet({
  itemId,
  item,
  instances,
  barcodes,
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
  onOpenCategory,
  onAddCategory,
  onRemoveCategory,
  onAddToGroup,
  onRemoveFromGroup,
  onStartGroup,
  onHandChange,
  onQuietSaved,
  historyRevision,
}: ItemDetailSheetProps) {
  const location = useLocation();
  const pane = useContext(PaneContext);
  const [expanded, setExpanded] = useState(false);
  const [organizing, setOrganizing] = useState(section === 'categories');
  const [packagesOpen, setPackagesOpen] = useState(section === 'instances');
  const [sectionWas, setSectionWas] = useState(section);
  const [itemWas, setItemWas] = useState(itemId);
  if (itemId !== itemWas) {
    // Each opened item starts with its sections in their resting state.
    setItemWas(itemId);
    setSectionWas(section);
    setOrganizing(section === 'categories');
    setPackagesOpen(section === 'instances');
  } else if (section !== sectionWas) {
    setSectionWas(section);
    if (section === 'categories') setOrganizing(true);
    if (section === 'instances') setPackagesOpen(true);
  }
  const [paneHeight, setPaneHeight] = useState<number | null>(null);
  const drag = useRef<{ start: number; moved: boolean } | null>(null);
  const childWas = useRef<PaneNavigationState['overlay'] | null>(child);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const goneRef = useRef<HTMLParagraphElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const opened = itemId !== null;
  const missing = opened && !loading && loadError === '' && item === null;
  const loadedItemId = item?.item.id;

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
    const targetId = section === 'instances' ? 'item-detail-packages' : 'item-detail-categories';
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

  const name = item?.item.product.name ?? '';
  const product = item?.item.product;
  const category = product ? visibleCategory(product.category) : null;
  const qualifier = product ? packageQualifier(product) : '';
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
            const available = Math.max(0, window.innerHeight - 112);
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
          {item ? (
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
            <div className="item-detail-loading">
              <ProductPhoto name="" detail showSkeleton />
            </div>
          )}
          {item && product && (
            <div className="item-detail-body">
              {offlineWithData && (
                <p className="item-detail-offline" role="status">
                  {`You're offline. This is what we knew at ${knownAt}.`}
                </p>
              )}
              <div className="item-detail-identity">
                <ProductPhoto src={product.imageUrl} name={name} detail showSkeleton />
                {(qualifier !== '' || category !== null) && (
                  <p className="item-detail-qualifier">{[qualifier, category ?? ''].filter((part) => part !== '').join(' · ')}</p>
                )}
              </div>
              <StockActions
                itemId={item.item.id}
                productName={name}
                onHand={item.instanceCount}
                unit={product.unitOfMeasure}
                onHandChange={onHandChange}
              />
              <section id="history" className="item-detail-section" aria-labelledby="item-detail-history-heading">
                <h3 id="item-detail-history-heading" className="item-detail-heading" tabIndex={-1}>Recent activity</h3>
                <HistoryPage key={item.item.id} inlineItemId={item.item.id} revision={historyRevision} onChanged={onQuietSaved} />
              </section>
              {(loading || restockItem) && (
                <section className="item-detail-section item-detail-target-slot" aria-labelledby="item-detail-restock-heading">
                  <h3 id="item-detail-restock-heading" className="item-detail-heading">Restock</h3>
                  {restockItem ? (
                    <TargetCard item={restockItem} editButtonId="item-detail-target-opener" onEdit={onEditTarget} />
                  ) : (
                    <div className="item-detail-block-skeleton" aria-hidden="true" />
                  )}
                </section>
              )}
              <section id="item-detail-categories" className="item-detail-section" aria-labelledby="item-detail-organize-heading">
                <div className="item-detail-section-head">
                  <h3 id="item-detail-organize-heading" className="item-detail-heading">Categories and group</h3>
                  <Button size="xs" variant="subtle" aria-expanded={organizing} onPress={() => setOrganizing((value) => !value)}>
                    {organizing ? 'Done' : 'Edit'}
                  </Button>
                </div>
                {(restockItem?.categories.length ?? 0) > 0 ? (
                  <Group gap={6}>
                    {restockItem?.categories.map((entry) => (
                      <Button key={entry.id} variant="default" size="xs" onPress={() => onOpenCategory(entry.id)}>
                        {entry.name}
                      </Button>
                    ))}
                  </Group>
                ) : (
                  <p className="item-detail-note">No categories.</p>
                )}
                {groupName && groupId ? (
                  <p className="item-detail-note">
                    {`Part of the ${groupName} group. `}
                    <Link className="shelf-settings" to={`/groups/${groupId}`}>Open group settings ›</Link>
                  </p>
                ) : (
                  <p className="item-detail-note">Not in a group.</p>
                )}
                {organizing && (
                  <div className="item-detail-organize">
                    {(onAddCategory || (restockItem?.categories.length ?? 0) > 0) && (
                      <Group gap={6}>
                        {onAddCategory && <Button variant="default" size="xs" onPress={onAddCategory}>+ Category</Button>}
                        {restockItem?.categories.map((entry) => (
                          <Button key={`remove-${entry.id}`} variant="subtle" size="xs" onPress={() => onRemoveCategory(entry.id)}>
                            {`Remove ${entry.name}`}
                          </Button>
                        ))}
                      </Group>
                    )}
                    <Group gap={6}>
                      <Button id="item-detail-group-opener" variant="default" size="xs" onPress={onAddToGroup}>
                        {groupId ? 'Move to another group…' : 'Add to a group…'}
                      </Button>
                      {groupId && onRemoveFromGroup && (
                        <Button variant="subtle" size="xs" onPress={onRemoveFromGroup}>Remove from group</Button>
                      )}
                      {!groupId && onStartGroup && (
                        <Button variant="subtle" size="xs" onPress={onStartGroup}>Start a group with this</Button>
                      )}
                    </Group>
                  </div>
                )}
              </section>
              <section className="item-detail-section" aria-labelledby="item-detail-product-heading">
                <h3 id="item-detail-product-heading" className="item-detail-heading">Product information</h3>
                <dl className="item-detail-facts">
                  {category !== null && <div><dt>Category</dt><dd>{category}</dd></div>}
                  {qualifier !== '' && <div><dt>Size</dt><dd>{qualifier}</dd></div>}
                  {product.externalSource && (
                    <div><dt>Source</dt><dd><ProvenanceBadge quiet externalSource={product.externalSource} /></dd></div>
                  )}
                  {barcodes !== null && barcodes.length > 0 && (
                    <div>
                      <dt>Barcode</dt>
                      <dd><Text span size="sm" webHook="copyable-barcode">{barcodes.join(', ')}</Text></dd>
                    </div>
                  )}
                </dl>
                <ProductEditor productId={item.item.productId} group={null} onSaved={onQuietSaved} />
              </section>
              {instances !== null && (
                <Disclosure
                  title="Package details"
                  summary={packagesSummary(instances)}
                  open={packagesOpen}
                  onToggle={setPackagesOpen}
                  headingId="item-detail-packages"
                  className="item-detail-section"
                >
                  <ItemInstanceList itemId={item.item.id} instances={instances} />
                </Disclosure>
              )}
              {loadError !== '' && <Alert color="red">{loadError}</Alert>}
            </div>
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
