import { type KeyboardEvent, useId, useMemo, useRef, useState } from 'react';
import type { ShoppingListGroupMember } from '@stockbot/shared/types';
import { ProductPhoto } from '../inventory/ProductPhoto';
import { buildTripBuyViews, memberOnHand } from './tripBuyDifferentiator';
import '../inventory/shelf.css';
import './tripBuyPicker.css';
import { TRIP_BUY_SWAP_ERROR } from './tripBuyCopy';

export const SWAP_ERROR = TRIP_BUY_SWAP_ERROR;

export function TripBuyPicker({
  members,
  selectedItemId,
  disabled,
  busy,
  errorMessage,
  usualItemId,
  onSelect,
}: {
  members: ShoppingListGroupMember[];
  selectedItemId: string;
  disabled?: boolean;
  busy?: boolean;
  errorMessage?: string;
  /** The member the group rule would pick, when the caller knows it. */
  usualItemId?: string;
  onSelect: (itemId: string) => void;
}) {
  const groupId = useId();
  const legendId = `${groupId}-legend`;
  const errorId = `${groupId}-error`;
  const [failedImageUrlByItemId, setFailedImageUrlByItemId] = useState(
    () => new Map<string, string>(),
  );
  const views = useMemo(
    () => buildTripBuyViews(members, { failedImageUrlByItemId }),
    [members, failedImageUrlByItemId],
  );
  const optionRefs = useRef<Record<string, HTMLInputElement | null>>({});

  if (members.length <= 1) return null;

  const selectIfNeeded = (itemId: string) => {
    if (busy || disabled || itemId === selectedItemId) return;
    onSelect(itemId);
  };

  const moveFocus = (fromIndex: number, direction: 1 | -1) => {
    const nextIndex = fromIndex + direction;
    if (nextIndex < 0 || nextIndex >= members.length) return;
    const nextId = members[nextIndex]?.itemId;
    if (nextId) optionRefs.current[nextId]?.focus();
  };

  const onArrowKey = (event: KeyboardEvent<HTMLInputElement>, index: number) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      event.preventDefault();
      moveFocus(index, 1);
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      event.preventDefault();
      moveFocus(index, -1);
    }
  };

  return (
    <fieldset
      className="trip-buy-picker"
      aria-busy={busy || undefined}
      aria-labelledby={legendId}
      aria-describedby={errorMessage ? errorId : undefined}
      disabled={disabled}
    >
      <legend id={legendId} className="trip-buy-picker__legend">This trip, buy</legend>
      <div className="trip-buy-picker__list">
        {views.map((view, index) => {
          const inputId = `${groupId}-${view.itemId}`;
          const isSelected = view.itemId === selectedItemId;
          const member = members[index];
          const onHand = member === undefined ? undefined : memberOnHand(member);
          const showOnHand = onHand !== undefined && view.differentiatorField !== 'onHand';
          return (
            <label
              key={view.itemId}
              className="trip-buy-picker__option"
              data-testid="trip-buy-option"
              htmlFor={inputId}
              data-selected={isSelected || undefined}
            >
              <input
                ref={(node) => {
                  optionRefs.current[view.itemId] = node;
                }}
                id={inputId}
                type="radio"
                name={groupId}
                className="trip-buy-picker__radio"
                value={view.itemId}
                checked={isSelected}
                aria-label={view.accessibleName}
                onChange={() => selectIfNeeded(view.itemId)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    selectIfNeeded(view.itemId);
                    return;
                  }
                  onArrowKey(event, index);
                }}
              />
              <ProductPhoto
                src={view.imageUrl}
                name={view.displayName}
                decorative
                showSkeleton
                initialsFallback
                onImageFailed={() => {
                  const failedUrl = view.imageUrl?.trim();
                  if (!failedUrl) return;
                  setFailedImageUrlByItemId((current) => {
                    if (current.get(view.itemId) === failedUrl) return current;
                    const next = new Map(current);
                    next.set(view.itemId, failedUrl);
                    return next;
                  });
                }}
              />
              <span className="trip-buy-picker__copy">
                <span className="trip-buy-picker__name">
                  {view.displayName}
                </span>
                {view.differentiator !== undefined && (
                  <span
                    data-testid="trip-buy-diff"
                    className={
                      view.differentiatorField === 'onHand' && view.differentiator === '0 on hand'
                        ? 'trip-buy-picker__diff stock-note stock-note--out'
                        : 'trip-buy-picker__diff'
                    }
                  >
                    {view.differentiator}
                  </span>
                )}
                {showOnHand && (
                  <span className={onHand <= 0 ? 'trip-buy-picker__stock stock-note stock-note--out' : 'trip-buy-picker__stock'}>
                    {`${onHand} on hand`}
                  </span>
                )}
                {usualItemId === view.itemId && <span className="trip-buy-picker__usual">Usual</span>}
              </span>
            </label>
          );
        })}
      </div>
      {errorMessage !== undefined && errorMessage !== '' && (
        <p id={errorId} role="alert" className="trip-buy-picker__error">
          {errorMessage}
        </p>
      )}
    </fieldset>
  );
}