import { useContext, type MouseEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { PaneContext } from './paneContext';

export function ProductLink({ itemId, children, className, id, label, onClick, onActivate }: {
  itemId?: string | null;
  children: ReactNode;
  className?: string;
  id?: string;
  label?: string;
  onClick?: (event: MouseEvent<HTMLElement>) => void;
  onActivate?: () => void;
}) {
  const host = useContext(PaneContext);
  if (!itemId) return <span className={className}>{children}</span>;
  if (!host) return onActivate
    ? <button type="button" id={id} className={className} aria-label={label} aria-haspopup="dialog"
      onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onActivate(); } }}
      onClick={(event) => { onClick?.(event); if (!event.defaultPrevented) onActivate(); }}>{children}</button>
    : <span className={className}>{children}</span>;
  const link = host.itemLink(itemId);
  return <Link id={id} className={className} aria-label={label} aria-haspopup="dialog" data-product-link="" data-item-id={itemId} data-pane-selected={host.itemId === itemId ? '' : undefined} to={link.to} state={link.state} replace={link.replace} onClick={onClick}>{children}</Link>;
}
