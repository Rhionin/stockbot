import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { report } from '../telemetry/client';
import { releaseNoteFiles } from './releaseNoteFiles';
import { WhatsNewPage } from './WhatsNewPage';
import { AppMenu } from '../components/shell/AppMenu';

vi.mock('../telemetry/client', () => ({ report: vi.fn() }));

const file = (start: string, end: string, item: string) => `---\nstart: ${start}\nend: ${end}\n---\n## New\n- ${item}\n`;

const serve = (bodies: Record<string, string | number>) =>
  vi.stubGlobal('fetch', vi.fn((url: string) => {
    const body = bodies[url];
    if (typeof body === 'string') return Promise.resolve(new Response(body));
    return Promise.resolve(new Response('nope', { status: typeof body === 'number' ? body : 404 }));
  }));

const renderPage = (files: Record<string, string>) => render(<WhatsNewPage files={files} />);

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(report).mockClear();
});

describe('WhatsNewPage', () => {
  it('shows three fixture weeks newest first, whatever order they load', async () => {
    serve({
      '/a': file('2026-10-11', '2026-10-17', 'Oldest'),
      '/b': file('2026-10-25', '2026-10-31', 'Newest'),
      '/c': file('2026-10-18', '2026-10-24', 'Middle'),
    });
    renderPage({ '/x/2026-10-11.md': '/a', '/x/2026-10-25.md': '/b', '/x/2026-10-18.md': '/c' });
    const headings = await screen.findAllByRole('heading', { level: 2 });
    expect(headings.map((h) => h.textContent)).toEqual(['Week of Oct 25–31, 2026', 'Week of Oct 18–24, 2026', 'Week of Oct 11–17, 2026']);
  });

  it('shows the empty state when there are no notes', async () => {
    renderPage({});
    expect(await screen.findByText(/Nothing new to show yet/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Go to Inventory' })).toHaveAttribute('href', '/inventory');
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
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith({ kind: 'js_error', message: 'whats_new_skipped 2026-10-18.md' });
  });

  it('reports every file when all of them fail', async () => {
    serve({ '/a': 500, '/b': '## nope' });
    renderPage({ '/x/2026-10-18.md': '/a', '/x/2026-10-25.md': '/b' });
    expect(await screen.findByText(/couldn't load what's new/)).toBeVisible();
    expect(vi.mocked(report).mock.calls.map(([event]) => event.message).sort()).toEqual([
      'whats_new_skipped 2026-10-18.md',
      'whats_new_skipped 2026-10-25.md',
    ]);
  });

  it('shows a busy loading state first', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => undefined)));
    renderPage({ '/x/2026-10-25.md': '/a' });
    expect(screen.getByRole('status')).toHaveTextContent('Loading updates…');
    expect(screen.getByText('Loading updates…').closest('[aria-busy]')).not.toBeNull();
  });

  it('keeps the alert while Try again runs, then moves focus to the heading on success', async () => {
    serve({ '/a': 500 });
    renderPage({ '/x/2026-10-25.md': '/a' });
    await screen.findByRole('alert');
    let finish: (response: Response) => void = () => undefined;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; })));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Trying again…')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    finish(new Response(file('2026-10-25', '2026-10-31', 'Back')));
    expect(await screen.findByText('Back')).toBeVisible();
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
  });

  it('keeps focus on Try again while retrying and returns it after a failed retry', async () => {
    serve({ '/a': 500 });
    renderPage({ '/x/2026-10-25.md': '/a' });
    const firstAlert = await screen.findByRole('alert');
    const button = screen.getByRole('button', { name: 'Try again' });
    button.focus();
    let finish: (response: Response) => void = () => undefined;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; })));
    fireEvent.click(button);
    await screen.findByText('Trying again…');
    expect(screen.getByRole('alert')).toBe(firstAlert);
    expect(button).toBeInTheDocument();
    expect(button).toHaveFocus();
    finish(new Response('nope', { status: 500 }));
    await waitFor(() => expect(screen.getByRole('alert')).not.toBe(firstAlert));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toHaveFocus());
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
    fireEvent.click(screen.getByRole('button', { name: 'Show older weeks' }));
    expect(await screen.findByText('Item 1')).toBeVisible();
    expect(screen.getAllByRole('heading', { level: 2 })[4]).toHaveFocus();
  });

  it('shows the committed seed weeks through the real loader', async () => {
    const real = import.meta.glob<string>('../../../docs/release-notes/20*.md', { query: '?raw', import: 'default', eager: true });
    const bodyFor = (url: string) => Object.entries(real).find(([path]) => url.endsWith(path.slice(path.lastIndexOf('/') + 1)))?.[1] ?? '';
    const served = Object.entries(releaseNoteFiles);
    expect(served.some(([path]) => path.endsWith('2026-10-25.md'))).toBe(true);
    expect(served.some(([path]) => path.endsWith('2026-12-13.md'))).toBe(true);
    expect(served.some(([path]) => path.endsWith('2026-12-24.md'))).toBe(true);
    serve(Object.fromEntries(served.map(([path, url]) => [url, bodyFor(path)])));
    render(<WhatsNewPage />);
    const headings = await screen.findAllByRole('heading', { level: 2 });
    expect(headings.map((h) => h.textContent)).toEqual([
      'Week of Dec 24–30, 2026',
      'Week of Dec 13–19, 2026',
      'Week of Oct 25–31, 2026',
    ]);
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
    const entry = await within(document.body).findByText("What's new");
    expect(entry).toBeVisible();
    fireEvent.click(entry);
    await waitFor(() => expect(within(document.body).queryByText("What's new")).toBeNull());
  });
});
