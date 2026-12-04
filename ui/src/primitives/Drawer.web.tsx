import type { CSSProperties } from 'react';
import { DialogFrame } from './dialogFrame.web';
import { DRAWER_SIZE, type DrawerProps } from './drawerTypes';

export type { DrawerProps } from './drawerTypes';

/** Mantine's Drawer for the web: a sheet from the bottom or a panel from the right. Native twin: Drawer.tsx. */
export function Drawer({
  opened,
  onClose,
  title,
  children,
  position = 'bottom',
  size = 'md',
  withCloseButton = true,
  closeLabel = 'Close',
  closeOnClickOutside = true,
  closeOnEscape = true,
  webHook,
  bodyWebHook,
  testID,
  portalTarget,
}: DrawerProps) {
  const length = `calc(${DRAWER_SIZE[size] / 16}rem * var(--mantine-scale))`;
  const bottom = position === 'bottom';
  const innerStyle: CSSProperties = bottom
    ? { flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'stretch' }
    : { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'stretch' };
  const panelStyle: CSSProperties = bottom
    ? { flex: '0 0 auto', width: '100%', height: length, maxHeight: '100%' }
    : { flex: `0 0 ${length}`, height: '100%', maxWidth: '100%' };
  return (
    <DialogFrame
      kind="drawer"
      opened={opened}
      onClose={onClose}
      title={title}
      withCloseButton={withCloseButton}
      closeLabel={closeLabel}
      closeOnClickOutside={closeOnClickOutside}
      closeOnEscape={closeOnEscape}
      webHook={webHook}
      bodyWebHook={bodyWebHook}
      testID={testID}
      portalTarget={portalTarget}
      innerStyle={innerStyle}
      panelStyle={panelStyle}
    >
      {children}
    </DialogFrame>
  );
}
