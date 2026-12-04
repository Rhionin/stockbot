import type { CSSProperties } from 'react';
import { DialogFrame } from './dialogFrame.web';
import { MODAL_WIDTH, type ModalProps } from './modalSizes';

export type { ModalProps } from './modalSizes';

/** Mantine's Modal for the web: a centered dialog over a dimmed page. Native twin: Modal.tsx. */
export function Modal({
  opened,
  onClose,
  title,
  size = 'md',
  children,
  withCloseButton = true,
  closeLabel = 'Close',
  closeWebHook,
  titleWebHook,
  closeOnClickOutside = true,
  closeOnEscape = true,
  centered = false,
  fullScreen = false,
  bodyWebHook,
  webHook,
  testID,
  portalTarget,
}: ModalProps) {
  const innerStyle: CSSProperties = fullScreen
    ? { justifyContent: 'center', alignItems: 'flex-start', padding: 0 }
    : { justifyContent: 'center', alignItems: centered ? 'center' : 'flex-start', paddingBlock: '5dvh', paddingInline: '5vw' };
  const panelStyle: CSSProperties = fullScreen
    ? { flex: '0 0 100%', height: '100dvh', maxHeight: '100dvh', borderRadius: 0 }
    : {
      flex: `0 0 calc(${MODAL_WIDTH[size] / 16}rem * var(--mantine-scale))`,
      maxHeight: 'calc(100dvh - 5dvh * 2)',
      borderRadius: 'var(--mantine-radius-default)',
    };
  return (
    <DialogFrame
      kind="modal"
      opened={opened}
      onClose={onClose}
      title={title}
      withCloseButton={withCloseButton}
      closeLabel={closeLabel}
      closeWebHook={closeWebHook}
      titleWebHook={titleWebHook}
      closeOnClickOutside={closeOnClickOutside}
      closeOnEscape={closeOnEscape}
      webHook={webHook}
      bodyWebHook={bodyWebHook}
      testID={testID}
      portalTarget={portalTarget}
      innerStyle={innerStyle}
      panelStyle={panelStyle}
      fullScreen={fullScreen}
    >
      {children}
    </DialogFrame>
  );
}
