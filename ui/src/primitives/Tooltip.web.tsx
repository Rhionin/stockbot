import { useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import type { TooltipProps } from './tooltipTypes';

export type { TooltipProps } from './tooltipTypes';

const GAP = 8;

/**
 * Mantine's Tooltip: a dark label above its child while the pointer is over it or
 * keyboard focus is inside it. The child is described by the label.
 */
export function Tooltip({ label, children, multiline = false, maxWidth, withArrow = false }: TooltipProps) {
  const id = `ui-tooltip-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const anchor = useRef<HTMLSpanElement>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  const [place, setPlace] = useState<CSSProperties>({ visibility: 'hidden' });

  useLayoutEffect(() => {
    const target = anchor.current?.querySelector<HTMLElement>('button, a, [tabindex], input') ?? null;
    if (!target) return undefined;
    const previous = target.getAttribute('aria-describedby');
    if (!previous?.split(' ').includes(id)) target.setAttribute('aria-describedby', [previous, id].filter(Boolean).join(' '));
    return () => {
      const now = (target.getAttribute('aria-describedby') ?? '').split(' ').filter((part) => part !== id && part !== '');
      if (now.length > 0) target.setAttribute('aria-describedby', now.join(' '));
      else target.removeAttribute('aria-describedby');
    };
  }, [id]);

  useLayoutEffect(() => {
    if (!shown || !anchor.current || !bubble.current) return;
    const rect = anchor.current.getBoundingClientRect();
    const width = bubble.current.offsetWidth;
    const height = bubble.current.offsetHeight;
    const left = Math.max(GAP, Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - GAP));
    const top = rect.top - height - GAP >= 0 ? rect.top - height - GAP : rect.bottom + GAP;
    setPlace({ left, top });
  }, [shown]);

  return (
    <span
      ref={anchor}
      style={{ display: 'inline-flex' }}
      onMouseEnter={() => setShown(true)}
      onMouseLeave={() => setShown(false)}
      onFocus={() => setShown(true)}
      onBlur={() => setShown(false)}
    >
      {children}
      {/* Always in the page (hidden until shown) so the child's aria-describedby resolves. */}
      {createPortal(
        <div
          ref={bubble}
          id={id}
          role="tooltip"
          data-ui="tooltip"
          style={{
            ...bubbleStyle,
            ...(multiline ? { whiteSpace: 'normal', maxWidth: maxWidth ? `calc(${maxWidth / 16}rem * var(--mantine-scale))` : undefined } : { whiteSpace: 'nowrap' }),
            ...(shown ? place : { visibility: 'hidden', left: -9999, top: -9999 }),
          }}
        >
          {label}
          {withArrow ? <span aria-hidden style={arrowStyle} /> : null}
        </div>,
        document.body,
      )}
    </span>
  );
}

const bubbleStyle: CSSProperties = {
  position: 'fixed',
  zIndex: 300,
  pointerEvents: 'none',
  padding: 'calc(0.3125rem * var(--mantine-scale)) var(--mantine-spacing-xs)',
  borderRadius: 'var(--mantine-radius-default)',
  background: 'var(--ui-tooltip-bg)',
  color: 'var(--ui-tooltip-color)',
  fontSize: 'var(--mantine-font-size-sm)',
  lineHeight: 'var(--mantine-line-height-sm)',
};
const arrowStyle: CSSProperties = {
  position: 'absolute',
  left: 'calc(50% - 4px)',
  bottom: -4,
  width: 8,
  height: 8,
  background: 'inherit',
  transform: 'rotate(45deg)',
};
