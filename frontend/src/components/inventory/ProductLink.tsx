import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { usePaneHost } from './paneContext';

export function ProductLink({ itemId, children, className }: { itemId?: string | null; children: ReactNode; className?: string }) {
  const host = usePaneHost();
  if (!itemId) return <span className={className}>{children}</span>;
  const link = host.itemLink(itemId);
  return <Link className={className} data-item-id={itemId} to={link.to} state={link.state} replace={link.replace}>{children}</Link>;
}
