import { useState } from 'react';
import { matchPath, useLocation, useNavigate } from 'react-router-dom';
import { BackLink } from '@stockbot/ui/primitives';
import { useListView } from '../inventory/listViewContext';

interface Parent {
  label: string;
  path: string;
  /** The URL to open when there is nothing to go back to; defaults to `path`. */
  fallback?: (remembered: (fallback: string) => string, params: Record<string, string | undefined>) => string;
}

const inventoryFiltered = (filter: 'categories' | 'groups'): Parent => ({
  label: 'Inventory',
  path: '/inventory',
  fallback: (remembered) => remembered(`/inventory?filter=${filter}`),
});
const SCAN_QUEUE: Parent = { label: 'Scan Queue', path: '/' };

/** Each inner page and the page it sits under. Section pages are absent: they show no back control. */
const PARENTS: { pattern: string; parent: (params: Record<string, string | undefined>) => Parent }[] = [
  { pattern: '/inventory/categories/:id', parent: () => inventoryFiltered('categories') },
  { pattern: '/groups/:id', parent: () => inventoryFiltered('groups') },
  {
    pattern: '/groups/:groupId/history',
    parent: ({ groupId }) => ({ label: 'Group', path: `/groups/${groupId ?? ''}` }),
  },
  { pattern: '/settings/categories', parent: () => ({ label: 'Settings', path: '/settings' }) },
  ...['/household', '/households', '/devices', '/settings', '/whats-new', '/diagnostics'].map((pattern) => ({
    pattern,
    parent: () => SCAN_QUEUE,
  })),
];

/** The back control of an inner page, or nothing on a section page. */
export function PageBack() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const listView = useListView();
  const [trail, setTrail] = useState({ current: pathname, previous: '' });
  if (trail.current !== pathname) setTrail({ current: pathname, previous: trail.current });
  for (const { pattern, parent } of PARENTS) {
    const match = matchPath({ path: pattern, end: true }, pathname);
    if (!match) continue;
    const target = parent(match.params);
    const to = target.fallback ? target.fallback(listView.rememberedUrl, match.params) : target.path;
    const cameFromParent = trail.previous === target.path;
    return (
      <BackLink
        label={target.label}
        to={to}
        webHook="page-back"
        onBack={() => void (cameFromParent ? navigate(-1) : navigate(to))}
      />
    );
  }
  return null;
}
