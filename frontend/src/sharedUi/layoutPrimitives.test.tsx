import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  Button,
  Collapse,
  Loader,
  NavigationProvider,
  SimpleGrid,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@stockbot/ui/primitives';

describe('Collapse', () => {
  it('hides collapsed content from sight and assistive tech, and shows it when expanded', () => {
    const { rerender } = render(<Collapse expanded={false} testID="more"><p>Details</p></Collapse>);
    const region = screen.getByTestId('more');
    expect(region).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByText('Details')).not.toBeVisible();
    rerender(<Collapse expanded testID="more"><p>Details</p></Collapse>);
    expect(screen.getByTestId('more')).not.toHaveAttribute('aria-hidden');
    expect(screen.getByText('Details')).toBeVisible();
  });

  it('unmounts collapsed content when it is not kept mounted', () => {
    const { rerender } = render(<Collapse expanded keepMounted={false}><p>Details</p></Collapse>);
    expect(screen.getByText('Details')).toBeInTheDocument();
    rerender(<Collapse expanded={false} keepMounted={false}><p>Details</p></Collapse>);
    expect(screen.queryByText('Details')).not.toBeInTheDocument();
  });
});

describe('Table', () => {
  it('is a real labelled table whose cells carry their column label', () => {
    render(
      <Table aria-label="Scans" webHook="scan-table">
        <TableHead>
          <TableRow><TableHeader>Item</TableHeader><TableHeader>Count</TableHeader></TableRow>
        </TableHead>
        <TableBody>
          <TableRow><TableCell>Oats</TableCell><TableCell dataLabel="Count" colSpan={2}>3</TableCell></TableRow>
        </TableBody>
      </Table>,
    );
    const table = screen.getByRole('table', { name: 'Scans' });
    expect(table.tagName).toBe('TABLE');
    expect(table).toHaveAttribute('data-ui', 'table scan-table');
    expect(screen.getAllByRole('columnheader').map((th) => th.textContent)).toEqual(['Item', 'Count']);
    const count = screen.getByRole('cell', { name: '3' });
    expect(count).toHaveAttribute('data-label', 'Count');
    expect(count).toHaveAttribute('colspan', '2');
    expect(screen.getByRole('cell', { name: 'Oats' })).not.toHaveAttribute('data-label');
  });
});

describe('Skeleton and SimpleGrid', () => {
  it('draws a placeholder that assistive tech skips', () => {
    render(<Skeleton testID="bone" height={12} width="40%" />);
    const bone = screen.getByTestId('bone');
    expect(bone).toHaveAttribute('aria-hidden', 'true');
    expect(bone).toHaveAttribute('data-ui', 'skeleton');
    expect(bone.style.width).toBe('40%');
  });

  it('lays children out in equal grid columns', () => {
    render(<SimpleGrid cols={3} testID="grid"><p>a</p><p>b</p></SimpleGrid>);
    const grid = screen.getByTestId('grid');
    expect(grid.style.display).toBe('grid');
    expect(grid.style.gridTemplateColumns).toBe('repeat(3, minmax(0px, 1fr))');
  });
});

describe('Loader', () => {
  it('is decorative without a label and a progressbar with one', () => {
    render(<><Loader testID="quiet" /><Loader aria-label="Saving" /></>);
    expect(screen.getByTestId('quiet')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByRole('progressbar', { name: 'Saving' })).not.toHaveAttribute('aria-hidden');
  });
});

describe('Button links and busy state', () => {
  function renderLink(props: { disabled?: boolean } = {}) {
    const navigate = vi.fn();
    render(
      <NavigationProvider navigate={navigate}>
        <Button to="/settings" {...props}>Settings</Button>
      </NavigationProvider>,
    );
    return { navigate, link: screen.getByRole('link', { name: 'Settings' }) };
  }

  it('is a link that navigates in the app on a plain click', () => {
    const { navigate, link } = renderLink();
    expect(link).toHaveAttribute('href', '/settings');
    expect(link).not.toHaveAttribute('type');
    expect(fireEvent.click(link)).toBe(false);
    expect(navigate).toHaveBeenCalledExactlyOnceWith('/settings');
  });

  it('leaves a modified click to the browser', () => {
    const { navigate, link } = renderLink();
    expect(fireEvent.click(link, { ctrlKey: true })).toBe(true);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('does not navigate while disabled', () => {
    const { navigate, link } = renderLink({ disabled: true });
    expect(link).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(link);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('refuses presses while busy without looking disabled, and presses once idle', () => {
    const onPress = vi.fn();
    const { rerender } = render(<Button busy onPress={onPress}>Retry</Button>);
    const button = screen.getByRole('button', { name: 'Retry' });
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button).toHaveAttribute('data-busy', '');
    expect(button).not.toHaveAttribute('data-disabled');
    fireEvent.click(button);
    expect(onPress).not.toHaveBeenCalled();
    rerender(<Button onPress={onPress}>Retry</Button>);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onPress).toHaveBeenCalledOnce();
  });

  it('keeps keyboard focus while busy, and refuses presses until idle', () => {
    const onPress = vi.fn();
    const { rerender } = render(<Button onPress={onPress}>Retry</Button>);
    const button = screen.getByRole('button', { name: 'Retry' });
    button.focus();
    rerender(<Button busy onPress={onPress}>Retry</Button>);
    expect(button).toHaveFocus();
    expect(button).not.toBeDisabled();
    expect(button).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(button);
    expect(onPress).not.toHaveBeenCalled();
    rerender(<Button onPress={onPress}>Retry</Button>);
    expect(button).toHaveFocus();
    expect(button).not.toHaveAttribute('aria-disabled');
    fireEvent.click(button);
    expect(onPress).toHaveBeenCalledOnce();
  });

  it('keeps a busy submit button disabled so the form is not sent twice', () => {
    render(<Button submit busy>Save</Button>);
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('marks its label so a page can wrap or measure it', () => {
    render(<Button>Send to Kroger</Button>);
    expect(screen.getByText('Send to Kroger')).toHaveAttribute('data-ui-label', '');
  });
});
