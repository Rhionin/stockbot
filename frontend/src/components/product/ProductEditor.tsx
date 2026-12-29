import { useEffect, useState } from 'react';
import { Alert, Button, Skeleton, Stack, TextInput } from '@stockbot/ui/primitives';
import { getProduct, updateProduct } from '../../api/client';
import type { ProductDetail, ProductWriteInput } from '@stockbot/shared/types';
import { GroupedProductSettings } from '../groups/GroupedProductSettings';
import { groupedGoalFromProductGroup, type GroupedGoalSource } from '../groups/groupedProductGoal';
import { ContributeFields, type ContributeChoice } from './ContributeFields';
import { NoBarcodeToggle } from './NoBarcodeToggle';
import { NetSizeFields } from './NetSizeFields';
import { emptyNetSizeDraft, sizeWrite, type NetSizeDraft } from './netSize';
import { showShareNotice } from './shareNotice';
import { SupplyOverride } from './SupplyOverride';
import { inlineFailure } from '@stockbot/shared/contract';

export interface ProductEditorProps {
  productId: string;
  onSaved: () => void;
  group?: GroupedGoalSource | null;
}

const emptyChoice: ContributeChoice = {
  contribute: false,
  contributeTo: 'openfoodfacts',
};

const ProductEditorLoading = () => (
  <Stack gap="xs" role="status" aria-label="Loading product">
    <Skeleton height={56} />
    <Skeleton height={56} />
    <Skeleton height={56} />
    <Skeleton height={32} />
  </Stack>
);

const LoadFailure = ({ message, onRetry }: { message: string; onRetry: () => void }) => (
  <Stack gap="xs">
    {message !== '' && (
      <Alert color="red" py="xs">
        {message}
      </Alert>
    )}
    <Button size="xs" variant="light" onPress={onRetry}>
      Try again
    </Button>
  </Stack>
);

const ProductSupply = ({ productId, group }: { productId: string; group: GroupedGoalSource | null }) => {
  const [supplyOpen, setSupplyOpen] = useState(false);
  if (group) return <GroupedProductSettings ctx={groupedGoalFromProductGroup(group)} />;
  return (
    <details onToggle={(event) => setSupplyOpen(event.currentTarget.open)}>
      <summary>Supply</summary>
      {supplyOpen && <SupplyOverride productId={productId} />}
    </details>
  );
};

interface WriteInputParts {
  name: string;
  category: string;
  size: NetSizeDraft;
  touched: { size: boolean; pack: boolean };
  noBarcode: boolean | null;
  share: ContributeChoice;
  barcode: string;
}

const buildWriteInput = (parts: WriteInputParts): ProductWriteInput => {
  const input: ProductWriteInput = {
    name: parts.name,
    category: parts.category,
    ...sizeWrite(parts.size, parts.touched),
  };
  if (parts.noBarcode !== null) input.noBarcode = parts.noBarcode;
  if (parts.share.contribute) {
    input.contribute = true;
    input.contributeTo = parts.share.contributeTo;
    input.barcode = parts.barcode;
  }
  return input;
};

export const ProductEditor = ({ productId, onSaved, group = null }: ProductEditorProps) => {
  const [open, setOpen] = useState(false);
  const [product, setProduct] = useState<ProductDetail | null>(null);
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [size, setSize] = useState<NetSizeDraft>(emptyNetSizeDraft);
  const [sizeTouched, setSizeTouched] = useState(false);
  const [packTouched, setPackTouched] = useState(false);
  const [barcode, setBarcode] = useState('');
  const [noBarcodeEdit, setNoBarcodeEdit] = useState<boolean | null>(null);
  const [share, setShare] = useState<ContributeChoice>(emptyChoice);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [loadError, setLoadError] = useState('');
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void getProduct(productId)
      .then((loaded) => {
        if (!active) return;
        setProduct(loaded);
        setName(loaded.name);
        setCategory(loaded.category);
        setSize({
          amount: loaded.netAmount === undefined ? '' : String(loaded.netAmount),
          unit: loaded.netUnit ?? '',
          packageWord: loaded.unitOfMeasure,
          packCount: loaded.packCount === undefined ? '' : String(loaded.packCount),
        });
        setSizeTouched(false);
        setPackTouched(false);
        setBarcode(loaded.barcodes[0] ?? '');
        setNoBarcodeEdit(null);
        setLoadState('ready');
      })
      .catch((requestError: unknown) => {
        if (active) {
          setLoadError(inlineFailure(requestError, 'Unable to load product.') ?? '');
          setLoadState('failed');
        }
      });
    return () => {
      active = false;
    };
  }, [open, productId, reloads]);

  if (!open) {
    return (
      <Button size="xs" variant="light" onPress={() => {
          setLoadState('loading');
          setOpen(true);
        }}>
        Edit product
      </Button>
    );
  }

  const retry = () => {
    setLoadState('loading');
    setLoadError('');
    setReloads((count) => count + 1);
  };

  if (loadState === 'loading') return <ProductEditorLoading />;

  if (loadState === 'failed') {
    return (
      <LoadFailure message={loadError} onRetry={retry} />
    );
  }

  const upstream = product?.source === 'external' || Boolean(product?.externalSource);

  const save = async () => {
    if (name.trim() === '') return;
    setSaving(true);
    setError('');
    const input = buildWriteInput({
      name: name.trim(),
      category,
      size,
      touched: { size: sizeTouched, pack: packTouched },
      noBarcode: noBarcodeEdit,
      share,
      barcode: barcode.trim(),
    });
    try {
      const saved = await updateProduct(productId, input);
      showShareNotice(saved);
      onSaved();
      setOpen(false);
    } catch (requestError) {
      setError(inlineFailure(requestError, 'Unable to save product.') ?? '');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Stack gap="xs">
      <TextInput
        label="Product name"
        required
        value={name}
        onChangeText={(text) => {
          setName(text);
        }}
      />
      <TextInput
        label="Category"
        value={category}
        onChangeText={(text) => {
          setCategory(text);
        }}
      />
      <NetSizeFields
        draft={size}
        onChange={(next) => {
          if (next.amount !== size.amount || next.unit !== size.unit) setSizeTouched(true);
          if (next.packCount !== size.packCount) setPackTouched(true);
          setSize(next);
        }}
      />
      <ProductSupply productId={productId} group={group} />
      <NoBarcodeToggle
        checked={noBarcodeEdit ?? product?.noBarcode === true}
        onChange={setNoBarcodeEdit}
      />
      <ContributeFields allowProductOptIn={!upstream} onChange={setShare} />
      {share.contribute && (
        <TextInput
          label="Barcode"
          description="Digits printed on the package. Required only when contributing this product."
          value={barcode}
          onChangeText={(text) => {
            setBarcode(text);
          }}
        />
      )}
      <Button size="xs" disabled={name.trim() === ''} loading={saving} onPress={() => void save()}>
        Save product
      </Button>
      {error !== '' && (
        <Alert color="red" py="xs">
          {error}
        </Alert>
      )}
    </Stack>
  );
};
