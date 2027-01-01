import { krogerAppCopy, type StoreNameContext } from './krogerAppCopy';
import { provisionCartTarget, provisionReasonText, provisionStoreLabelSentence } from './provisionExportUX';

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

// approved (owner action); store-less label approved by CJ on 2026-12-12
export function connectButtonLabel(ctx: StoreNameContext): string {
  return ctx.store === UNKNOWN_STORE ? 'Connect your store' : `Connect ${ctx.store}`;
}

// approved (owner action); store-less accessible label approved by CJ on 2026-12-12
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

/**
 * Short heading for one reason group inside Needs attention; the section shows it with the
 * row count ("No barcode (2)") in place of repeating a per-item sentence (CJ, 2027-01-01:
 * "Grouping things reduces redundant error messaging"). Connection groups keep
 * connectionGroupHeading.
 */
export function attentionGroupHeading(reason: string, detail: string | undefined, ctx: StoreNameContext): string {
  const store = ctx.store === UNKNOWN_STORE ? 'your store' : ctx.store;
  switch (reason) {
    case 'no_barcode':
      return 'No barcode';
    case 'no_store_match':
      return `Not found at ${store}`;
    case 'send_unsure':
      return `Check ${provisionCartTarget(ctx.store)}`;
    case 'send_failed':
      if (detail === 'reconnect_required' || detail === 'store_sign_in') return `Reconnect ${store} to send`;
      if (detail === 'request_incomplete') return 'Send again to finish';
      if (detail === 'unavailable') return `Not available at ${store}`;
      if (detail === 'batch_rejected' || detail === 'invalid_line') return `${provisionStoreLabelSentence(ctx.store)} didn't accept`;
      return "Didn't send";
    case 'not_planned':
      return 'No product picked';
    default:
      return 'Needs a look';
  }
}

/** "No barcode (2)": a reason group's heading with its row count. */
export function attentionGroupTitle(heading: string, n: number): string {
  return `${heading} (${n})`;
}

// approved (CJ, 2026-12-12)
export const NOT_PLANNED_SENTENCE = "This group can't pick a product to buy.";

// approved (CJ, 2026-12-12) (N1)
export const UNNAMED_PRODUCT_NAME = 'A product with no name';

// approved (CJ, 2026-12-12)
export const UNKNOWN_REASON_SENTENCE = 'This item needs a look before it can be sent.';

// approved (CJ, 2026-12-12)
export function storeDisabledNotice(ctx: StoreNameContext): string {
  return `Sending to ${ctx.store} is turned off for now. Connect and Reconnect are hidden.`;
}
