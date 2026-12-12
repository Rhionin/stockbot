import { useEffect, useRef, useState } from 'react';
import { commitConflictBehavior } from '@stockbot/shared/contract';
import type { PantryLinkSuggestion, ProductSummary } from '@stockbot/shared/types';
import { lookupProduct } from '../../api/client';

interface RememberedOffer {
  code: string;
  offer: PantryLinkSuggestion[] | null;
  hideEmpty: boolean;
}

/**
 * The "Which item is this?" offer on a scan. A null offer hides it; an empty
 * list shows the search with or without the no-close-match line.
 */
export function useLinkOffer(commitCode: string) {
  const [localOffer, setLocalOffer] = useState<RememberedOffer | null>(null);
  const [excludedProductId, setExcludedProductId] = useState('');
  const [householdReload, setHouseholdReload] = useState(0);

  const remember = (offer: PantryLinkSuggestion[] | null, hideEmpty: boolean) => {
    setLocalOffer({ code: commitCode, offer, hideEmpty });
  };

  // A batch code with no local answer yet opens search. A later confirm on
  // this card replaces that with the response, keyed to the same code.
  const batchBehavior = commitCode === '' ? null : commitConflictBehavior(commitCode);
  const matchingOffer = localOffer !== null && localOffer.code === commitCode ? localOffer : null;
  const batchOpensSearch = matchingOffer === null
    && batchBehavior !== null
    && (batchBehavior.refreshSuggestions || batchBehavior.hideEmptyMatch);
  const offer = matchingOffer !== null ? matchingOffer.offer : (batchOpensSearch ? [] : null);
  const hideEmptyMatch = matchingOffer !== null ? matchingOffer.hideEmpty : batchOpensSearch;

  // The gone target is already in the suggestion list. Drop it locally and
  // reload the household list. The ranked list is a separate read.
  const dropGoneTarget = (productId: string) => {
    const current = matchingOffer?.offer ?? [];
    remember(current.filter((suggestion) => suggestion.productId !== productId), false);
    setExcludedProductId(productId);
    setHouseholdReload((reload) => reload + 1);
  };

  return { offer, hideEmptyMatch, remember, dropGoneTarget, excludedProductId, householdReload };
}

/**
 * The name field for adding a scanned barcode as a new item. It starts from
 * the scan's product name or a barcode lookup, and keeps anything typed.
 */
export function useNewItemName(defining: boolean, barcode: string, product: ProductSummary | undefined) {
  const [name, setName] = useState('');
  const nameEdited = useRef(false);
  const lookedUp = useRef<ProductSummary | null | undefined>(product);
  const productName = product?.name;

  useEffect(() => {
    if (!defining || nameEdited.current) return;
    if (productName) {
      // The scan already carries the lookup name. Keep anything the person typed.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setName(productName);
      return;
    }
    let active = true;
    void lookupProduct(barcode)
      .then((result) => {
        if (!active || nameEdited.current) return;
        lookedUp.current = result.product;
        const looked = result.product?.name.trim() ?? '';
        if (looked !== '') setName(looked);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [defining, barcode, productName]);

  const type = (text: string) => {
    nameEdited.current = true;
    setName(text);
  };

  return { name, type, lookedUp };
}
