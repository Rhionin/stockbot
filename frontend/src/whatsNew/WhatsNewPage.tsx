import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Loader, Stack, Text, Title } from '@stockbot/ui/primitives';
import { loadWeeks, type LoadOutcome } from './loadWeeks';
import { releaseNoteFiles } from './releaseNoteFiles';
import { weekLabel } from './parseWeek';

const PAGE_SIZE = 4;

export interface WhatsNewPageProps {
  files?: Record<string, string>;
}

export const WhatsNewPage = ({ files = releaseNoteFiles }: WhatsNewPageProps) => {
  const [outcome, setOutcome] = useState<LoadOutcome | null>(null);
  const [shown, setShown] = useState(PAGE_SIZE);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    void loadWeeks(files).then((next) => {
      if (current) setOutcome(next);
    });
    return () => {
      current = false;
    };
  }, [files, attempt]);

  const retry = useCallback(() => {
    setOutcome(null);
    setAttempt((n) => n + 1);
  }, []);

  return (
    <Stack gap="lg">
      <Title order={1} size="h3">What's new</Title>
      {outcome === null && (
        <Stack gap="xs" role="status" aria-live="polite">
          <Loader size="sm" color="teal" />
          <Text c="dimmed">Loading what's new…</Text>
        </Stack>
      )}
      {outcome?.kind === 'error' && (
        <Alert color="red" role="alert">
          <Stack gap="sm">
            <Text>We couldn't load what's new. Check your connection and try again.</Text>
            <Button onPress={retry}>Try again</Button>
          </Stack>
        </Alert>
      )}
      {outcome?.kind === 'ok' && outcome.weeks.length === 0 && (
        <Text c="dimmed">Nothing new to show yet. Check back after the next update.</Text>
      )}
      {outcome?.kind === 'ok' && outcome.weeks.slice(0, shown).map((week) => (
        <Stack key={week.start} gap="xs" webHook="whats-new-week">
          <Title order={2} size="h4">{weekLabel(week.start, week.end)}</Title>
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
        <Button variant="default" onPress={() => setShown((n) => n + PAGE_SIZE)}>Show earlier weeks</Button>
      )}
    </Stack>
  );
};
