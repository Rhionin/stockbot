import { report } from '../telemetry/client';
import { parseWeek, type Week } from './parseWeek';

const fileName = (path: string) => path.slice(path.lastIndexOf('/') + 1);

async function loadOne(name: string, url: string): Promise<Week> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`status ${response.status}`);
  const parsed = parseWeek(name, await response.text());
  if (!parsed.ok) throw new Error(parsed.reason);
  return parsed.week;
}

export type LoadOutcome = { kind: 'ok'; weeks: Week[] } | { kind: 'error' };

// A file that fails is skipped and reported; only when every file fails is the whole load an error.
export async function loadWeeks(files: Record<string, string>): Promise<LoadOutcome> {
  const entries = Object.entries(files);
  const settled = await Promise.allSettled(entries.map(([path, url]) => loadOne(fileName(path), url)));
  const weeks: Week[] = [];
  settled.forEach((result, index) => {
    if (result.status === 'fulfilled') {
      weeks.push(result.value);
      return;
    }
    report({ kind: 'js_error', message: `whats_new_skipped ${fileName(entries[index]?.[0] ?? '')}` });
  });
  if (entries.length > 0 && weeks.length === 0) return { kind: 'error' };
  weeks.sort((a, b) => (a.start < b.start ? 1 : a.start > b.start ? -1 : 0));
  return { kind: 'ok', weeks };
}
