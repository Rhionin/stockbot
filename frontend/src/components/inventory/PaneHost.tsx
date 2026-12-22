import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { useHouseholdSession } from '../auth/householdSession';
import { PaneContext, type InventoryPaneSnapshot, type PaneSequenceRegistration, type PaneStep } from './paneContext';
import { usePaneNavigation } from './usePaneNavigation';
import { SharedItemPane } from './SharedItemPane';
import { inventoryScroller, readSavedPosition, writeSavedPosition } from './listViewState';
import { useListView } from './listViewContext';

export function PaneHost({ children, showPane = false }: { children: ReactNode; showPane?: boolean }) {
  const { pathname } = useLocation();
  const { auth } = useHouseholdSession();
  const scope = `${auth?.user?.id ?? ''}\0${auth?.activeHouseholdId ?? ''}\0${pathname}`;
  return <PaneHostSession key={scope} showPane={showPane}>{children}</PaneHostSession>;
}

function PaneHostSession({ children, showPane }: { children: ReactNode; showPane: boolean }) {
  const navigation = usePaneNavigation();
  const { pathname } = useLocation();
  const { resetNonce } = useListView();
  const [registration, setRegistration] = useState<PaneSequenceRegistration>({ items: [], available: [], ready: false });
  const [inventory, registerInventory] = useState<InventoryPaneSnapshot | null>(null);
  const [sequence, setSequence] = useState<PaneStep[] | null>(null);
  const lastItem = useRef<string | null>(null);
  const lastSequence = useRef<PaneStep[]>([]);
  const peekedItem = useRef<string | null>(null);
  const beforePane = useRef<{ scroller: HTMLElement; top: number; moved: boolean; resetNonce: number } | null>(null);
  const restoreOnClose = useRef(false);
  const resetDuringPane = useRef(false);
  const registerSequence = useCallback((next: PaneSequenceRegistration) => setRegistration(next), []);
  useEffect(() => {
    if (!registration.ready || pathname === '/inventory') return undefined;
    const scroller = pathname === '/' ? document.querySelector<HTMLElement>('.scan-page-queue') : inventoryScroller();
    if (!scroller) return undefined;
    const key = `host:${pathname}`;
    let moved = false;
    const onMove = () => { moved = true; };
    const save = () => writeSavedPosition(key, scroller.scrollTop);
    scroller.addEventListener('wheel', onMove, { passive: true });
    scroller.addEventListener('touchstart', onMove, { passive: true });
    scroller.addEventListener('scroll', save, { passive: true });
    const frame = window.requestAnimationFrame(() => {
      const saved = readSavedPosition(key);
      if (!moved && saved !== null) scroller.scrollTop = saved;
    });
    return () => {
      window.cancelAnimationFrame(frame);
      save();
      scroller.removeEventListener('wheel', onMove);
      scroller.removeEventListener('touchstart', onMove);
      scroller.removeEventListener('scroll', save);
    };
  }, [pathname, registration.ready]);
  if (!navigation.itemId && sequence !== null) setSequence(null);
  if (navigation.itemId && sequence === null && registration.ready) {
    const seen = new Set<string>();
    const captured: PaneStep[] = [];
    for (const entry of registration.items) {
      if (!entry.itemId || seen.has(entry.itemId)) continue;
      seen.add(entry.itemId);
      captured.push({ itemId: entry.itemId, name: entry.name });
    }
    setSequence(captured);
  }
  useEffect(() => { if (sequence) lastSequence.current = sequence; }, [sequence]);
  useEffect(() => {
    if (!navigation.itemId) {
      const saved = beforePane.current;
      beforePane.current = null;
      resetDuringPane.current = Boolean(saved && saved.resetNonce !== resetNonce);
      restoreOnClose.current = Boolean(saved && !saved.moved && saved.resetNonce === resetNonce);
      if (saved && !saved.moved && saved.resetNonce === resetNonce) {
        const frame = window.requestAnimationFrame(() => { saved.scroller.scrollTop = saved.top; });
        return () => window.cancelAnimationFrame(frame);
      }
      return undefined;
    }
    if (!beforePane.current) {
      restoreOnClose.current = false;
      resetDuringPane.current = false;
      const scroller = pathname === '/' ? document.querySelector<HTMLElement>('.scan-page-queue') : inventoryScroller();
      if (scroller) beforePane.current = { scroller, top: scroller.scrollTop, moved: false, resetNonce };
    }
    const saved = beforePane.current;
    if (!saved) return undefined;
    const moved = () => { saved.moved = true; };
    saved.scroller.addEventListener('wheel', moved, { passive: true });
    saved.scroller.addEventListener('touchstart', moved, { passive: true });
    return () => {
      saved.scroller.removeEventListener('wheel', moved);
      saved.scroller.removeEventListener('touchstart', moved);
    };
  }, [navigation.itemId, pathname, resetNonce]);
  useEffect(() => {
    const id = navigation.itemId;
    if (!id) { peekedItem.current = null; return undefined; }
    if (!registration.ready || peekedItem.current === id || !window.matchMedia('(max-width: 47.99em)').matches) return undefined;
    const frame = window.requestAnimationFrame(() => {
      const links = Array.from(document.querySelectorAll<HTMLElement>('[data-item-id]'));
      const link = links.find((entry) => entry.dataset['itemId'] === id && !entry.getAttribute('aria-label')?.startsWith('Photo of '));
      const row = document.getElementById(`shelf-row-${id}`) ?? link?.closest<HTMLElement>('article, li, tr');
      const pane = document.querySelector<HTMLElement>('.item-detail');
      const scroller = pathname === '/' ? document.querySelector<HTMLElement>('.scan-page-queue') : inventoryScroller();
      if (!row || !pane || !scroller) return;
      const headerBottom = document.querySelector<HTMLElement>('.app-shell-header')?.getBoundingClientRect().bottom ?? 112;
      const peekHeight = Math.max(0, pane.getBoundingClientRect().top - headerBottom);
      if (peekHeight > 0) scroller.scrollTop += row.getBoundingClientRect().top - headerBottom - Math.max(0, (peekHeight - row.offsetHeight) / 2);
      peekedItem.current = id;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [navigation.itemId, pathname, registration.items, registration.ready]);
  useEffect(() => {
    const previous = lastItem.current;
    lastItem.current = navigation.itemId;
    if (!previous || navigation.itemId || resetDuringPane.current) return undefined;
    const order = lastSequence.current;
    const restorePosition = restoreOnClose.current;
    const index = order.findIndex((entry) => entry.itemId === previous);
    const candidates = [previous, ...order.slice(index + 1).map((entry) => entry.itemId), ...order.slice(0, Math.max(0, index)).reverse().map((entry) => entry.itemId)];
    let timer = 0;
    const frame = window.requestAnimationFrame(() => {
      const active = document.activeElement;
      const focusFree = !active || active === document.body || active.id.startsWith('shelf-open-');
      const links = Array.from(document.querySelectorAll<HTMLElement>('[data-item-id]'));
      for (const id of candidates) {
        const target = links.find((link) => link.dataset['itemId'] === id && !link.getAttribute('aria-label')?.startsWith('Photo of '));
        if (!target) continue;
        if (!restorePosition && typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'nearest' });
        if (focusFree) target.focus({ preventScroll: true });
        const row = target.closest('article, li');
        row?.classList.add('is-return');
        row?.setAttribute('aria-current', 'true');
        timer = window.setTimeout(() => {
          row?.classList.remove('is-return');
          row?.removeAttribute('aria-current');
        }, 1500);
        break;
      }
    });
    return () => { window.cancelAnimationFrame(frame); window.clearTimeout(timer); };
  }, [navigation.itemId, pathname]);
  return <PaneContext.Provider value={{ ...navigation, registerSequence, sequence, available: registration.available, inventory, registerInventory }}>{children}{showPane && <SharedItemPane />}</PaneContext.Provider>;
}
