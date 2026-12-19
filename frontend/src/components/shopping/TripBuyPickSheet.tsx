import { useEffect, useState } from 'react';
import { Drawer, Modal } from '@stockbot/ui/primitives';
import type { ShoppingListGroupMember } from '@stockbot/shared/types';
import { TripBuyPicker } from './TripBuyPicker';

const PHONE_QUERY = '(max-width: 47.99em)';

const matchesPhone = () => typeof window.matchMedia === 'function' && window.matchMedia(PHONE_QUERY).matches;

/** A bottom sheet on phones and a small dialog on desktop, asking which member to buy this trip. */
export function TripBuyPickSheet({
  groupName,
  members,
  selectedItemId,
  busy,
  errorMessage,
  usualItemId,
  opened,
  onClose,
  onSelect,
}: {
  groupName: string;
  members: ShoppingListGroupMember[];
  selectedItemId: string;
  busy?: boolean;
  errorMessage?: string;
  usualItemId?: string;
  opened: boolean;
  onClose: () => void;
  onSelect: (itemId: string) => void;
}) {
  const [phone, setPhone] = useState(matchesPhone);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined;
    const media = window.matchMedia(PHONE_QUERY);
    const update = () => setPhone(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  const title = `Which ${groupName.toLowerCase()} this time?`;
  const body = (
    <TripBuyPicker
      members={members}
      selectedItemId={selectedItemId}
      busy={busy}
      errorMessage={errorMessage}
      usualItemId={usualItemId}
      onSelect={(itemId) => {
        onSelect(itemId);
        onClose();
      }}
    />
  );
  if (phone) {
    return <Drawer opened={opened} onClose={onClose} title={title} position="bottom" size="lg">{body}</Drawer>;
  }
  return <Modal opened={opened} onClose={onClose} title={title} size="sm" centered>{body}</Modal>;
}
