import type { ReactElement } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { OffListRow } from '@stockbot/shared/types';
import { PaneHost } from '../inventory/PaneHost';
import { ZeroForTripStatusBlock } from './ZeroForTripStatusBlock';

const row: OffListRow = {
  id: 'item:tea',
  itemId: 'tea',
  name: 'Green Tea',
  offListReason: 'zero_for_trip' as const,
  quantity: 0,
  sent: 0,
  storeId: null,
  canSendToCart: false,
  needsAttention: null,
  zeroForTrip: {
    entryId: 'line-1',
    providerId: 'kroger',
    actorUserId: null,
    actorDisplayName: null,
    setAt: null,
  },
};

const restock = {
  household: { kind: 'months' as const, value: 2 },
  householdLabel: '2 months',
  appliesTo: 1,
  itemCount: 1,
  items: [{ itemId: 'tea', productId: 'p1', name: 'Green Tea', unit: 'boxes', target: { kind: 'amount' as const, value: 2 }, level: 'low', sourceLabel: '', valueLabel: '2', rowSource: '', chain: [], categories: [], setLabel: '' }],
  categories: [],
  notRestocked: 0,
  suggestionCount: 0,
};

const renderBlock = (ui: ReactElement) => render(ui);

describe('ZeroForTripStatusBlock', () => {
  it('renders status nudge for someone who can change the target', () => {
    renderBlock(
      <ZeroForTripStatusBlock
        row={row}
        title="Synth Tea"
        actorFields={{}}
        restock={restock}
        groups={[]}
        nudge={{ onDontRestock: vi.fn() }}
      />,
    );
    expect(screen.getByText("Don't want it back next trip?")).toBeInTheDocument();
  });

  it('hides nudge without a restock row', () => {
    renderBlock(
      <ZeroForTripStatusBlock
        row={row}
        title="Synth Tea"
        actorFields={{}}
        restock={{ ...restock, items: [] }}
        nudge={{ onDontRestock: vi.fn() }}
      />,
    );
    expect(screen.queryByText("Don't want it back next trip?")).not.toBeInTheDocument();
  });

  describe('opening the item', () => {
    const Url = () => {
      const location = useLocation();
      return <output data-testid="url">{location.search}</output>;
    };
    const renderInPane = (shown: OffListRow) => render(
      <MemoryRouter initialEntries={['/shopping']}>
        <PaneHost>
          <Url />
          <ZeroForTripStatusBlock row={shown} title={shown.name} actorFields={{}} restock={restock} groups={[]} />
        </PaneHost>
      </MemoryRouter>,
    );

    it('opens a skipped item from its name', () => {
      renderInPane(row);
      fireEvent.click(screen.getByRole('link', { name: 'Details for Green Tea' }));
      expect(screen.getByTestId('url')).toHaveTextContent('item=tea');
    });

    it('opens a skipped item from a tap on its row', () => {
      const { container } = renderInPane(row);
      fireEvent.click(container.querySelector('[data-ui~="shopping-row-meta"]')!);
      expect(screen.getByTestId('url')).toHaveTextContent('item=tea');
    });

    it('offers no details for a skipped group, which stands for several items', () => {
      renderInPane({ ...row, id: 'group:pb', groupId: 'pb', name: 'Peanut butter' });
      expect(screen.queryByRole('link', { name: /Details for/ })).not.toBeInTheDocument();
      fireEvent.click(screen.getByText('Peanut butter'));
      expect(screen.getByTestId('url')).toBeEmptyDOMElement();
    });
  });
});
