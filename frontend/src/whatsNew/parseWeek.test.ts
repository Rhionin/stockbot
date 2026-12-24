import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseWeek, weekLabel } from './parseWeek';

const NAME = '2026-10-25.md';
const week = (body: string, start = '2026-10-25', end = '2026-10-31') => `---\nstart: ${start}\nend: ${end}\n---\n${body}`;
const reason = (src: string) => {
  const r = parseWeek(NAME, src);
  return r.ok ? '' : r.reason;
};

describe('parseWeek', () => {
  it('parses sections in order', () => {
    const r = parseWeek(NAME, week('## New\n- A\n- B\n\n## Fixed\n- C\n'));
    expect(r).toEqual({
      ok: true,
      week: { start: '2026-10-25', end: '2026-10-31', sections: [{ title: 'New', items: ['A', 'B'] }, { title: 'Fixed', items: ['C'] }] },
    });
  });

  it.each([
    ['one section only', week('## Fixed\n- A\n')],
    ['a For admins bullet', week('## New\n- For admins: set the option\n')],
  ])('accepts %s', (_name, src) => {
    expect(parseWeek(NAME, src).ok).toBe(true);
  });

  it('rejects a file name that is not the start date', () => {
    expect(parseWeek('2026-10-18.md', week('## New\n- A\n'))).toEqual({ ok: false, reason: 'The file name must be 2026-10-25.md.' });
  });

  it.each([
    ['unknown heading', week('## Notes\n- A\n')],
    ['missing date', '---\nstart: 2026-10-25\n---\n## New\n- A\n'],
    ['empty file', ''],
    ['Coming soon', week('## Coming soon\n- A\n')],
    ['out of order', week('## Fixed\n- A\n## New\n- B\n')],
    ['repeated section', week('## New\n- A\n## New\n- B\n')],
    ['inline markdown', week('## New\n- **bold**\n')],
    ['link', week('## New\n- see [x](y)\n')],
    ['html', week('## New\n- <b>x</b>\n')],
    ['blank bullet', week('## New\n- \n')],
    ['text outside a bullet', week('## New\nplain\n')],
    ['empty section', week('## New\n')],
    ['no sections', week('')],
    ['bad date', week('## New\n- A\n', '2026-02-30', '2026-03-02')],
    ['end before start', week('## New\n- A\n', '2026-10-25', '2026-10-24')],
    ['longer than a week', week('## New\n- A\n', '2026-10-25', '2026-11-01')],
    ['no front matter', '## New\n- A\n'],
    ['extra front matter key', '---\nstart: 2026-10-25\nend: 2026-10-31\ntitle: x\n---\n## New\n- A\n'],
  ])('rejects %s', (_name, src) => {
    expect(reason(src)).not.toBe('');
  });
});

describe('weekLabel', () => {
  it('names the days of a week within a month, across months and across years', () => {
    expect(weekLabel('2026-10-25', '2026-10-31')).toBe('Oct 25–31, 2026');
    expect(weekLabel('2026-10-28', '2026-11-03')).toBe('Oct 28–Nov 3, 2026');
    expect(weekLabel('2026-12-28', '2027-01-03')).toBe('Dec 28, 2026–Jan 3, 2027');
  });

  // new Date('YYYY-MM-DD') is UTC midnight, so a formatter built on it shows the day before west of UTC.
  describe.each(['Pacific/Honolulu', 'America/Denver', 'Asia/Tokyo', 'UTC'])('in %s', (zone) => {
    const original = process.env['TZ'];
    beforeEach(() => { process.env['TZ'] = zone; });
    afterEach(() => {
      if (original === undefined) delete process.env['TZ'];
      else process.env['TZ'] = original;
    });

    it('gives the same label', () => {
      expect(weekLabel('2026-10-25', '2026-10-31')).toBe('Oct 25–31, 2026');
      expect(weekLabel('2026-12-28', '2027-01-03')).toBe('Dec 28, 2026–Jan 3, 2027');
    });
  });
});
