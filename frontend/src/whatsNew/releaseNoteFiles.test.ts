import { describe, expect, it } from 'vitest';
import { parseWeek } from './parseWeek';
import { releaseNoteFiles } from './releaseNoteFiles';

const files = import.meta.glob<string>('../../../docs/release-notes/*.md', { query: '?raw', import: 'default', eager: true });

describe('docs/release-notes', () => {
  const notes = Object.entries(files).filter(([path]) => !path.endsWith('/README.md'));

  it('has the seed week', () => {
    expect(notes.map(([path]) => path.slice(path.lastIndexOf('/') + 1))).toContain('2026-10-25.md');
  });

  it.each(notes)('%s is well formed and named for its start date', (path, source) => {
    const parsed = parseWeek(source);
    expect(parsed.ok ? '' : `${path}: ${parsed.reason}`).toBe('');
    if (parsed.ok) expect(path.endsWith(`/${parsed.week.start}.md`)).toBe(true);
  });

  it('is served to the app without listing files in code', () => {
    const served = Object.keys(releaseNoteFiles).map((p) => p.slice(p.lastIndexOf('/') + 1));
    expect(served.sort()).toEqual(notes.map(([p]) => p.slice(p.lastIndexOf('/') + 1)).sort());
  });
});
