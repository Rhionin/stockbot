// Quiet copy for the running build. The commit is the image tag suffix
// (ghcr.io/rhionin/pantry:<commit>). The version, subject, and timestamp tell
// which change is deployed without opening GitHub.
export interface BuildIdentity {
  commit: string;
  committedAt?: string;
  version?: string;
  subject?: string;
}

export interface BuildLabel {
  subject: string;
  version: string;
  detail: string;
  accessibleName: string;
  title: string;
}

const ISO_TIME = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/;

function parseCommitTime(value: string): Date | null {
  const match = ISO_TIME.exec(value.trim());
  if (!match) return null;
  // A stamp without a zone is UTC, as the build pipeline writes it.
  const iso = `${match[1]}T${match[2]}:00${match[3] ?? 'Z'}`;
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

// formatCommitTime renders an ISO 8601 commit timestamp as a short date and
// time in the viewer's local zone (or `timeZone` when given), with the zone
// abbreviation. Empty input stays empty. A value that is not ISO 8601 is
// returned unchanged so an unusual stamp is still visible.
export function formatCommitTime(value: string, timeZone?: string): string {
  const trimmed = value.trim();
  if (trimmed === '') return '';
  const date = parseCommitTime(trimmed);
  if (date === null) return trimmed;
  const parts = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'short',
    ...(timeZone === undefined ? {} : { timeZone }),
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((candidate) => candidate.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')} ${part('hour')}:${part('minute')} ${part('timeZoneName')}`;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// formatAge renders the time since a commit as its two largest units, such as
// "3d 4h", "5h 12m" or "8m". A zero minor unit is dropped. Under a minute is
// "just now"; a stamp slightly in the future (clock skew) reads the same.
// Months are 30 days and years 365.
export function formatAge(from: Date, now: Date): string {
  const elapsed = now.getTime() - from.getTime();
  if (elapsed < MINUTE) return 'just now';
  const pair = (major: number, majorUnit: string, minor: number, minorUnit: string) =>
    minor > 0 ? `${major}${majorUnit} ${minor}${minorUnit}` : `${major}${majorUnit}`;
  const days = Math.floor(elapsed / DAY);
  if (days >= 365) return pair(Math.floor(days / 365), 'y', Math.floor((days % 365) / 30), 'mo');
  if (days >= 30) return pair(Math.floor(days / 30), 'mo', days % 30, 'd');
  if (days >= 1) return pair(days, 'd', Math.floor((elapsed % DAY) / HOUR), 'h');
  const hours = Math.floor(elapsed / HOUR);
  if (hours >= 1) return pair(hours, 'h', Math.floor((elapsed % HOUR) / MINUTE), 'm');
  return `${Math.floor(elapsed / MINUTE)}m`;
}

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

// formatBuildLabel turns a build identity into menu copy. An identity with
// no commit, time, version, or subject renders nothing. Empty time and
// subject are left out rather than shown as blanks. `now` sets the age.
export function formatBuildLabel(info: BuildIdentity, now: Date = new Date()): BuildLabel | null {
  const commit = info.commit ?? '';
  const subject = collapseWhitespace(info.subject ?? '');
  const version = collapseWhitespace(info.version ?? '');
  const time = formatCommitTime(info.committedAt ?? '');
  if (commit === '' && subject === '' && time === '' && version === '') return null;

  const committed = parseCommitTime(info.committedAt ?? '');
  const ageText = committed === null ? '' : formatAge(committed, now);
  const age = ageText === '' ? '' : ageText === 'just now' ? ageText : `${ageText} ago`;

  const detailParts = [time, age];
  if (commit !== '') detailParts.push(time === '' ? `build ${commit}` : commit);
  const detail = detailParts.filter((part) => part !== '').join(' · ');

  const nameParts = [];
  if (subject !== '') nameParts.push(subject);
  if (time !== '') nameParts.push(time);
  if (age !== '') nameParts.push(age);
  if (commit !== '') nameParts.push(`build ${commit}`);
  if (version !== '') nameParts.push(`version ${version}`);

  const accessibleName = nameParts.join(', ');
  return {
    subject,
    version,
    detail,
    accessibleName,
    title: accessibleName,
  };
}
