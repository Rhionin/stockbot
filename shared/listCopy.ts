import { krogerAppCopy, type StoreNameContext } from './krogerAppCopy';
import { provisionCartTarget, provisionReasonText } from './provisionExportUX';

/** Copy for the shopping list's Needs attention section (#689). Reuse existing shared strings; add new ones here. */

const UNKNOWN_STORE = 'your store';

/** "Kroger" or, when no store is named, "store" so "your {store} account" never reads "your your store account". */
function storeWord(ctx: StoreNameContext): string {
  return ctx.store === UNKNOWN_STORE ? 'store' : ctx.store;
}

// approved (UX flow)
export function needsAttentionHeading(n: number): string {
  return `Needs attention (${n})`;
}

export type ConnectionKind = 'connect' | 'reconnect';

// approved (quoted in the #689 Architect ruling); the singular is approved (CJ, 2026-12-12)
export function connectionGroupHeading(n: number, kind: ConnectionKind, ctx: StoreNameContext): string {
  const subject = n === 1 ? "1 item can't" : `${n} items can't`;
  const state = kind === 'connect' ? 'connected' : 'reconnected';
  return `${subject} be sent until your ${storeWord(ctx)} account is ${state}.`;
}

// approved (quoted in docs/design/api-contract.md, heading suffix)
export function stuckGroupSuffix(k: number): string {
  return ` · ${k} still not fixed after your last shopping trip.`;
}

/** A heading's own closing period gives way to the suffix, which brings its own. */
export function withStuckSuffix(text: string, k: number): string {
  return text.replace(/\.$/, '') + stuckGroupSuffix(k);
}

// approved (UX flow)
export const STUCK_ROW_LABEL = 'Still needs attention after your last shopping trip';

// approved (owner action); the store-less "Connect your store" is drafted, needs CJ approval
export function connectButtonLabel(ctx: StoreNameContext): string {
  return ctx.store === UNKNOWN_STORE ? 'Connect your store' : `Connect ${ctx.store}`;
}

// approved (owner action); the store-less form is drafted, needs CJ approval
export function connectButtonAria(ctx: StoreNameContext): string {
  return `Connect your ${storeWord(ctx)} account`;
}

// approved (existing krogerAppCopy.rowReconnect)
export function reconnectButtonLabel(ctx: StoreNameContext): string {
  return ctx.store === UNKNOWN_STORE
    ? krogerAppCopy.rowReconnectFallback
    : krogerAppCopy.rowReconnect.replaceAll('{store}', ctx.store);
}

// approved (per the #689 Architect ruling)
export function askAdminReconnect(ctx: StoreNameContext): string {
  return `Ask a household admin to reconnect your ${storeWord(ctx)} account.`;
}

// approved (#570 section 4b)
export function sendUnsureSentence(ctx: StoreNameContext): string {
  return `Might not have reached ${provisionCartTarget(ctx.store)}. Check your cart.`;
}

// approved (existing sentence in ProvisionResultPanel, provisionItemReasonLine)
function reconnectToSendSentence(ctx: StoreNameContext): string {
  return `Reconnect ${ctx.store} to send this`;
}

/** Sentence for a failed send, keyed by the wire detail code; an unknown or missing code gets the generic one. */
export function sendFailedSentence(ctx: StoreNameContext, detail: string | undefined): string {
  if (detail === 'reconnect_required' || detail === 'store_sign_in') return reconnectToSendSentence(ctx);
  // "not accepted" row of the stored-to-wire table
  const code = detail === 'invalid_line' ? 'batch_rejected' : detail;
  return provisionReasonText(ctx.store, code);
}

export function noBarcodeSentence(ctx: StoreNameContext): string {
  return provisionReasonText(ctx.store, 'no_upc');
}

export function noStoreMatchSentence(ctx: StoreNameContext): string {
  return provisionReasonText(ctx.store, 'no_match');
}

// drafted, needs CJ approval
export const NOT_PLANNED_SENTENCE = "This group can't pick a product to buy.";

// approved (CJ, 2026-12-12) (N1)
export const UNNAMED_PRODUCT_NAME = 'A product with no name';

// approved (CJ, 2026-12-12)
export const UNKNOWN_REASON_SENTENCE = 'This item needs a look before it can be sent.';

// approved (CJ, 2026-12-12)
export function storeDisabledNotice(ctx: StoreNameContext): string {
  return `Sending to ${ctx.store} is turned off for now. Connect and Reconnect are hidden.`;
}
