import { describe, expect, it } from 'vitest';
import { serverTimingNumbers } from './serverTiming';

describe('serverTimingNumbers', () => {
  it('subtracts app time from the request-to-first-byte wait', () => {
    expect(serverTimingNumbers({ requestStart: 10, responseStart: 4510, serverTiming: [{ name: 'app', duration: 80 }] }))
      .toEqual({ appMs: 80, outsideMs: 4420 });
  });

  it('gives nothing when the response had no app timing or the wait is unknown', () => {
    expect(serverTimingNumbers({ requestStart: 10, responseStart: 50, serverTiming: [] })).toBeNull();
    expect(serverTimingNumbers({ requestStart: 0, responseStart: 0, serverTiming: [{ name: 'app', duration: 5 }] })).toBeNull();
  });

  it('never reports negative outside time', () => {
    expect(serverTimingNumbers({ requestStart: 10, responseStart: 20, serverTiming: [{ name: 'app', duration: 50 }] }))
      .toEqual({ appMs: 50, outsideMs: 0 });
  });
});
