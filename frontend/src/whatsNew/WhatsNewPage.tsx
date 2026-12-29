import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Anchor, Button, Loader, Skeleton, Stack, Text, Title } from '@stockbot/ui/primitives';
import { loadWeeks, type LoadOutcome } from './loadWeeks';
import { releaseNoteFiles } from './releaseNoteFiles';
import { weekLabel } from './parseWeek';

const PAGE_SIZE = 4;

type Heading = { focus: () => void } | null;

export interface WhatsNewPageProps {
  files?: Record<string, string>;
}

export const WhatsNewPage = ({ files = releaseNoteFiles }: WhatsNewPageProps) => {
  const [outcome, setOutcome] = useState<LoadOutcome | null>(null);
  const [shown, setShown] = useState(PAGE_SIZE);
  const [attempt, setAttempt] = useState(0);
  const [failures, setFailures] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const retryBox = useRef<HTMLDivElement>(null);
  const h1 = useRef<Heading>(null);
  const weekHeadings = useRef<Heading[]>([]);
  const focusWeek = useRef<number | null>(null);

  useEffect(() => {
    let current = true;
    void loadWeeks(files).then((next) => {
      if (!current) return;
      setOutcome(next);
      setRetrying(false);
      if (next.kind === 'error') setFailures((n) => n + 1);
      else if (attempt > 0) h1.current?.focus();
    });
    return () => {
      current = false;
    };
  }, [files, attempt]);

  useEffect(() => {
    if (failures > 0 && attempt > 0) retryBox.current?.querySelector('button')?.focus();
  }, [failures, attempt]);

  useEffect(() => {
    if (focusWeek.current === null) return;
    weekHeadings.current[focusWeek.current]?.focus();
    focusWeek.current = null;
  }, [shown]);

  const retry = useCallback(() => {
    setRetrying(true);
    setAttempt((n) => n + 1);
  }, []);

  const showOlder = useCallback(() => {
    focusWeek.current = shown;
    setShown(shown + PAGE_SIZE);
  }, [shown]);

  return (
    <Stack gap="lg">
      <Title order={1} size="h3" ref={h1} focusable>What's new</Title>
      {outcome === null && (
        <div className="whats-new-loading" aria-busy="true">
          <Text c="dimmed" role="status">Loading updates…</Text>
          <Skeleton height={24} width="40%" />
          <Skeleton height={16} />
          <Skeleton height={16} width="85%" />
          <Skeleton height={16} width="70%" />
        </div>
      )}
      {outcome?.kind === 'error' && (
        <Alert key={failures} color="red" role="alert">
          <Stack gap="sm">
            <Text>We couldn't load what's new. Check your connection and try again.</Text>
            <div ref={retryBox} style={{ alignSelf: 'flex-start' }}>
            <Button variant="default" busy={retrying} aria-busy={retrying || undefined} webHook="whats-new-retry" onPress={retry}>
              <span className="whats-new-retry-stack">
                <span aria-hidden={retrying ? true : undefined}>Try again</span>
                <span className="whats-new-retry-busy" aria-hidden={retrying ? undefined : true}>
                  <Loader size={14} ink="currentColor" />
                  Trying again…
                </span>
              </span>
            </Button>
            </div>
          </Stack>
        </Alert>
      )}
      {outcome?.kind === 'ok' && outcome.weeks.length === 0 && (
        <Stack gap="sm" style={{ alignItems: 'flex-start' }}>
          <Text c="dimmed">Nothing new to show yet. Check back after the next update.</Text>
          <Anchor to="/inventory">Go to Inventory</Anchor>
        </Stack>
      )}
      {outcome?.kind === 'ok' && outcome.weeks.slice(0, shown).map((week, index) => (
        <Stack key={week.start} gap="xs" webHook="whats-new-week">
          <Title
            order={2}
            size="h4"
            focusable
            ref={(node: Heading) => { weekHeadings.current[index] = node; }}
          >
            {`Week of ${weekLabel(week.start, week.end)}`}
          </Title>
          {week.sections.map((section) => (
            <Stack key={section.title} gap="xs">
              <Title order={3} size="h5" c="teal">{section.title}</Title>
              <ul className="whats-new-list">
                {section.items.map((item) => <li key={item}>{item}</li>)}
              </ul>
            </Stack>
          ))}
        </Stack>
      ))}
      {outcome?.kind === 'ok' && outcome.weeks.length > shown && (
        <Button variant="default" onPress={showOlder}>Show older weeks</Button>
      )}
    </Stack>
  );
};
