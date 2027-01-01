import { describe, expect, it } from 'vitest';
import { attentionGroupHeading, attentionGroupTitle } from './listCopy';

const kroger = { store: 'Kroger', storePossessive: "Kroger's" };
const unknown = { store: 'your store', storePossessive: "your store's" };

describe('attentionGroupHeading', () => {
  it.each([
    ['no_barcode', undefined, 'No barcode'],
    ['no_store_match', undefined, 'Not found at Kroger'],
    ['send_failed', 'reconnect_required', 'Reconnect Kroger to send'],
    ['send_failed', 'store_sign_in', 'Reconnect Kroger to send'],
    ['send_failed', 'request_incomplete', 'Send again to finish'],
    ['send_failed', 'unavailable', 'Not available at Kroger'],
    ['send_failed', 'batch_rejected', "Kroger didn't accept"],
    ['send_failed', 'invalid_line', "Kroger didn't accept"],
    ['send_failed', 'api_error', "Didn't send"],
    ['send_failed', undefined, "Didn't send"],
    ['not_planned', undefined, 'No product picked'],
    ['something_else', undefined, 'Needs a look'],
  ])('%s / %s reads %s', (reason, detail, expected) => {
    expect(attentionGroupHeading(reason, detail, kroger)).toBe(expected);
  });

  it('falls back to "your store" when no store is named', () => {
    expect(attentionGroupHeading('no_store_match', undefined, unknown)).toBe('Not found at your store');
    expect(attentionGroupHeading('send_failed', 'reconnect_required', unknown)).toBe('Reconnect your store to send');
  });

  it('appends the count', () => {
    expect(attentionGroupTitle('No barcode', 2)).toBe('No barcode (2)');
  });
});
