import { describe, expect, it } from 'vitest';
import {
  alertTarget,
  bridgeScript,
  parseReply,
  parseRequest,
  replyScript,
  responseUrl,
  SHELL_EVENT,
  trustedPage,
} from './androidBridge';

const APP = 'https://stockbot.rhionin.com';

describe('where a tapped notification takes the app', () => {
  it('opens the scan tab a scan alert names', () => {
    expect(alertTarget('/?scanAlert=stock_in', APP)).toBe('https://stockbot.rhionin.com/?scanAlert=stock_in');
    expect(alertTarget('https://stockbot.rhionin.com/?scanAlert=stock_out', APP)).toBe(
      'https://stockbot.rhionin.com/?scanAlert=stock_out',
    );
  });

  it.each([
    ['another site', 'https://evil.example/'],
    ['a protocol-relative address', '//evil.example/'],
    ['a lookalike host', 'https://stockbot.rhionin.com.evil.example/'],
    ['a script', 'javascript:alert(1)'],
    ['nothing', ''],
    ['a non-string', 42],
  ])('does not follow %s', (_label, url) => {
    expect(alertTarget(url, APP)).toBeNull();
  });

  it('reads the address from a notification tapped while the app was running', () => {
    const tapped = { notification: { request: { content: { data: { url: '/?scanAlert=stock_in' } } } } };
    expect(alertTarget(responseUrl(tapped), APP)).toBe('https://stockbot.rhionin.com/?scanAlert=stock_in');
  });

  it('reads the address from a notification that launched the app', () => {
    const launched = {
      notification: { request: { content: { data: {} }, trigger: { remoteMessage: { data: { url: '/?scanAlert=stock_out' } } } } },
    };
    expect(alertTarget(responseUrl(launched), APP)).toBe('https://stockbot.rhionin.com/?scanAlert=stock_out');
  });

  it('opens the app as usual when a notification carries no address', () => {
    expect(responseUrl({ notification: { request: { content: { data: {} } } } })).toBeUndefined();
    expect(responseUrl(null)).toBeUndefined();
    expect(alertTarget(responseUrl({}), APP)).toBeNull();
  });
});

describe('who the app answers', () => {
  it('trusts the Stockbot site and no other origin', () => {
    expect(trustedPage('https://stockbot.rhionin.com/settings', APP)).toBe(true);
    expect(trustedPage('https://stockbot.rhionin.com.evil.example/', APP)).toBe(false);
    expect(trustedPage('http://stockbot.rhionin.com/', APP)).toBe(false);
    expect(trustedPage('not a url', APP)).toBe(false);
  });

  it('acts only on the three requests', () => {
    expect(parseRequest('{"type":"push.enable"}')).toBe('push.enable');
    expect(parseRequest('{"type":"push.disable"}')).toBe('push.disable');
    expect(parseRequest('{"type":"push.status"}')).toBe('push.status');
    expect(parseRequest('{"type":"push.delete-everything"}')).toBeNull();
    expect(parseRequest('{"kind":"push.enable"}')).toBeNull();
    expect(parseRequest('push.enable')).toBeNull();
    expect(parseRequest('[]')).toBeNull();
  });
});

describe('what the page accepts back', () => {
  it('takes well-formed replies', () => {
    expect(parseReply({ type: 'push.token', token: 'abc' })).toEqual({ type: 'push.token', token: 'abc' });
    expect(parseReply({ type: 'push.token-changed', token: 'abc' })).toEqual({ type: 'push.token-changed', token: 'abc' });
    expect(parseReply({ type: 'push.error', reason: 'denied' })).toEqual({ type: 'push.error', reason: 'denied' });
    expect(parseReply({ type: 'push.permission', value: 'granted' })).toEqual({ type: 'push.permission', value: 'granted' });
  });

  it.each([
    ['an empty token', { type: 'push.token', token: '' }],
    ['an unknown reason', { type: 'push.error', reason: 'because' }],
    ['an unknown permission', { type: 'push.permission', value: 'maybe' }],
    ['an unknown type', { type: 'push.something' }],
    ['a string', 'push.token'],
    ['nothing', null],
  ])('drops %s', (_label, detail) => {
    expect(parseReply(detail)).toBeNull();
  });
});

describe('the scripts the app injects', () => {
  it('tells the page what the app can do', () => {
    expect(bridgeScript('fcm', '0.1.0')).toBe(
      'window.StockbotShell = {"platform":"android","push":"fcm","version":"0.1.0"}; true;',
    );
  });

  it('tells the page it runs on iOS, and treats any other platform as Android', () => {
    const run = (script: string) => {
      const assigned = /^window\.StockbotShell = (.*); true;$/.exec(script)?.[1] ?? '{}';
      return (JSON.parse(assigned) as { platform?: string }).platform;
    };
    expect(run(bridgeScript('none', '0.1.0', 'ios'))).toBe('ios');
    expect(run(bridgeScript('none', '0.1.0', 'android'))).toBe('android');
    expect(run(bridgeScript('none', '0.1.0', 'web'))).toBe('android');
  });

  it('delivers a reply as data even when it looks like code', () => {
    const hostile = 'a"}); window.hacked = true; ({"';
    const reply = { type: 'push.token', token: hostile } as const;
    const script = replyScript(reply);
    const prefix = `window.dispatchEvent(new CustomEvent("${SHELL_EVENT}", { detail: `;
    const suffix = ' })); true;';
    expect(script.startsWith(prefix)).toBe(true);
    expect(script.endsWith(suffix)).toBe(true);
    // Everything between the two fixed halves is one JSON value: the reply,
    // quotes and all. Nothing the token says can end the string early.
    expect(JSON.parse(script.slice(prefix.length, script.length - suffix.length))).toEqual(reply);
  });
});
