import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { TargetCard } from '../restock/TargetCard';
import { createPortal } from 'react-dom';
import { Link, useLocation } from 'react-router-dom';
import { Alert, Button, Group, Loader, Text } from '@stockbot/ui/primitives';
import type { HistoryView, InventoryItem, ItemInstanceWithStatus } from '@stockbot/shared/types';
import { formatMemberSize } from '../groups/copy';
import { ProductEditor } from '../product/ProductEditor';
import { OpenFoodFactsRow } from '../product/OpenFoodFactsRow';
import { openFoodFactsBarcode, type OffProduct } from '../product/offProduct';
import type { RestockItem } from '../../restock/types';
import { Disclosure } from './Disclosure';
import { ItemInstanceList } from './ItemInstanceList';
import { ProductPhoto } from './ProductPhoto';
import { StockActions } from './StockActions';
import { visibleCategory } from './inventoryUtils';
import { HistoryPage } from '../history/HistoryPage';
import { RestockStanding } from '../history/RestockStanding';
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

/** Where the restock target comes from, in a word or two. */
function sourceCaption(item: RestockItem): string {
  if (item.level === 'item') return 'this item';
  if (item.level === 'household') return 'household default';
  if (item.level === 'group') return `${item.levelName ?? 'its'} group`;
  return item.levelName ?? 'its category';
}

function DetailsLoading() {
  return <div className="item-detail-loading-status" role="status"><Loader size="sm" /> <span>Loading item details…</span></div>;
}

/** Photo and qualifier, the same while the item loads and once it has, so nothing moves. */
function ItemIdentity({ product }: { product: InventoryItem['item']['product'] }) {
  const category = visibleCategory(product.category);
  const qualifier = [packageQualifier(product), category ?? ''].filter((part) => part !== '').join(' · ');
  return (
    <div className="item-detail-identity">
      <ProductPhoto src={product.imageUrl} name={product.name} detail showSkeleton />
      <p className="item-detail-qualifier">{qualifier}</p>
    </div>
  );
}

export interface ItemDetailSheetProps {
  itemId: string | null;
  item: InventoryItem | null;
  /** Packages on hand, when the online read has them. */
  instances: ItemInstanceWithStatus[] | null;
  /** Barcodes from the product read; null until known. */
  barcodes: string[] | null;
  /** Provenance fields from the product read; null until known. */
  provenance?: OffProduct | null;
  /** Inventory's cached row, shown while the item's details load. */
  previewItem?: InventoryItem | null;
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
  onWhereToBuy?: () => void;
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
  provenance,
  previewItem,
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
  onWhereToBuy,
  onRemoveFromGroup,
  onStartGroup,
  onHandChange,
  onQuietSaved,
  historyRevision,
}: ItemDetailSheetProps) {
  const location = useLocation();
  const [expanded, setExpanded] = useState(true);
  const [organizing, setOrganizing] = useState(section === 'categories');
  const [packagesOpen, setPackagesOpen] = useState(section === 'instances');
  const [sectionWas, setSectionWas] = useState(section);
  const [itemWas, setItemWas] = useState(itemId);
  const [paceView, setPaceView] = useState<HistoryView | null>(null);
  const [historyFailed, setHistoryFailed] = useState(false);
  const onHistoryFailed = useCallback(() => setHistoryFailed(true), []);
  const onHistoryView = useCallback((view: HistoryView) => {
    setHistoryFailed(false);
    setPaceView(view);
  }, []);
  if (itemId !== itemWas) {
    // Each opened item starts with its sections in their resting state.
    setItemWas(itemId);
    setPaceView(null);
    setHistoryFailed(false);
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
      // A #history link focuses the History heading (effect below). Focusing
      // the title here would win the race in a production build.
      else if (location.hash !== '#history') titleRef.current?.focus();
    });
    return () => window.clearTimeout(timer);
  }, [opened, child, missing, item?.item.id, location.hash]);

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

  const displayedItem = item ?? previewItem;
  const shown = item ?? (!missing && loadError === '' ? previewItem ?? null : null);
  const name = displayedItem?.item.product.name ?? '';
  const product = item?.item.product;

  const jumpToHistory = () => {
    const heading = document.getElementById('item-detail-history-heading');
    const scroller = heading?.closest<HTMLElement>('.item-pane-body');
    if (!heading || !scroller) return;
    scroller.scrollTop += heading.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    heading.focus({ preventScroll: true });
  };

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
          {!item && !missing && loadError === '' && !previewItem && (
            <div className="item-detail-body item-detail-loading">
              <ProductPhoto name="" detail showSkeleton />
              <DetailsLoading />
            </div>
          )}
          {shown && (
            // One body for the cached preview and the loaded item, so the identity and
            // stock controls stay the same elements when the details arrive.
            <div className={`item-detail-body${item ? '' : ' item-detail-loading'}`}>
              {offlineWithData && (
                <p className="item-detail-offline" role="status">
                  {`You're offline. This is what we knew at ${knownAt}.`}
                </p>
              )}
              <ItemIdentity product={shown.item.product} />
              <section id="item-detail-categories" className="item-detail-organize-block" aria-label="Categories and group">
                {item && (
                  <>
                  <div className="item-detail-chips">
                    {(restockItem?.categories ?? []).map((entry) => (
                      <Button key={entry.id} variant="default" size="xs" onPress={() => onOpenCategory(entry.id)}>
                        {entry.name}
                      </Button>
                    ))}
                    {(restockItem?.categories.length ?? 0) === 0 && !groupId && (
                      <span className="item-detail-note">No categories or group.</span>
                    )}
                    <Button size="xs" variant="subtle" aria-expanded={organizing} aria-label={organizing ? 'Done editing categories and group' : 'Edit categories and group'}
                      onPress={() => setOrganizing((value) => !value)}>
                      {organizing ? 'Done' : 'Edit'}
                    </Button>
                  </div>
                  {groupName && groupId && (
                    <p className="item-detail-group">
                      <span>{'Part of '}<b>{groupName}</b></span>
                      {' '}
                      <Link className="shelf-settings" to={`/groups/${groupId}`}>Open group settings ›</Link>
                    </p>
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
                        {onWhereToBuy && (
                          <Button variant="default" size="xs" onPress={onWhereToBuy}>Where to buy…</Button>
                        )}
                      </Group>
                    </div>
                  )}
                  </>
                )}
              </section>
              <StockActions
                itemId={shown.item.id}
                productName={name}
                onHand={shown.instanceCount}
                unit={shown.item.product.unitOfMeasure}
                onHandChange={onHandChange}
                disabled={!item}
              />
              {!item && <DetailsLoading />}
              {item && product && (<>
                {(loading || restockItem) && (
                  <section className="item-detail-section item-detail-target-slot" aria-labelledby="item-detail-restock-heading">
                    <h3 id="item-detail-restock-heading" className="item-detail-heading">Restock</h3>
                    {paceView ? (
                      <RestockStanding
                        view={paceView}
                        source={restockItem ? sourceCaption(restockItem) : null}
                        onEdit={onEditTarget}
                        onPace={jumpToHistory}
                        editId="item-detail-target-opener"
                      />
                    ) : historyFailed && restockItem ? (
                      <TargetCard item={restockItem} onEdit={onEditTarget} editButtonId="item-detail-target-opener" />
                    ) : (
                      <div className="item-detail-block-skeleton" aria-hidden="true" />
                    )}
                  </section>
                )}
                <section id="history" className="item-detail-section" aria-labelledby="item-detail-history-heading">
                  <h3 id="item-detail-history-heading" className="item-detail-heading" tabIndex={-1}>History</h3>
                  <HistoryPage key={item.item.id} inlineItemId={item.item.id} revision={historyRevision} unit={product.unitOfMeasure}
                    onChanged={onQuietSaved} onView={onHistoryView} onFailed={onHistoryFailed} />
                </section>
                {provenance && openFoodFactsBarcode(provenance, barcodes) !== null && (
                  <section className="item-detail-section" aria-label="Open Food Facts">
                    <OpenFoodFactsRow key={item.item.productId} product={provenance} name={item.item.product.name} quantity={formatMemberSize(item.item.product)} barcode={openFoodFactsBarcode(provenance, barcodes) ?? ''} />
                  </section>
                )}
                <Disclosure title="Product details" summary="Barcode and edit" headingId="item-detail-product-heading" className="item-detail-section">
                  {barcodes !== null && barcodes.length > 0 && (
                    <dl className="item-detail-facts">
                      <div>
                        <dt>Barcode</dt>
                        <dd><Text span size="sm" webHook="copyable-barcode">{barcodes.join(', ')}</Text></dd>
                      </div>
                    </dl>
                  )}
                  <ProductEditor productId={item.item.productId} group={null} onSaved={onQuietSaved} />
                </Disclosure>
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
              </>)}
            </div>
          )}
        </div>
      </section>
    </div>, document.body,
  );
}
