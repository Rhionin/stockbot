import type { RefObject } from 'react';
import { TextInput, type TextInputHandle } from '@stockbot/ui/primitives';
import { formatExpiryDate } from './queueUtils';
import type { ExpiryEditor } from './useExpiryEditor';

export const ScanExpirySlot = ({ editor, inputRef }: { editor: ExpiryEditor; inputRef: RefObject<TextInputHandle | null> }) => (
  <div className="scan-entry-expiry-slot">
    {editor.open ? (
      <div className="scan-entry-expiry-editor">
        <TextInput
          ref={inputRef}
          webHook="scan-entry-expiry"
          size="xs"
          type="date"
          placeholder="mm/dd/yyyy"
          value={editor.draft}
          onChangeText={editor.setDraft}
          onBlur={editor.onBlur}
          aria-label="Expiration date"
        />
        <button
          type="button"
          className="scan-entry-expiry-action"
          aria-label="Cancel expiration"
          onMouseDown={(event) => event.preventDefault()}
          onClick={editor.closeEditor}
        >
          Cancel
        </button>
      </div>
    ) : editor.committed !== '' ? (
      <div className="scan-entry-expiry-summary">
        <span>Expires {formatExpiryDate(`${editor.committed}T00:00:00.000Z`)}</span>
        <button type="button" className="scan-entry-expiry-action" aria-label="Change expiration" onClick={editor.openEditor}>
          Change
        </button>
        <button type="button" className="scan-entry-expiry-action" aria-label="Clear expiration" onClick={() => void editor.clear()}>
          Clear
        </button>
      </div>
    ) : (
      <button type="button" className="scan-entry-add-expiry" onClick={editor.openEditor}>
        Add expiration
      </button>
    )}
  </div>
);
