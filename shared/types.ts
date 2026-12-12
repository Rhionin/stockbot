// Shared TypeScript types mirroring the backend's camelCase JSON API shapes.
// Field-by-field verified against the Go domain structs and handler response
// types in internal/product, internal/scan, internal/inventory,
// internal/suggestion, internal/shopping, and internal/server.
import { NEEDS_ATTENTION_REASONS, type KrogerAppDisabled, type ScanListEntry } from './contract';

export type { KrogerAppDisabled };

export type NetDimension = 'mass' | 'volume';
export type NetSizeOrigin = 'off' | 'manual' | 'backfill';

export interface ContributionSettings {
  enabled: boolean;
  configured: boolean;
}

export type ContributionStatus =
  | 'disabled'
  | 'already_upstream'
  | 'not_configured'
  | 'submitted'
  | 'failed';

export interface ContributionReceipt {
  status: ContributionStatus;
  database?: ExternalSource;
  barcode?: string;
  detail?: string;
}

export interface ProductWriteResult extends Product {
  itemId?: string;
  contribution?: ContributionReceipt;
}

export interface ProductDetail extends Product {
  barcodes: string[];
}

export interface ProductWriteInput {
  name: string;
  brand?: string;
  size?: string;
  category: string;
  unitOfMeasure: string;
  contribute?: boolean;
  contributeTo?: ExternalSource;
  barcode?: string;
  createItem?: boolean;
  // Present only when the person changed the size. Null clears it.
  netAmount?: number | null;
  netUnit?: string | null;
  packCount?: number | null;
}

export interface ProductSearchHit {
  productId: string;
  itemId: string | null;
  name: string;
  brand?: string;
  size?: string;
  category?: string;
  onHand: number;
}

export interface StockOutItemResult {
  stockOutMoveId?: string;
  backfill?: {
    stockInMoveId: string;
    stockOutMoveId: string;
  };
}

// Generated from the Go structs by `go run ./cmd/tsgen`. Change the Go type,
// not these names.
import type {
  ExternalSource,
  LastSendReason,
  ItemInstance,
  Product,
  ProductSummary,
  ScanDirection,
  ShoppingListEntry,
} from './generated/api';
export type {
  AttentionGroup,
  ExternalSource,
  GroupGoalBlocker,
  GroupGoalTarget,
  GroupMember,
  GroupRule,
  GroupSuggestion,
  GroupUsage,
  LastSendReason,
  InventoryGroup,
  InventoryGroupMember,
  InventoryItem,
  Item,
  ItemInstance,
  ListLineCause,
  ListLineChange,
  ListLineEffect,
  NeedsAttention,
  NeedsAttentionFix,
  NeedsAttentionFixTarget,
  OffListGoal,
  OffListRow,
  OffListZeroForTrip,
  Product,
  ProductGroup,
  ProductSummary,
  ProvisionResultStatus,
  ReplenishmentMode,
  ScanDirection,
  ScanGroupHint,
  ScanStatus,
  ShoppingLineEdited,
  ShoppingListBasis,
  ShoppingListEntry,
  ShoppingListGroup,
  ShoppingListGroupMember,
  ShoppingListPlanBasis,
  ShoppingListStatusEntry,
  ShoppingListStatusResponse,
  ShoppingListStore,
  StoreDisabled,
  SuggestionMember,
} from './generated/api';

// Reserved control-barcode strings the backend classifies against, exposed via
// GET /api/scanner/config so the browser recognizes the exact same values.
// Matches scannerConfigResponse in internal/server/handler_scanner.go.
export interface ScannerConfig {
  stockInBarcode: string;
  stockOutBarcode: string;
  currentMode: ScanDirection;
  // True while the headless capture device is open. False when it is missing
  // or no listener is configured.
  connected: boolean;
}

// A barcode the server has accepted and is still looking up. Not a stored
// scan entry. The following scan event replaces it.
export interface ProcessingNotice {
  id: string;
  userId: string;
  barcode: string;
  direction: ScanDirection | null;
  scannedAt: string;
}

export interface ProcessingFailure {
  id: string;
  barcode: string;
  message: string;
}

// A scan list row is the contract shape, including optional onHand.
export type ScanEntry = ScanListEntry;

/** A manual stock-in: the new unit plus the history move to undo it. */
export type StockInResult = ItemInstance & { moveId?: string };

export type ExpiryStatus = 'ok' | 'near_expiry' | 'expired';

export type ItemInstanceWithStatus = ItemInstance & { expiryStatus: ExpiryStatus };

export interface HistoryPace {
  known: boolean;
  daysBetweenUses?: number;
  daysLeft?: number;
  daysLeftKnown: boolean;
  /** Uses seen since setup. A pace is known after `usesNeeded` of them. */
  usesSoFar?: number;
  usesNeeded?: number;
  /** When counting began; moves before it are starting stock and never count. */
  trackingSince?: string;
  /** How the pace was worked out: `windowCount` used over `windowDays` from `windowStart`. */
  windowStart?: string;
  windowDays?: number;
  windowCount?: number;
  sparkline: number[];
}

export type PaceReasonKind =
  | 'none' | 'opening' | 'dont_restock' | 'manual' | 'in_group' | 'fixed' | 'goal' | 'rate' | 'replace';

/** Why an item or group is, or is not, being bought. Matches supply.Reason. */
export interface PaceReason {
  kind: PaceReasonKind;
  buy: number;
  target?: number;
  /** What `months` lasts at the pace, before `target` rounds it up. */
  need?: number;
  onHand: number;
  months?: number;
  owed?: number;
  groupId?: string;
  note?: string;
}

export interface HistoryMove {
  id: string;
  itemId: string;
  direction: 'in' | 'out';
  quantity: number;
  at: string;
  source: 'scan' | 'manual' | 'backfill';
  productId: string;
  productName: string;
}

interface HistoryViewBase {
  id: string;
  name: string;
  detail?: string;
  onHand: number;
  pace: HistoryPace;
  /** Absent only from a server older than the unified pace. */
  reason?: PaceReason;
  moves: HistoryMove[];
}

export type HistoryView = HistoryViewBase & (
  | { kind: 'product'; productId: string; shelved: boolean }
  | { kind: 'group'; productId?: never; shelved?: never }
);

export interface LedgerMove {
  id: string;
  itemId: string;
  direction: 'in' | 'out';
  quantity: number;
  at: string;
  source: 'scan' | 'manual' | 'backfill';
  productId: string;
  productName: string;
  imageUrl?: string;
  groupId?: string;
  groupName?: string;
}

export interface HistoryLedger {
  moves: LedgerMove[];
  setupAt?: string;
}

export interface GroupPreview {
  productId: string;
  because: string;
  buy: number;
  explain: string;
}

export interface TargetQuantitySuggestion {
  itemId: string;
  suggestedQuantity: number;
  reasoning: string;
  consumptionEventCount: number;
  dataInsufficient: boolean;
}

export type ConnectionState = 'not_required' | 'connected' | 'reauth_required' | 'disconnected';

export interface ProviderCapabilities {
  auth: string;
  delivery: string;
  confirmation: string;
  mutation: string;
  identity: string;
}

// Matches ProviderInfo in internal/server/handler_providers.go.
export interface ProviderInfo {
  id: string;
  displayName: string;
  capabilities: ProviderCapabilities;
  connectionState: ConnectionState;
  credentialsConfigured: boolean;
  credentials?: ProviderCredentials;
}

// Non-secret view of a provider's application credentials. The client secret
// is never included.
export interface ProviderCredentials {
  clientId: string;
  redirectUri: string;
  modality: string;
  secretSet: boolean;
  source: 'saved' | 'environment' | 'none';
}

export type KrogerAppStatus =
  | 'not_set_up'
  | 'ready_to_connect'
  | 'connected'
  | 'needs_reconnect';

export type KrogerAppProductAccess = 'true' | 'false' | 'unknown';

export type KrogerAppTestCode =
  | 'wrong_keys'
  | 'redirect_mismatch'
  | 'kroger_unreachable'
  | 'no_product_access';

export interface KrogerApp {
  configured: boolean;
  clientIdLast4: string | null;
  redirectUri: string | null;
  modality: string | null;
  productAccess: KrogerAppProductAccess;
  status: KrogerAppStatus;
  canManage: boolean;
}

export type KrogerAppGetResponse = KrogerApp | KrogerAppDisabled;

export interface KrogerAppTest {
  ok: boolean;
  code?: KrogerAppTestCode;
}

export interface KrogerAppSaved extends KrogerApp {
  test: KrogerAppTest;
}

export interface HouseholdStore {
  id: string;
  name: string;
  linkedProvider: string | null;
}

export interface StoresListResponse {
  stores: HouseholdStore[];
  defaultStoreId: string | null;
  lookupsEnabled: boolean;
  canConnect: boolean;
}

export interface SupplySettings {
  months: number;
  opening: boolean;
  wipePhrase: string;
}

export interface SupplyOverride {
  windowMonths?: number;
  quantity?: number;
  clear?: boolean;
}

export type ListTakenOffReason =
  | 'on_hand_meets_par'
  | 'target_zero'
  | 'nothing_to_replace';

export type NeedsAttentionReason = (typeof NEEDS_ATTENTION_REASONS)[number];

export type NeedsAttentionFixCode =
  | 'connect_store'
  | 'edit_product'
  | 'resolve_unknown'
  | 'send_item'
  | 'send_group'
  | 'answer_miss'
  | 'edit_target'
  | 'restock_item'
  | 'restock_group'
  | 'none';

/** Canonical W3 list row (default GET `items[]`). */
export type ShoppingListEntryW3 = ShoppingListEntry;

export interface ProvisionEntryResult {
  entryId: string;
  itemId: string;
  name: string;
  quantity: number;
  outcome: 'confirmed' | 'failed' | 'unknown' | string;
  outcomeReason?: ProvisionResultReason | string;
  detail?: string;
}

// Subsets of the generated LastSendReason. Extract<> alone narrows silently when
// Go drops a reason, so this tuple fails to compile if a listed literal is no
// longer a LastSendReason.
export const provisionReasonLiterals = [
  'no_upc',
  'no_match',
  'unavailable',
  'api_error',
  'batch_rejected',
  'invalid_line',
  'reconnect_required',
  'request_incomplete',
  'no_per_item_result',
] as const satisfies readonly LastSendReason[];
export type ProvisionSkipReason = Extract<LastSendReason, 'no_upc' | 'no_match' | 'unavailable'>;
export type ProvisionFailReason = Extract<LastSendReason, 'api_error' | 'batch_rejected' | 'invalid_line'>;
/** Reasons for `failed` lines that were never confirmed (halt after auth or indeterminate batch). */
export type ProvisionHaltFailReason = Extract<LastSendReason, 'reconnect_required' | 'request_incomplete'>;
export type ProvisionFailedReason = ProvisionFailReason | ProvisionHaltFailReason;
export type ProvisionUnknownReason = Extract<LastSendReason, 'no_per_item_result' | 'request_incomplete'>;
export type ProvisionResultReason =
  | ProvisionSkipReason
  | ProvisionFailReason
  | ProvisionUnknownReason;


type ShoppingListExportResultEntryBase = {
  entryId: string;
  itemId: string;
  name: string;
  quantity: number;
  detail?: string;
};

/** Canonical per-line `results[]` row; reason must match status (see engine halt/reconnect paths). */
export type ShoppingListExportResultEntry =
  | (ShoppingListExportResultEntryBase & { status: 'added' | 'sent'; reason?: undefined })
  | (ShoppingListExportResultEntryBase & { status: 'skipped'; reason: ProvisionSkipReason })
  | (ShoppingListExportResultEntryBase & { status: 'failed'; reason: ProvisionFailedReason })
  | (ShoppingListExportResultEntryBase & { status: 'unknown'; reason?: ProvisionUnknownReason });

export interface ProvisionReport {
  provider: string;
  exported: number;
  reconnectRequired?: boolean;
  addedCount?: number;
  sentCount?: number;
  skippedCount?: number;
  failedCount?: number;
  unknownCount?: number;
  failedItems?: string[];
  unknownItems?: string[];
  entries?: ProvisionEntryResult[];
  results?: ShoppingListExportResultEntry[];
}

// Result of a three-tier product lookup (user override -> global DB -> external API).
// Matches LookupResult in internal/product/lookup.go.
export interface LookupResult {
  product: ProductSummary | null;
  source: string;
}

// Matches buildInfoResponse in internal/server/handler_build.go.
// commit is the full git SHA the image is tagged with, or "unknown".
// version is "dev" for a local build. committedAt, builtAt, and subject are
// omitted when the build was not stamped.
export interface BuildInfo {
  commit: string;
  committedAt?: string;
  builtAt?: string;
  version?: string;
  subject?: string;
}

// Matches batchCommitResponse in internal/server/handler_scan_batch_commit.go.
export type SuggestionKind = 'looks_alike' | 'from_scan' | 'from_old_plan';

export type GroupGoalKind = 'items' | 'months' | 'amount' | 'dont_restock';

export type GroupGoalStatus = 'ok' | 'size_missing' | 'units_mismatch';

export type GroupDefaultKind = 'months' | 'amount' | 'dont_restock';

export type GroupGoalBlockerReason = 'size_missing' | 'units_mismatch';

export type GroupGoalUnit = 'items' | 'months' | 'oz' | 'fl oz';

export interface InGroupErrorMembers {
  groupId: string;
  groupName: string;
}

/** `PUT /api/groups/{id}/target` body (§8.2). */
export interface GroupTarget {
  kind?: 'items' | 'months' | 'amount';
  value?: number;
  dontRestock?: boolean;
  clear?: boolean;
  expectedVersion?: string;
  /** Legacy transition bodies the server still accepts. */
  windowMonths?: number;
  quantity?: number;
  dimension?: NetDimension;
}

export interface PantryLinkSuggestion {
  itemId: string;
  productId: string;
  name: string;
  onHand: number;
}

export interface TargetConflictMember {
  productId: string;
  name: string;
  windowMonths?: number;
  quantity?: number;
  amount?: number;
  dimension?: NetDimension;
}
