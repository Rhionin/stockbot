import { useId, useState, type ReactNode } from 'react';
import { Collapse } from '@stockbot/ui/primitives';

export interface DisclosureProps {
  title: string;
  /** A short plain line beside the title, readable while collapsed. */
  summary?: string;
  defaultOpen?: boolean;
  /** Controlled open state; pair it with onToggle. */
  open?: boolean;
  onToggle?: (open: boolean) => void;
  id?: string;
  headingId?: string;
  className?: string;
  children: ReactNode;
}

/** A secondary section that stays collapsed until asked for. Its content stays mounted, so its state survives. */
export function Disclosure({
  title, summary, defaultOpen = false, open, onToggle, id, headingId, className, children,
}: DisclosureProps) {
  const generated = useId();
  const panelId = id ?? `disclosure-${generated}`;
  const [own, setOwn] = useState(defaultOpen);
  const expanded = open ?? own;
  const toggle = () => {
    const next = !expanded;
    if (open === undefined) setOwn(next);
    onToggle?.(next);
  };
  return (
    <section className={className ? `disclosure ${className}` : 'disclosure'}>
      <h3 className="disclosure-heading" id={headingId}>
        <button type="button" className="disclosure-toggle" aria-expanded={expanded} aria-controls={panelId} onClick={toggle}>
          <span className="disclosure-title">{title}</span>
          {summary && <span className="disclosure-summary">{summary}</span>}
          <svg className={expanded ? 'disclosure-chevron is-open' : 'disclosure-chevron'} viewBox="0 0 24 24" aria-hidden="true">
            <path fill="currentColor" d="M7.4 9.4 12 14l4.6-4.6L18 10.8l-6 6-6-6z" />
          </svg>
        </button>
      </h3>
      <Collapse expanded={expanded} id={panelId}>
        <div className="disclosure-body">{children}</div>
      </Collapse>
    </section>
  );
}
