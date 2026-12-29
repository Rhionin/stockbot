import { useEffect, useId, useRef, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { CloseIcon } from './CloseIcon.web';
import { useOverlayHistory } from './overlayHistory.web';

const TABBABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

// Page scroll stays locked until the last open modal closes.
let openModals = 0;
let previousOverflow = '';

function lockScroll() {
  if (openModals === 0) {
    previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  openModals += 1;
}

function unlockScroll() {
  openModals -= 1;
  if (openModals === 0) document.body.style.overflow = previousOverflow;
}

export interface DialogFrameProps {
  opened: boolean;
  onClose: () => void;
  title?: string;
  children?: ReactNode;
  withCloseButton: boolean;
  closeLabel: string;
  closeWebHook?: string;
  titleWebHook?: string;
  closeOnClickOutside: boolean;
  closeOnEscape: boolean;
  /** `data-ui` names: the root, the dialog, and the body (`modal`, or `drawer`, plus the caller's hook). */
  kind: 'modal' | 'drawer';
  webHook?: string;
  bodyWebHook?: string;
  testID?: string;
  portalTarget?: HTMLElement | null;
  innerStyle: CSSProperties;
  panelStyle: CSSProperties;
  /** Marks the panel `data-full-screen`, as Mantine did, for CSS and tests. */
  fullScreen?: boolean;
}

/**
 * The web dialog both Modal and Drawer render: a `role="dialog"` in a portal over a
 * dimmed page. It traps focus, closes on Escape and on a press outside, locks page
 * scroll, labels itself by its title, and returns focus to what opened it.
 */
export function DialogFrame({
  opened,
  onClose,
  title,
  children,
  withCloseButton,
  closeLabel,
  closeWebHook,
  titleWebHook,
  closeOnClickOutside,
  closeOnEscape,
  kind,
  webHook,
  bodyWebHook,
  testID,
  portalTarget,
  innerStyle,
  panelStyle,
  fullScreen = false,
}: DialogFrameProps) {
  const generated = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const titleId = `ui-${kind}-${generated}-title`;
  const bodyId = `ui-${kind}-${generated}-body`;
  const dialog = useRef<HTMLElement>(null);
  const latestClose = useRef(onClose);
  useEffect(() => {
    latestClose.current = onClose;
  });

  useOverlayHistory(opened, () => latestClose.current());

  useEffect(() => {
    if (!opened) return undefined;
    const opener = document.activeElement as HTMLElement | null;
    lockScroll();
    const node = dialog.current;
    const first = node?.querySelector<HTMLElement>('[data-autofocus]') ?? node?.querySelector<HTMLElement>(TABBABLE);
    (first ?? node)?.focus();
    return () => {
      unlockScroll();
      opener?.focus?.();
    };
  }, [opened]);

  useEffect(() => {
    if (!opened || !closeOnEscape) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        latestClose.current();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [opened, closeOnEscape]);

  if (!opened) return null;

  const keepFocusInside = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Tab' || !dialog.current) return;
    const items = [...dialog.current.querySelectorAll<HTMLElement>(TABBABLE)];
    if (items.length === 0) {
      event.preventDefault();
      return;
    }
    const first = items[0];
    const last = items.at(-1);
    if (first === undefined || last === undefined) return;
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === dialog.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const content = (
    <div data-ui={`${kind}-root`}>
      <div data-ui={`${kind}-overlay`} style={overlay} />
      <div
        data-ui={`${kind}-inner`}
        style={{ ...inner, ...innerStyle }}
        onMouseDown={(event) => {
          if (closeOnClickOutside && event.target === event.currentTarget) latestClose.current();
        }}
      >
        <section
          ref={dialog}
          role="dialog"
          aria-modal="true"
          aria-labelledby={title ? titleId : undefined}
          aria-describedby={bodyId}
          tabIndex={-1}
          data-ui={webHook ? `${kind} ${webHook}` : kind}
          data-testid={testID}
          data-full-screen={fullScreen ? '' : undefined}
          style={{ ...panel, ...panelStyle }}
          onKeyDown={keepFocusInside}
        >
          {(title || withCloseButton) && (
            // A div, not <header>: the header is layout inside the dialog, not a landmark.
            <div data-ui={`${kind}-header`} style={header}>
              {title ? <h2 id={titleId} data-ui={titleWebHook ? `${kind}-title ${titleWebHook}` : `${kind}-title`} style={titleStyle}>{title}</h2> : null}
              {withCloseButton ? (
                <button type="button" aria-label={closeLabel} data-ui={closeWebHook ? `${kind}-close ${closeWebHook}` : `${kind}-close`} style={closeButton} onClick={() => latestClose.current()}>
                  <CloseIcon />
                </button>
              ) : null}
            </div>
          )}
          <div id={bodyId} data-ui={bodyWebHook ? `${kind}-body ${bodyWebHook}` : `${kind}-body`} style={{ padding: 'var(--stock-spacing-md)', paddingTop: title || withCloseButton ? 0 : 'var(--stock-spacing-md)' }}>
            {children}
          </div>
        </section>
      </div>
    </div>
  );
  return createPortal(content, portalTarget ?? document.body);
}

const overlay = { position: 'fixed', inset: 0, background: 'color-mix(in srgb, black 60%, transparent)', zIndex: 200 } as const;
const inner = {
  position: 'fixed',
  inset: 0,
  zIndex: 200,
  display: 'flex',
  pointerEvents: 'none',
} as const;
const panel = {
  position: 'relative',
  maxWidth: '100%',
  overflowY: 'auto',
  pointerEvents: 'all',
  background: 'var(--stock-color-body)',
  color: 'var(--stock-color-text)',
  boxShadow: 'var(--stock-shadow-xl)',
  outline: 'none',
} as const;
const header = {
  position: 'sticky',
  top: 0,
  zIndex: 1000,
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  minHeight: 'calc(3.75rem * var(--stock-scale))',
  padding: 'var(--stock-spacing-md)',
  paddingInlineEnd: 'calc(var(--stock-spacing-md) - calc(0.3125rem * var(--stock-scale)))',
  background: 'var(--stock-color-body)',
  borderTopLeftRadius: 'inherit',
  borderTopRightRadius: 'inherit',
} as const;
const titleStyle = {
  margin: 0,
  padding: 0,
  // No font family: like Mantine's, the title takes the app's heading font from the global h2 rule.
  fontWeight: 'var(--stock-font-weight-regular)',
  fontSize: 'var(--stock-font-size-md)',
  lineHeight: 1,
  color: 'inherit',
} as const;
const closeButton = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  position: 'relative',
  marginInlineStart: 'auto',
  width: 'calc(1.75rem * var(--stock-scale))',
  height: 'calc(1.75rem * var(--stock-scale))',
  minWidth: 'calc(1.75rem * var(--stock-scale))',
  minHeight: 'calc(1.75rem * var(--stock-scale))',
  padding: 0,
  border: 0,
  borderRadius: 'var(--stock-radius-default)',
  background: 'transparent',
  color: 'var(--stock-color-gray-light-color)',
  cursor: 'pointer',
  font: 'inherit',
} as const;
