import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PAIRING_EXPIRED_SENTENCE, formatPairingCode, type PairingCode } from '@stockbot/shared/contract';
import { resetStage1Client } from '../../api/client';
import { PairingDialog } from './PairingDialog';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type Held = { resolve: (response: Response) => void; reject: (error: unknown) => void };

const CODE_A = formatPairingCode('23456789');
const CODE_B = formatPairingCode('34567892');
const CODE_C = formatPairingCode('45678923');

const pairingCode = (code: string, pairingId: string, expiresAt = '2099-01-01T00:00:00Z'): PairingCode => ({
  code,
  qrPayload: code,
  expiresAt,
  pairingId,
  barcodeValue: code,
  qrValue: code,
});

/** Each pairing issue and poll waits until the test answers it. */
function holdPairingRequests() {
  const issues: Held[] = [];
  const polls = new Map<string, Held>();
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    let control: Held = { resolve: () => undefined, reject: () => undefined };
    const promise = new Promise<Response>((resolve, reject) => {
      control = { resolve, reject };
    });
    if (url === '/api/devices/pair' && init?.method === 'POST') issues.push(control);
    else if (url.startsWith('/api/devices/pair/')) polls.set(url.slice('/api/devices/pair/'.length), control);
    else return Promise.reject(new Error(url));
    return promise;
  }));
  return { issues, polls };
}

// Fake backends answer on microtasks, so draining them settles the dialog without a timer.
const settle = () => act(async () => { for (let turn = 0; turn < 20; turn += 1) await Promise.resolve(); });

const answer = async (request: Held | undefined, response: Response) => {
  if (request === undefined) throw new Error('request was not sent');
  await act(async () => { request.resolve(response); });
  await settle();
};

const shownCode = () => screen.queryByLabelText('Pairing code')?.textContent ?? null;
const spaced = (code: string) => code.split('').join(' ');

function renderDialog(onClose = vi.fn()) {
  const view = render(<PairingDialog opened householdName="Pantry" onClose={onClose} />);
  const setOpened = (opened: boolean) => {
    view.rerender(<PairingDialog opened={opened} householdName="Pantry" onClose={onClose} />);
  };
  return { onClose, setOpened };
}

describe('PairingDialog with late answers', () => {
  beforeEach(() => {
    resetStage1Client();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-01T12:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps a new code valid when the poll for the previous opening answers expired', async () => {
    const requests = holdPairingRequests();
    const { setOpened } = renderDialog();
    await settle();
    await answer(requests.issues[0], json(pairingCode(CODE_A, 'pair-a')));
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(requests.polls.has('pair-a')).toBe(true);

    setOpened(false);
    setOpened(true);
    await settle();
    await answer(requests.issues[1], json(pairingCode(CODE_B, 'pair-b')));
    expect(shownCode()).toBe(spaced(CODE_B));

    await answer(requests.polls.get('pair-a'), json({ pairingId: 'pair-a', status: 'expired', expiresAt: '2099-01-01T00:00:00Z' }));
    expect(screen.queryByText(PAIRING_EXPIRED_SENTENCE)).not.toBeInTheDocument();
    expect(shownCode()).toBe(spaced(CODE_B));
  });

  it('stays open on a new code when the poll for the expired code answers complete', async () => {
    const requests = holdPairingRequests();
    const { onClose } = renderDialog();
    await settle();
    await answer(requests.issues[0], json(pairingCode(CODE_A, 'pair-a', '2026-06-01T12:00:03Z')));
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(requests.polls.has('pair-a')).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(screen.getByText(PAIRING_EXPIRED_SENTENCE)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Get a new one' }));
    await settle();
    await answer(requests.issues[1], json(pairingCode(CODE_B, 'pair-b')));
    expect(shownCode()).toBe(spaced(CODE_B));

    await answer(requests.polls.get('pair-a'), json({ pairingId: 'pair-a', status: 'complete', expiresAt: '2099-01-01T00:00:00Z' }));
    expect(onClose).not.toHaveBeenCalled();
    expect(shownCode()).toBe(spaced(CODE_B));
  });

  it('still closes when the poll for the current code answers complete', async () => {
    const requests = holdPairingRequests();
    const { onClose } = renderDialog();
    await settle();
    await answer(requests.issues[0], json(pairingCode(CODE_A, 'pair-a')));
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    await answer(requests.polls.get('pair-a'), json({ pairingId: 'pair-a', status: 'complete', expiresAt: '2099-01-01T00:00:00Z' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows no code from the previous opening after closing and opening again', async () => {
    const requests = holdPairingRequests();
    const { setOpened } = renderDialog();
    await settle();
    await answer(requests.issues[0], json(pairingCode(CODE_A, 'pair-a')));
    expect(shownCode()).toBe(spaced(CODE_A));

    setOpened(false);
    setOpened(true);
    await settle();
    expect(shownCode()).toBeNull();
    expect(screen.getByText('Getting a pairing barcode…')).toBeInTheDocument();
  });

  it('drops a code that was still being issued when the dialog closed', async () => {
    const requests = holdPairingRequests();
    const { setOpened } = renderDialog();
    await settle();
    const firstIssue = requests.issues[0];

    setOpened(false);
    setOpened(true);
    await settle();
    await answer(firstIssue, json(pairingCode(CODE_A, 'pair-a')));
    expect(shownCode()).toBeNull();
    expect(screen.getByText('Getting a pairing barcode…')).toBeInTheDocument();

    await answer(requests.issues[1], json(pairingCode(CODE_B, 'pair-b')));
    expect(shownCode()).toBe(spaced(CODE_B));
  });

  it('keeps the newest code when two requests for a new one overlap', async () => {
    const requests = holdPairingRequests();
    renderDialog();
    await settle();
    await answer(requests.issues[0], json(pairingCode(CODE_A, 'pair-a', '2026-06-01T11:00:00Z')));
    const getNew = screen.getByRole('button', { name: 'Get a new one' });
    fireEvent.click(getNew);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Get a new one' }));
    await settle();

    await answer(requests.issues[2], json(pairingCode(CODE_C, 'pair-c')));
    expect(shownCode()).toBe(spaced(CODE_C));
    await answer(requests.issues[1], json(pairingCode(CODE_B, 'pair-b')));
    expect(shownCode()).toBe(spaced(CODE_C));
  });
});
