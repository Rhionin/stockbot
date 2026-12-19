import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { GroupGoalTarget, GroupUsage, ProductGroup } from '@stockbot/shared/types';
import { GroupGoalReadPills } from './GroupGoalReadPills';
import { resolveGroupGoal } from './groupGoalModel';

function groupWith(target: GroupGoalTarget | null, usage: GroupUsage | null): ProductGroup {
  return {
    id: 'g1',
    name: 'Paper towels',
    rule: 'any',
    ruleConfirmed: true,
    members: [],
    runningLow: false,
    target,
    amountAvailable: true,
    amountUnit: 'oz',
    amountBlockers: [],
    version: 'v1',
    usage,
    defaultKind: 'months',
    defaultMonths: 3,
  } as unknown as ProductGroup;
}

function renderPills(group: ProductGroup) {
  render(<GroupGoalReadPills group={group} resolved={resolveGroupGoal(group)} onOpenEditor={() => {}} />);
}

const fill = 'Fills in once usage is known';

describe('group goal usage pill', () => {
  it('shows the item rate for a group on the household default', () => {
    renderPills(groupWith(null, { perMonth: 2.5, unit: 'items' }));
    expect(screen.getByText('at 2.5 items / mo')).toBeInTheDocument();
    expect(screen.queryByText(fill)).not.toBeInTheDocument();
  });

  it('shows the item rate for an own months goal with usage in items', () => {
    const target: GroupGoalTarget = { kind: 'months', value: 2, unit: null, status: 'ok', blockers: [] };
    renderPills(groupWith(target, { perMonth: 4, unit: 'items' }));
    expect(screen.getByText('at 4 items / mo')).toBeInTheDocument();
    expect(screen.queryByText(fill)).not.toBeInTheDocument();
  });

  it('carries the usage unit through on the household default', () => {
    renderPills(groupWith(null, { perMonth: 12, unit: 'oz' }));
    expect(screen.getByText('at 12 oz / mo')).toBeInTheDocument();
  });

  it.each([
    [2.34, 'at 2.3 items / mo'],
    [2.04, 'at 2 items / mo'],
  ])('rounds a rate of %d to one decimal without a trailing .0', (perMonth, text) => {
    renderPills(groupWith(null, { perMonth, unit: 'items' }));
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it.each([null,{ perMonth: 0, unit: 'items' as const }])('still says usage is unknown for %j', (usage) => {
    renderPills(groupWith(null, usage));
    expect(screen.getByText(fill)).toBeInTheDocument();
  });

  it('keeps the duration for an amount goal in the usage unit', () => {
    const target: GroupGoalTarget = { kind: 'amount', value: 48, unit: 'oz', status: 'ok', blockers: [] };
    renderPills(groupWith(target, { perMonth: 12, unit: 'oz' }));
    expect(screen.getByText('≈ 4 mo')).toBeInTheDocument();
    expect(screen.queryByText('at 12 oz / mo')).not.toBeInTheDocument();
  });
});
