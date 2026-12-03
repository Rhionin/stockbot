import { useEffect, useId, useRef, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { MODAL_WIDTH, type ModalProps } from './modalSizes';

export type { ModalProps } from './modalSizes';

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

/**
 * Mantine's Modal for the web: a dialog in a portal over a dimmed page. It traps
 * focus, closes on Escape and on a click outside, locks page scroll, labels itself by
 * its title, and returns focus to what opened it. Native twin: Modal.tsx.
 */
export function Modal({
  opened,
  onClose,
  title,
  size = 'md',
  children,
  withCloseButton = true,
  closeOnClickOutside = true,
  closeOnEscape = true,
  centered = false,
  webHook,
  testID,
  portalTarget,
}: ModalProps) {
  const generated = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const titleId = `ui-modal-${generated}-title`;
  const bodyId = `ui-modal-${generated}-body`;
  const dialog = useRef<HTMLElement>(null);
  const latestClose = useRef(onClose);
  useEffect(() => {
    latestClose.current = onClose;
  });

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
    const last = items[items.length - 1];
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
    <div data-ui="modal-root">
      <div style={overlay} />
      <div
        style={{ ...inner, alignItems: centered ? 'center' : 'flex-start' }}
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
          data-ui={webHook ? `modal ${webHook}` : 'modal'}
          data-testid={testID}
          style={{ ...panel, flex: `0 0 calc(${MODAL_WIDTH[size] / 16}rem * var(--mantine-scale))` }}
          onKeyDown={keepFocusInside}
        >
          {(title || withCloseButton) && (
            <header data-ui="modal-header" style={header}>
              {title ? <h2 id={titleId} style={titleStyle}>{title}</h2> : null}
              {withCloseButton ? (
                <button type="button" aria-label="Close" data-ui="modal-close" style={closeButton} onClick={() => latestClose.current()}>
                  <svg viewBox="0 0 15 15" fill="none" aria-hidden="true" style={{ width: '70%', height: '70%' }}>
                    <path
                      d="M11.7816 4.03157C12.0062 3.80702 12.0062 3.44295 11.7816 3.2184C11.5571 2.99385 11.193 2.99385 10.9685 3.2184L7.50005 6.68682L4.03164 3.2184C3.80708 2.99385 3.44301 2.99385 3.21846 3.2184C2.99391 3.44295 2.99391 3.80702 3.21846 4.03157L6.68688 7.49999L3.21846 10.9684C2.99391 11.193 2.99391 11.557 3.21846 11.7816C3.44301 12.0061 3.80708 12.0061 4.03164 11.7816L7.50005 8.31316L10.9685 11.7816C11.193 12.0061 11.5571 12.0061 11.7816 11.7816C12.0062 11.557 12.0062 11.193 11.7816 10.9684L8.31322 7.49999L11.7816 4.03157Z"
                      fill="currentColor"
                      fillRule="evenodd"
                      clipRule="evenodd"
                    />
                  </svg>
                </button>
              ) : null}
            </header>
          )}
          <div id={bodyId} style={{ padding: 'var(--mantine-spacing-md)', paddingTop: title || withCloseButton ? 0 : 'var(--mantine-spacing-md)' }}>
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
  justifyContent: 'center',
  paddingBlock: '5dvh',
  paddingInline: '5vw',
  pointerEvents: 'none',
} as const;
const panel = {
  position: 'relative',
  maxWidth: '100%',
  maxHeight: 'calc(100dvh - 5dvh * 2)',
  overflowY: 'auto',
  pointerEvents: 'all',
  borderRadius: 'var(--mantine-radius-default)',
  background: 'var(--mantine-color-body)',
  color: 'var(--mantine-color-text)',
  boxShadow: 'var(--mantine-shadow-xl)',
  outline: 'none',
} as const;
const header = {
  position: 'sticky',
  top: 0,
  zIndex: 1000,
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  minHeight: 'calc(3.75rem * var(--mantine-scale))',
  padding: 'var(--mantine-spacing-md)',
  paddingInlineEnd: 'calc(var(--mantine-spacing-md) - calc(0.3125rem * var(--mantine-scale)))',
  background: 'var(--mantine-color-body)',
  borderTopLeftRadius: 'var(--mantine-radius-default)',
  borderTopRightRadius: 'var(--mantine-radius-default)',
} as const;
const titleStyle = {
  margin: 0,
  padding: 0,
  // No font family: like Mantine's, the title takes the app's heading font from the global h2 rule.
  fontWeight: 'var(--mantine-font-weight-regular)',
  fontSize: 'var(--mantine-font-size-md)',
  lineHeight: 1,
  color: 'inherit',
} as const;
const closeButton = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  position: 'relative',
  marginInlineStart: 'auto',
  width: 'calc(1.75rem * var(--mantine-scale))',
  height: 'calc(1.75rem * var(--mantine-scale))',
  minWidth: 'calc(1.75rem * var(--mantine-scale))',
  minHeight: 'calc(1.75rem * var(--mantine-scale))',
  padding: 0,
  border: 0,
  borderRadius: 'var(--mantine-radius-default)',
  background: 'transparent',
  color: 'var(--mantine-color-gray-light-color)',
  cursor: 'pointer',
  font: 'inherit',
} as const;
