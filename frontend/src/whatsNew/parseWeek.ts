export const SECTION_TITLES = ['New', 'Fixed', 'Behind the scenes'] as const;
export type SectionTitle = (typeof SECTION_TITLES)[number];

export interface WeekSection {
  title: SectionTitle;
  items: string[];
}

export interface Week {
  start: string;
  end: string;
  sections: WeekSection[];
}

export type ParseResult = { ok: true; week: Week } | { ok: false; reason: string };

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const FORBIDDEN = /[*_`[\]<>]/;
const DAY_MS = 86_400_000;

function dayNumber(date: string): number | null {
  const m = DATE.exec(date);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ms = Date.UTC(y, mo - 1, d);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return ms / DAY_MS;
}

function parseFrontMatter(lines: string[]): { start: string; end: string; rest: string[] } | string {
  if (lines[0] !== '---') return 'The file must begin with a --- front matter block.';
  const close = lines.indexOf('---', 1);
  if (close < 0) return 'The front matter is never closed with ---.';
  const keys = new Map<string, string>();
  for (const line of lines.slice(1, close)) {
    const m = /^(\w+): (.*)$/.exec(line.trimEnd());
    if (!m || (m[1] !== 'start' && m[1] !== 'end') || keys.has(m[1])) return `Unexpected front matter line "${line}".`;
    keys.set(m[1], (m[2] ?? '').trim());
  }
  const start = keys.get('start');
  const end = keys.get('end');
  if (start === undefined || end === undefined) return 'The front matter needs both start and end.';
  return { start, end, rest: lines.slice(close + 1) };
}

function parseSections(lines: string[]): WeekSection[] | string {
  const sections: WeekSection[] = [];
  let current: WeekSection | null = null;
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (line === '') continue;
    if (line.startsWith('## ')) {
      const title = SECTION_TITLES.find((t) => t === line.slice(3).trim());
      if (!title) return `Unknown section "${line.slice(3).trim()}".`;
      const lastIndex = sections.length === 0 ? -1 : SECTION_TITLES.indexOf((sections[sections.length - 1] as WeekSection).title);
      if (SECTION_TITLES.indexOf(title) <= lastIndex) return `Section "${title}" is repeated or out of order.`;
      current = { title, items: [] };
      sections.push(current);
      continue;
    }
    if (!current) return `Text before the first section: "${line}".`;
    if (!line.startsWith('- ')) return `Only "- " bullets are allowed, found "${line}".`;
    const text = line.slice(2).trim();
    if (text === '') return 'A bullet is blank.';
    if (FORBIDDEN.test(text)) return `Bullet has Markdown or HTML characters: "${text}".`;
    current.items.push(text);
  }
  if (sections.some((s) => s.items.length === 0)) return 'A section has no bullets.';
  if (sections.length === 0) return 'The file has no sections.';
  return sections;
}

export function parseWeek(fileName: string, source: string): ParseResult {
  const front = parseFrontMatter(source.replace(/\r\n/g, '\n').split('\n'));
  if (typeof front === 'string') return { ok: false, reason: front };
  const startDay = dayNumber(front.start);
  const endDay = dayNumber(front.end);
  if (startDay === null || endDay === null) return { ok: false, reason: 'start and end must be real YYYY-MM-DD dates.' };
  if (endDay < startDay || endDay > startDay + 6) return { ok: false, reason: 'end must be on or after start and within 6 days of it.' };
  if (fileName !== `${front.start}.md`) return { ok: false, reason: `The file name must be ${front.start}.md.` };
  const sections = parseSections(front.rest);
  if (typeof sections === 'string') return { ok: false, reason: sections };
  return { ok: true, week: { start: front.start, end: front.end, sections } };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function parts(date: string): { y: number; m: number; d: number } {
  const m = DATE.exec(date);
  return { y: Number(m?.[1]), m: Number(m?.[2]), d: Number(m?.[3]) };
}

// Built from the date's parts: new Date('YYYY-MM-DD') is UTC midnight and shows the day before west of UTC.
export function weekLabel(start: string, end: string): string {
  const a = parts(start);
  const b = parts(end);
  const crossYear = a.y !== b.y;
  const first = `${MONTHS[a.m - 1] ?? ''} ${a.d}${crossYear ? `, ${a.y}` : ''}`;
  const last = a.m === b.m && a.y === b.y ? `${b.d}` : `${MONTHS[b.m - 1] ?? ''} ${b.d}`;
  const range = start === end ? first : `${first}–${last}`;
  return `${range}, ${b.y}`;
}
