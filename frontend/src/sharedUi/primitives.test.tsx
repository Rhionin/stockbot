import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Alert, Badge, Button, Card, Group, Loader, Stack, Text, Title } from '@stockbot/ui/primitives';

describe('shared primitives on the web', () => {
  it('keeps the HTML semantics of the Mantine components they replace', () => {
    render(
      <Card role="article" aria-label="Scan 123 processing" withBorder padding="xs">
        <Stack gap={0}>
          <Title order={3} size="sm">Looking up product</Title>
          <Text size="xs" c="dimmed">Barcode: 123</Text>
        </Stack>
      </Card>,
    );
    const article = screen.getByRole('article', { name: 'Scan 123 processing' });
    expect(article.tagName).toBe('ARTICLE');
    const heading = screen.getByRole('heading', { level: 3, name: 'Looking up product' });
    expect(heading.tagName).toBe('H3');
    expect(screen.getByText('Barcode: 123').tagName).toBe('P');
  });

  it('paints with the web theme variables', () => {
    render(
      <>
        <Text size="xs" c="dimmed">dim</Text>
        <Text c="red">bad</Text>
        <Text>plain</Text>
      </>,
    );
    // jsdom does not resolve custom properties, so read what the element asks for.
    const dim = screen.getByText('dim').style;
    expect(dim.color).toBe('var(--mantine-color-dimmed)');
    expect(dim.fontSize).toBe('var(--mantine-font-size-xs)');
    expect(dim.lineHeight).toBe('var(--mantine-line-height-xs)');
    expect(screen.getByText('bad').style.color).toBe('var(--mantine-color-red-text)');
    expect(screen.getByText('plain').style.color).toBe('inherit');
  });

  it('renders buttons as button elements that click and refuse while busy', () => {
    const onPress = vi.fn();
    const { rerender } = render(<Button size="xs" variant="light" onPress={onPress}>Save</Button>);
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button.tagName).toBe('BUTTON');
    expect(button).toHaveAttribute('type', 'button');
    expect(button).toHaveAttribute('data-ui-focus');
    fireEvent.click(button);
    expect(onPress).toHaveBeenCalledTimes(1);

    rerender(<Button size="xs" loading onPress={onPress}>Save</Button>);
    const busy = screen.getByRole('button', { name: 'Save' });
    expect(busy).toBeDisabled();
    expect(busy).toHaveAttribute('data-loading');
    fireEvent.click(busy);
    expect(onPress).toHaveBeenCalledTimes(1);

    rerender(<Button disabled onPress={onPress}>Save</Button>);
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('lets a surface recolor a button through CSS variables, with its variant colors as the fallback', () => {
    render(<Button variant="light" onPress={() => {}}>Edit</Button>);
    const button = screen.getByRole('button', { name: 'Edit' });
    expect(button).toHaveAttribute('data-ui-variant', 'light');
    expect(button.style.backgroundColor).toMatch(/^var\(--ui-button-bg, var\(--mantine-primary-color-light\)\)$/);
    expect(button.querySelector('div')?.style.color).toMatch(/^var\(--ui-button-color, /);
  });

  it('labels an alert by its title and describes it by its message', () => {
    render(
      <Alert color="blue" title="Opening inventory">
        <Text size="sm">This first scan is a snapshot.</Text>
      </Alert>,
    );
    const alert = screen.getByRole('alert', { name: 'Opening inventory' });
    expect(alert).toHaveAccessibleDescription('This first scan is a snapshot.');
  });

  it('lays out stacks and groups with theme gaps', () => {
    render(
      <Group gap="xs" wrap="nowrap" testID="group">
        <Badge size="xs" variant="light">Open Food Facts</Badge>
        <Loader size="xs" aria-label="Loading" />
      </Group>,
    );
    const group = screen.getByTestId('group');
    expect(getComputedStyle(group).flexDirection).toBe('row');
    expect(group.style.gap).toBe('var(--mantine-spacing-xs)');
    expect(screen.getByText('Open Food Facts')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Loading' })).toBeInTheDocument();
  });
});
