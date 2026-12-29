import { useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

export interface PaneNavigationState {
  fromList?: boolean;
  seeded?: boolean;
  overlay?: 'target' | 'group' | 'stores' | 'history-edit' | 'history-undo';
  section?: 'instances' | 'categories';
}

/** Host-relative item navigation; a single pushed entry represents an open pane. */
export function usePaneNavigation() {
  const location = useLocation();
  const navigate = useNavigate();
  const params = new URLSearchParams(location.search);
  const itemId = params.get('item');
  const state = (location.state ?? null) as PaneNavigationState | null;
  const seeding = useRef(false);

  useLayoutEffect(() => {
    if (!itemId) { seeding.current = false; return; }
    if (state?.fromList || state?.seeded || seeding.current) return;
    seeding.current = true;
    const bare = new URLSearchParams(location.search);
    bare.delete('item');
    if (location.pathname === '/inventory') { bare.delete('review'); bare.delete('suggestion'); }
    void navigate({ pathname: location.pathname, search: bare.toString() }, { replace: true, state: null });
    queueMicrotask(() => {
      void navigate(
        { pathname: location.pathname, search: location.search, hash: location.hash },
        { state: { seeded: true, section: state?.section } satisfies PaneNavigationState },
      );
    });
  }, [itemId, state, navigate, location.pathname, location.search, location.hash]);

  const openItem = (id: string, section?: PaneNavigationState['section']) => {
    const link = itemLink(id, section);
    void navigate(link.to, { replace: link.replace, state: link.state });
  };
  const itemLink = (id: string, section?: PaneNavigationState['section']) => {
    const next = new URLSearchParams(location.search);
    next.set('item', id);
    if (location.pathname === '/inventory') { next.delete('review'); next.delete('suggestion'); }
    return {
      to: { pathname: location.pathname, search: next.toString() },
      replace: itemId !== null,
      state: { fromList: state?.fromList ?? itemId === null, seeded: state?.seeded, section } satisfies PaneNavigationState,
    };
  };
  const openChild = (overlay: NonNullable<PaneNavigationState['overlay']>) => {
    void navigate({ pathname: location.pathname, search: location.search, hash: location.hash }, {
      state: { ...state, overlay } satisfies PaneNavigationState,
    });
  };
  const close = () => {
    if (state?.overlay || state?.fromList || state?.seeded) { void navigate(-1); return; }
    const next = new URLSearchParams(location.search);
    next.delete('item');
    void navigate({ pathname: location.pathname, search: next.toString() }, { replace: true });
  };
  return { itemId, state, itemLink, openItem, openChild, close };
}
