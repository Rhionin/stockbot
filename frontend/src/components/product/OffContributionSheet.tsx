import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { Alert, Anchor, Button, Group, Modal, Stack, Text, TextInput } from '@stockbot/ui/primitives';
import type { ExternalSource } from '@stockbot/shared/types';
import { useHouseholdSession } from '../auth/householdSession';
import { DATABASE_NAMES } from './databaseNames';
import { productPageUrl, termsUrl } from './databaseSites';
import { getOffAccount, LOCAL_OFF_OWNER } from './offAccount';
import { offFailureText, saveOffFields, uploadOffPhoto } from './offClient';
import { OffCropView } from './OffCropView';
import { inspectOffPhoto, PhotoRefused, prepareOffPhoto, type PhotoEdit } from './offPhoto';

const SLOTS = [
  { slot: 'front', label: 'Front' },
  { slot: 'ingredients', label: 'Ingredients' },
  { slot: 'nutrition', label: 'Nutrition facts' },
] as const;

type Slot = (typeof SLOTS)[number]['slot'];
type PhotoState = 'ready' | 'sent' | 'failed';
interface Pending { slot: Slot; file: File; src: string; width: number; height: number }
interface Photo { blob: Blob; preview: string; state: PhotoState }

export interface OffContributionSheetProps {
  opened: boolean;
  onClose: () => void;
  barcode: string;
  database: ExternalSource;
  name: string;
  brand?: string;
  quantity?: string;
}

function PhotoSlot({ label, photo, error, onPick, onRemove }: {
  label: string;
  photo: Photo | undefined;
  error: string;
  onPick: (file: File) => void;
  onRemove: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <Stack gap="xs" webHook="off-photo-slot">
      <Text size="sm" fw={600}>{label}</Text>
      {photo && <img src={photo.preview} alt={`${label} photo`} style={{ maxWidth: 120, maxHeight: 120, objectFit: 'contain' }} />}
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        aria-label={`${label} photo file`}
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) onPick(file);
        }}
      />
      <Group gap="sm" wrap="wrap">
        <Button size="compact-sm" variant="default" style={{ minHeight: 44 }} aria-label={`${photo ? 'Replace' : 'Add photo'}: ${label}`} onPress={() => input.current?.click()}>
          {photo ? 'Replace' : 'Add photo'}
        </Button>
        {photo && (
          <Button size="compact-sm" variant="default" style={{ minHeight: 44 }} aria-label={`Remove: ${label}`} onPress={onRemove}>Remove</Button>
        )}
      </Group>
      {error !== '' && <Text size="sm" c="red" role="alert">{error}</Text>}
    </Stack>
  );
}

type PhotoMap = Partial<Record<Slot, Photo>>;
type ErrorMap = Partial<Record<Slot, string>>;

function refusalText(error: unknown): string {
  return error instanceof PhotoRefused ? error.text : offFailureText(error);
}

/**
 * Picking a file opens the crop view; accepting its edit turns the file into the slot's photo.
 * The crop preview's object URL lives in `pendingSrc` so every way out (Cancel, Use photo,
 * closing the sheet, unmount, a newer pick) revokes it. The newest pick wins, and Cancel,
 * closing or unmounting abandons a "Use photo" still in flight.
 */
function usePhotoPicker(setPhotos: Dispatch<SetStateAction<PhotoMap>>, setSlotErrors: Dispatch<SetStateAction<ErrorMap>>) {
  const [pending, setPending] = useState<Pending | null>(null);
  const [cropping, setCropping] = useState(false);
  const pendingSrc = useRef<string | null>(null);
  const pickGeneration = useRef(0);
  const acceptGeneration = useRef(0);

  const releasePreview = () => {
    if (pendingSrc.current !== null) URL.revokeObjectURL(pendingSrc.current);
    pendingSrc.current = null;
  };

  useEffect(() => () => {
    pickGeneration.current += 1;
    acceptGeneration.current += 1;
    if (pendingSrc.current !== null) URL.revokeObjectURL(pendingSrc.current);
    pendingSrc.current = null;
  }, []);

  const pick = async (slot: Slot, file: File) => {
    const request = ++pickGeneration.current;
    setSlotErrors((current) => ({ ...current, [slot]: '' }));
    try {
      const { width, height } = await inspectOffPhoto(file);
      if (request !== pickGeneration.current) return;
      releasePreview();
      const src = URL.createObjectURL(file);
      pendingSrc.current = src;
      setPending({ slot, file, width, height, src });
    } catch (error) {
      setSlotErrors((current) => ({ ...current, [slot]: refusalText(error) }));
    }
  };

  const closeCrop = () => {
    pickGeneration.current += 1;
    acceptGeneration.current += 1;
    releasePreview();
    setPending(null);
    setCropping(false);
  };

  const accept = async (edit: PhotoEdit) => {
    if (pending === null) return;
    const { slot, file } = pending;
    const request = ++acceptGeneration.current;
    const abandoned = () => request !== acceptGeneration.current;
    setCropping(true);
    try {
      const blob = await prepareOffPhoto(file, edit);
      if (abandoned()) return;
      setPhotos((current) => {
        const old = current[slot];
        if (old) URL.revokeObjectURL(old.preview);
        return { ...current, [slot]: { blob, preview: URL.createObjectURL(blob), state: 'ready' } };
      });
    } catch (error) {
      if (abandoned()) return;
      setSlotErrors((current) => ({ ...current, [slot]: refusalText(error) }));
    } finally {
      if (!abandoned()) closeCrop();
    }
  };

  return { pending, cropping, pick, closeCrop, accept };
}

function fieldValues(name: string, brand: string, quantity: string): Record<string, string> {
  const fields: Record<string, string> = {};
  if (name.trim() !== '') fields['product_name'] = name.trim();
  if (brand.trim() !== '') fields['brands'] = brand.trim();
  if (quantity.trim() !== '') fields['quantity'] = quantity.trim();
  return fields;
}

/** The "Add to Open Food Facts" sheet. Edits and photos go straight from this device to the database. */
export function OffContributionSheet({ opened, onClose, barcode, database, name: initialName, brand: initialBrand = '', quantity: initialQuantity = '' }: OffContributionSheetProps) {
  const { auth } = useHouseholdSession();
  const owner = auth?.user?.id ?? LOCAL_OFF_OWNER;
  const databaseName = DATABASE_NAMES[database];
  const [name, setName] = useState(initialName);
  const [brand, setBrand] = useState(initialBrand);
  const [quantity, setQuantity] = useState(initialQuantity);
  const [photos, setPhotos] = useState<Partial<Record<Slot, Photo>>>({});
  const [slotErrors, setSlotErrors] = useState<Partial<Record<Slot, string>>>({});
  const [sentFields, setSentFields] = useState<Record<string, string> | null>(null);
  const [progress, setProgress] = useState('');
  const [failure, setFailure] = useState('');
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState(false);
  const { pending, cropping, pick, closeCrop, accept } = usePhotoPicker(setPhotos, setSlotErrors);
  const latest = useRef(photos);
  useEffect(() => { latest.current = photos; }, [photos]);
  useEffect(() => () => {
    for (const photo of Object.values(latest.current)) URL.revokeObjectURL(photo.preview);
  }, []);

  const account = opened ? getOffAccount(owner) : null;
  const fields = fieldValues(name, brand, quantity);
  const hasFields = Object.keys(fields).length > 0;
  const hasPhotos = Object.keys(photos).length > 0;
  const anyFailed = Object.values(photos).some((photo) => photo.state === 'failed');
  const fieldsChanged = hasFields && (sentFields === null || JSON.stringify(sentFields) !== JSON.stringify(fields));
  const canSend = fieldsChanged || hasPhotos;

  const remove = (slot: Slot) => {
    setPhotos((current) => {
      const { [slot]: gone, ...rest } = current;
      if (gone) URL.revokeObjectURL(gone.preview);
      return rest;
    });
  };

  const send = async () => {
    if (account === null) return;
    setSending(true);
    setFailure('');
    try {
      if (fieldsChanged) {
        setProgress('Sending details…');
        try {
          await saveOffFields(account, barcode, fields, database);
          setSentFields(fields);
        } catch (error) {
          setFailure(offFailureText(error));
          return;
        }
      }
      const failed: string[] = [];
      for (const { slot, label } of SLOTS) {
        const photo = photos[slot];
        if (photo === undefined || photo.state === 'sent') continue;
        setProgress(`Sending ${label} photo…`);
        let state: PhotoState = 'sent';
        try {
          await uploadOffPhoto(account, barcode, slot, photo.blob, database);
        } catch (error) {
          state = 'failed';
          failed.push(label);
          setSlotErrors((current) => ({ ...current, [slot]: offFailureText(error) }));
        }
        setPhotos((current) => {
          const entry = current[slot];
          return entry ? { ...current, [slot]: { ...entry, state } } : current;
        });
      }
      if (failed.length > 0) setFailure(`Some photos didn't send: ${failed.join(', ')}.`);
      else setDone(true);
    } finally {
      setSending(false);
      setProgress('');
    }
  };

  return (
    <Modal opened={opened} onClose={() => { closeCrop(); onClose(); }} title={pending ? 'Crop photo' : `Add to ${databaseName}`} size="md">
      {account === null ? (
        <Stack gap="sm">
          <Text size="sm">Link your Open Food Facts account in Settings to add products from here.</Text>
          <div><Anchor to="/settings" size="sm">Open Settings</Anchor></div>
        </Stack>
      ) : done ? (
        <Stack gap="sm">
          <Text role="status" fw={600}>{`Added to ${databaseName}. Thanks!`}</Text>
          <div><Anchor href={productPageUrl(database, barcode)} external size="sm">{`View on ${databaseName} ↗`}</Anchor></div>
        </Stack>
      ) : pending ? (
        <OffCropView src={pending.src} width={pending.width} height={pending.height} busy={cropping} onUse={(edit) => { void accept(edit); }} onCancel={closeCrop} />
      ) : (
        <Stack gap="md">
          <TextInput label="Product name" value={name} onChangeText={setName} />
          <TextInput label="Brand" value={brand} onChangeText={setBrand} />
          <TextInput label="Quantity" value={quantity} onChangeText={setQuantity} />
          {SLOTS.map(({ slot, label }) => (
            <PhotoSlot
              key={slot}
              label={label}
              photo={photos[slot]}
              error={slotErrors[slot] ?? ''}
              onPick={(file) => { void pick(slot, file); }}
              onRemove={() => remove(slot)}
            />
          ))}
          <Text size="xs" c="dimmed">
            {`By sending, you agree to publish this under ${databaseName}'s `}
            <Anchor href={termsUrl(database)} external size="xs" style={{ textDecorationLine: 'underline' }}>open licence</Anchor>
            {' (ODbL for data, CC BY-SA for photos).'}
          </Text>
          {failure !== '' && <Alert color="red" variant="light" role="alert">{failure}</Alert>}
          {progress !== '' && <Text size="sm" role="status">{progress}</Text>}
          <div>
            <Button style={{ minHeight: 44 }} loading={sending} disabled={!canSend} onPress={() => { void send(); }}>
              {sending ? 'Sending…' : anyFailed || (sentFields !== null && hasPhotos) ? 'Retry' : `Send to ${databaseName}`}
            </Button>
          </div>
        </Stack>
      )}
    </Modal>
  );
}
