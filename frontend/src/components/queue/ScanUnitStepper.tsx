import type { RefObject } from 'react';
import { NumberInput, type TextInputHandle } from '@stockbot/ui/primitives';
import { isValidUnitCount } from './queueUtils';
import type { UnitCountEditor } from './useUnitCountEditor';

export const ScanUnitStepper = ({ editor, inputRef }: { editor: UnitCountEditor; inputRef: RefObject<TextInputHandle | null> }) => (
  <div className="scan-entry-stepper">
    <button
      type="button"
      className="scan-entry-stepper-btn"
      aria-label="Decrease unit count"
      disabled={!isValidUnitCount(editor.draft) || editor.draft <= 1}
      onClick={() => editor.adjust(-1)}
    >
      <span aria-hidden="true">−</span>
    </button>
    <NumberInput
      ref={inputRef}
      webHook="scan-entry-stepper-value"
      inputWebHook="scan-entry-stepper-input"
      hideControls
      clampBehavior="none"
      min={1}
      step={1}
      allowDecimal={false}
      inputMode="numeric"
      value={editor.draft}
      onChange={editor.onChange}
      onBlur={editor.onBlur}
      onKeyDown={editor.onKeyDown}
      aria-label="Unit count"
    />
    <button
      type="button"
      className="scan-entry-stepper-btn"
      aria-label="Increase unit count"
      onClick={() => editor.adjust(1)}
    >
      <span aria-hidden="true">+</span>
    </button>
  </div>
);
