import { useState } from 'react';
import { Button, TextInput } from '@stockbot/ui/primitives';
import { ADD_AS_A_NEW_ITEM, NO_CLOSE_MATCH } from '@stockbot/shared/contract';
import type { PantryLinkSuggestion } from '@stockbot/shared/types';
import { stockState } from '../../stockState';
import { LinkProductSearch } from './LinkProductSearch';

const LINK_OFFER_HEADING = 'Which item is this?';
const NEW_ITEM_HEADING = 'New item';
const ALREADY_HAVE_ITEM = "It's an item I already have";
const HIDE_LINK_OPTIONS = 'Hide';

export interface ScanLinkOfferProps {
  entryId: string;
  suggestions: PantryLinkSuggestion[];
  hideEmptyMatch: boolean;
  busy: boolean;
  householdReload: number;
  excludedProductId: string;
  userId?: string;
  /** Shows the new-item name field; stock-outs only. */
  canAddNew: boolean;
  newItemName: string;
  onNewItemNameChange: (text: string) => void;
  onLink: (productId: string, name: string) => void;
  onAddNew: () => void;
  onDismiss: () => void;
}

export const ScanLinkOffer = ({
  entryId,
  suggestions,
  hideEmptyMatch,
  busy,
  householdReload,
  excludedProductId,
  userId,
  canAddNew,
  newItemName,
  onNewItemNameChange,
  onLink,
  onAddNew,
  onDismiss,
}: ScanLinkOfferProps) => {
  const [linkOpen, setLinkOpen] = useState(false);
  const nameBlank = newItemName.trim() === '';
  const showLinks = !canAddNew || linkOpen;

  return (
    <div className="scan-link-offer" role="region" aria-labelledby={`link-offer-${entryId}`}>
      <p id={`link-offer-${entryId}`} className="scan-link-offer-title">
        {canAddNew ? NEW_ITEM_HEADING : LINK_OFFER_HEADING}
      </p>
      {canAddNew && (
        <div className="scan-link-new">
          <TextInput
            label="Product name"
            value={newItemName}
            disabled={busy}
            autoFocus
            enterKeyHint="done"
            onChangeText={onNewItemNameChange}
            onKeyDown={(key, preventDefault) => {
              if (key !== 'Enter') return;
              preventDefault();
              if (!nameBlank && !busy) onAddNew();
            }}
          />
          <div className="scan-link-new-actions">
            <Button fullWidth disabled={nameBlank} loading={busy} onPress={onAddNew}>
              {ADD_AS_A_NEW_ITEM}
            </Button>
            <Button variant="default" onPress={onDismiss}>
              Dismiss
            </Button>
          </div>
          <Button
            size="compact-sm"
            variant="subtle"
            aria-expanded={linkOpen}
            onPress={() => setLinkOpen((open) => !open)}
          >
            {linkOpen ? HIDE_LINK_OPTIONS : ALREADY_HAVE_ITEM}
          </Button>
        </div>
      )}
      {showLinks && (
        <>
          {suggestions.length === 0 && !hideEmptyMatch ? (
            <p className="scan-link-offer-copy">{NO_CLOSE_MATCH}</p>
          ) : suggestions.length === 0 ? null : (
            <ul className="scan-link-offer-list">
              {suggestions.map((suggestion) => (
                <li key={suggestion.itemId} className="scan-link-offer-row">
                  <span className="scan-link-offer-name">{suggestion.name}</span>
                  <span className={`stock-note stock-note--${stockState(suggestion.onHand)}`}>
                    {suggestion.onHand} in stock
                  </span>
                  <Button
                    size="compact-xs"
                    loading={busy}
                    aria-label={`Link ${suggestion.name}`}
                    onPress={() => onLink(suggestion.productId, suggestion.name)}
                  >
                    Link
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <LinkProductSearch
            busy={busy}
            reloadKey={householdReload}
            excludeProductId={excludedProductId}
            userId={userId}
            onPick={onLink}
          />
        </>
      )}
      {!canAddNew && (
        <div className="scan-link-offer-actions">
          <Button size="compact-xs" variant="default" onPress={onDismiss}>
            Dismiss
          </Button>
        </div>
      )}
    </div>
  );
};
