import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { formatAge, formatBuildLabel, formatCommitTime } from './buildLabel';

const ISO_TIME = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/;

const pad = (value: number) => String(value).padStart(2, '0');

const isoTimeArbitrary = fc.tuple(
  fc.integer({ min: 1970, max: 2100 }),
  fc.integer({ min: 1, max: 12 }),
  fc.integer({ min: 1, max: 28 }),
  fc.integer({ min: 0, max: 23 }),
  fc.integer({ min: 0, max: 59 }),
  fc.integer({ min: 0, max: 59 }),
  fc.constantFrom('Z', '+00:00', '-07:00', '+05:30'),
).map(([year, month, day, hour, minute, second, zone]) =>
  `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:${pad(second)}${zone}`,
);

const expectedUtc = (iso: string): string => {
  const [date, time] = new Date(iso).toISOString().split('T');
  return `${date} ${time?.slice(0, 5)} UTC`;
};

describe('formatCommitTime', () => {
  it('renders ISO 8601 timestamps as a short date and zone', async () => {
    await fc.assert(
      fc.property(isoTimeArbitrary, (iso) => {
        expect(formatCommitTime(iso, 'UTC')).toBe(expectedUtc(iso));
      }),
    );
  });

  it('keeps a non-ISO stamp visible and drops empty input', async () => {
    await fc.assert(
      fc.property(
        fc.string().filter((value) => value.trim() !== '' && ISO_TIME.exec(value.trim()) === null),
        (value) => {
          expect(formatCommitTime(value)).toBe(value.trim());
        },
      ),
    );
    expect(formatCommitTime('')).toBe('');
    expect(formatCommitTime('   ')).toBe('');
  });
});

describe('formatCommitTime zones', () => {
  it('converts to the requested zone', () => {
    expect(formatCommitTime('2026-10-01T04:32:19Z', 'America/Los_Angeles')).toBe('2026-09-30 21:32 PDT');
    expect(formatCommitTime('2026-10-01T04:32:19+02:00', 'UTC')).toBe('2026-10-01 02:32 UTC');
  });
});

describe('formatAge', () => {
  const from = new Date('2026-10-01T00:00:00Z');
  const after = (ms: number) => new Date(from.getTime() + ms);
  const m = 60_000;
  const h = 60 * m;
  const d = 24 * h;

  it('shows the two largest units and drops a zero minor unit', () => {
    expect(formatAge(from, after(30_000))).toBe('just now');
    expect(formatAge(from, after(-5 * m))).toBe('just now');
    expect(formatAge(from, after(8 * m))).toBe('8m');
    expect(formatAge(from, after(5 * h + 12 * m))).toBe('5h 12m');
    expect(formatAge(from, after(5 * h))).toBe('5h');
    expect(formatAge(from, after(3 * d + 4 * h + 30 * m))).toBe('3d 4h');
    expect(formatAge(from, after(2 * d))).toBe('2d');
    expect(formatAge(from, after(45 * d))).toBe('1mo 15d');
    expect(formatAge(from, after(400 * d))).toBe('1y 1mo');
  });
});

describe('formatBuildLabel', () => {
  it('keeps the full commit and includes only the identity fields that are present', async () => {
    await fc.assert(
      fc.property(
        fc.string(),
        fc.string(),
        fc.string(),
        fc.string(),
        (commit, committedAt, subject, version) => {
          const label = formatBuildLabel({ commit, committedAt, subject, version });
          const collapsedSubject = subject.replace(/\s+/g, ' ').trim();
          const collapsedVersion = version.replace(/\s+/g, ' ').trim();
          const time = formatCommitTime(committedAt);
          if (commit === '' && collapsedSubject === '' && time === '' && collapsedVersion === '') {
            expect(label).toBeNull();
            return;
          }
          expect(label).not.toBeNull();
          if (commit !== '') {
            expect(label?.accessibleName.includes(`build ${commit}`)).toBe(true);
            expect(label?.detail.includes(commit)).toBe(true);
          }
          if (collapsedSubject !== '') {
            expect(label?.subject).toBe(collapsedSubject);
            expect(label?.accessibleName.startsWith(collapsedSubject)).toBe(true);
          } else {
            expect(label?.subject).toBe('');
          }
          if (time !== '') {
            expect(label?.detail.includes(time)).toBe(true);
            expect(label?.accessibleName.includes(time)).toBe(true);
          }
          if (collapsedVersion !== '') {
            expect(label?.version).toBe(collapsedVersion);
            expect(label?.accessibleName.includes(`version ${collapsedVersion}`)).toBe(true);
          } else {
            expect(label?.version).toBe('');
          }
          expect(label?.title).toBe(label?.accessibleName);
        },
      ),
    );
  });
});
