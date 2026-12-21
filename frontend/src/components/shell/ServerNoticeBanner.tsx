import { useSyncExternalStore } from 'react';
import { Alert } from '@stockbot/ui/primitives';
import { serverNoticeText, subscribeOfflineBanner } from '@stockbot/shared/contract';
import {
  NOTICE_BANNER_EDGE,
  NOTICE_BANNER_RADIUS,
  NOTICE_BANNER_TEXT,
  NOTICE_BANNER_TINT,
  NOTICE_SCREEN_PADDING_INLINE,
} from '@stockbot/shared/noticeBanner';

const bannerStyle = {
  flexShrink: 0,
  backgroundColor: NOTICE_BANNER_TINT,
  color: NOTICE_BANNER_TEXT,
  border: `1px solid ${NOTICE_BANNER_EDGE}`,
  borderRadius: NOTICE_BANNER_RADIUS,
} as const;

function NoticeIcon() {
  return (
    <svg className="server-notice-icon" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
      <circle cx="10" cy="10" r="7.25" fill="none" stroke={NOTICE_BANNER_EDGE} strokeWidth="1.5" />
      <path d="M10 5.6v5" stroke={NOTICE_BANNER_EDGE} strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="10" cy="14.15" r="0.95" fill={NOTICE_BANNER_EDGE} />
    </svg>
  );
}

const shellSide = `max(0px, calc(${NOTICE_SCREEN_PADDING_INLINE}px - var(--stock-spacing-xs)))`;

// One banner. A server notice (offline, updating, sign-in) wins over the queue's
// busy or out-of-space sentence, so that spot never shows two banners.
export function ServerNoticeBanner({
  text = '',
  partial = '',
  inset = false,
  shell = false,
}: {
  text?: string;
  partial?: string;
  inset?: boolean;
  shell?: boolean;
}) {
  const notice = useSyncExternalStore(subscribeOfflineBanner, serverNoticeText, () => '');
  const shown = notice !== '' ? notice : text;
  if (shown === '') return null;
  const detail = notice === '' ? partial : '';
  let className: string | undefined;
  let screenInset: { marginRight: string; marginLeft: string } | undefined;
  if (inset) {
    className = 'server-notice-inset';
  } else if (shell) {
    className = 'server-notice-shell';
    screenInset = { marginRight: shellSide, marginLeft: shellSide };
  }
  return (
    <div data-testid="server-notice-banner" className={className} style={screenInset}>
      <Alert
        color="red"
        variant="light"
        py={4}
        icon={<NoticeIcon />}
        webHook="scan-batch-banner"
        style={bannerStyle}
      >
        <div style={{ color: NOTICE_BANNER_TEXT }}>{shown}</div>
        {detail !== '' && <p className="scan-batch-partial" data-testid="scan-batch-partial" style={{ flexShrink: 0, color: NOTICE_BANNER_TEXT }}>{detail}</p>}
      </Alert>
    </div>
  );
}
