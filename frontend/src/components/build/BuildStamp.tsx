import { useEffect, useState } from 'react';
import { Text } from '@stockbot/ui/primitives';
import { webStyle } from '@stockbot/ui/theme';
import { getBuildInfo } from '../../api/client';
import type { BuildInfo } from '@stockbot/shared/types';
import { formatBuildLabel } from '../../utils/buildLabel';

// BuildStamp shows which build is running. It sits in the menu's Build section
// so the id stays reachable without a bar on every page. The version, subject,
// and local-time timestamp with its age make a freshly deployed change
// recognizable; the commit matches the container tag. The identity is the one
// stamped into this bundle, so it cannot drift from the code on screen; only a
// build without a stamp (dev) asks the server.
export function BuildStamp() {
  const pinned = __BUNDLE_BUILD__.commit !== '' ? __BUNDLE_BUILD__ : null;
  const [info, setInfo] = useState<BuildInfo | null>(null);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (pinned !== null) return;
    let cancelled = false;
    getBuildInfo()
      .then((buildInfo) => {
        if (!cancelled) setInfo(buildInfo);
      })
      .catch(() => {
        // A missing build identity should not interrupt the rest of the app.
      });
    return () => {
      cancelled = true;
    };
  }, [pinned]);

  const identity = pinned ?? info;
  if (identity === null) return null;
  const label = formatBuildLabel(identity, now);
  if (label === null) return null;

  return (
    <Text
      size="xs"
      c="dimmed"
      role="note"
      aria-label={label.accessibleName}
      title={label.title}
      ta="left"
      lh={1.3}
      block
      style={[{ width: '100%', minWidth: 0 }, webStyle({ overflowWrap: 'anywhere' })]}
    >
      {label.subject !== '' ? <span style={{ display: 'block' }}>{label.subject}</span> : null}
      {label.version !== '' ? (
        <span style={{ display: 'block', fontFamily: 'var(--mono)' }}>{label.version}</span>
      ) : null}
      {label.detail !== '' ? (
        <span style={{ display: 'block', fontFamily: 'var(--mono)' }}>{label.detail}</span>
      ) : null}
    </Text>
  );
}
