import type { TooltipProps } from './tooltipTypes';

export type { TooltipProps } from './tooltipTypes';

/** Native has no hover: the child alone. Put anything a tooltip says in the child's accessible name too. */
export function Tooltip({ children }: TooltipProps) {
  return <>{children}</>;
}
