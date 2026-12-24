import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { releaseNoteFiles } from './releaseNoteFiles';
import { WhatsNewPage } from './WhatsNewPage';
import { AppMenu } from '../components/shell/AppMenu';

const file = (start: string, end: string, item: string) => `---\nstart: ${start}\nend: ${end}\n---\n## New\n- ${item}\n`;

const serve = (bodies: Record<string, string | number>) =>
  vi.stubGlobal('fetch', vi.fn((url: string) => {
    const body = bodies[url];
    if (typeof body === 'string') return Promise.resolve(new Response(body));
    return Promise.resolve(new Response('nope', { status: typeof body === 'number' ? body : 404 }));
  }));

const renderPage = (files: Record<string, string>) => render(<WhatsNewPage files={files} />);

afterEach(() => vi.restoreAllMocks());

describe('WhatsNewPage', () => {
  it('shows three fixture weeks newest first, whatever order they load', async () => {
    serve({
      '/a': file('2026-10-11', '2026-10-17', 'Oldest'),
      '/b': file('2026-10-25', '2026-10-31', 'Newest'),
      '/c': file('2026-10-18', '2026-10-24', 'Middle'),
    });
    renderPage({ '/x/2026-10-11.md': '/a', '/x/2026-10-25.md': '/b', '/x/2026-10-18.md': '/c' });
    const headings = await screen.findAllByRole('heading', { level: 2 });
    expect(headings.map((h) => h.textContent)).toEqual(['Oct 25–31, 2026', 'Oct 18–24, 2026', 'Oct 11–17, 2026']);
  });

  it('shows the empty state when there are no notes', async () => {
    renderPage({});
    expect(await screen.findByText(/Nothing new to show yet/)).toBeVisible();
  });

  it('shows the error state and Try again fetches again', async () => {
    serve({ '/a': 500 });
    renderPage({ '/x/2026-10-25.md': '/a' });
    expect(await screen.findByText(/couldn't load what's new/)).toBeVisible();
    expect(screen.queryByText(/status 500/)).toBeNull();
    serve({ '/a': file('2026-10-25', '2026-10-31', 'Back') });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Back')).toBeVisible();
  });

  it('skips one malformed week and shows the rest', async () => {
    serve({ '/a': '## nope', '/b': file('2026-10-25', '2026-10-31', 'Good') });
    renderPage({ '/x/2026-10-18.md': '/a', '/x/2026-10-25.md': '/b' });
    expect(await screen.findByText('Good')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('shows four weeks at a time', async () => {
    const files: Record<string, string> = {};
    const bodies: Record<string, string> = {};
    for (let i = 1; i <= 5; i += 1) {
      const start = `2026-09-${String(i * 6).padStart(2, '0')}`;
      files[`/x/${start}.md`] = `/f${i}`;
      bodies[`/f${i}`] = file(start, start, `Item ${i}`);
    }
    serve(bodies);
    renderPage(files);
    await screen.findByText('Item 5');
    expect(screen.queryByText('Item 1')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show earlier weeks' }));
    expect(await screen.findByText('Item 1')).toBeVisible();
  });

  it('shows the committed seed week through the real loader', async () => {
    const real = await Promise.all(
      Object.entries(import.meta.glob<string>('../../../docs/release-notes/2026-10-25.md', { query: '?raw', import: 'default', eager: true })).map(
        async ([, src]) => src,
      ),
    );
    expect(Object.keys(releaseNoteFiles).some((p) => p.endsWith('2026-10-25.md'))).toBe(true);
    serve(Object.fromEntries(Object.values(releaseNoteFiles).map((url) => [url, real[0] ?? ''])));
    render(<WhatsNewPage />);
    const week = (await screen.findAllByRole('heading', { level: 2 }))[0];
    expect(week).toHaveTextContent('Oct 25–31, 2026');
    expect(screen.getByText('Items without a barcode: find or add them by name.')).toBeVisible();
  });
});

describe('menu entry', () => {
  it('is in the menu for a member who is not an admin', async () => {
    render(
      <MemoryRouter>
        <AppMenu onCredentialsChanged={() => undefined} />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button'));
    expect(await within(document.body).findByText("What's new")).toBeVisible();
  });
});
