import { useContext, type MouseEvent } from 'react';
import { PaneContext } from '../inventory/paneContext';

const CONTROLS = 'a, button, input, select, textarea, label, [role="button"], [role="checkbox"], [role="menuitem"], [role="radio"], [role="switch"], [role="spinbutton"]';

/**
 * True when a click on a list row landed on the row itself (its name, meta or blank space),
 * so the row should open the item's details like the other tabs do. Clicks on the row's own
 * controls, and clicks that bubble up from a sheet or menu rendered in a portal, do not count.
 */
export function rowClickOpensItem(event: MouseEvent<HTMLElement>): boolean {
  const target = event.target;
  if (event.defaultPrevented || !(target instanceof Element)) return false;
  const row = event.currentTarget;
  if (!row.contains(target)) return false;
  const control = target.closest(CONTROLS);
  return control === null || !row.contains(control);
}

/** Props for a Shopping row's main area: a tap on it opens the item's details pane. */
export function useRowOpensItem(itemId: string | null | undefined) {
  const pane = useContext(PaneContext);
  if (!pane || !itemId) return {};
  return {
    'data-openable': '',
    onClick: (event: MouseEvent<HTMLElement>) => { if (rowClickOpensItem(event)) pane.openItem(itemId); },
  };
}
