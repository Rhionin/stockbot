import { useRef, useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  Badge,
  Burger,
  Button,
  Indicator,
  Menu,
  MenuItem,
  PasswordInput,
  Text,
  TextInput,
  Title,
  type FocusHandle,
} from '@stockbot/ui/primitives';

describe('Burger and Indicator', () => {
  it('is a named button that opens its menu, and the menu reports opening and closing', () => {
    const onOpenChange = vi.fn();
    function Shell() {
      const [opened, setOpened] = useState(false);
      return (
        <Menu
          onOpenChange={(next) => {
            setOpened(next);
            onOpenChange(next);
          }}
          target={(props) => <Burger {...props} opened={opened} aria-label="Menu" />}
        >
          <MenuItem rightSection={<Badge aria-hidden>3</Badge>}>Review 3 group suggestions</MenuItem>
        </Menu>
      );
    }
    render(<Shell />);
    const burger = screen.getByRole('button', { name: 'Menu' });
    expect(burger).toHaveAttribute('aria-expanded', 'false');
    expect(onOpenChange).not.toHaveBeenCalled();

    fireEvent.click(burger);
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    expect(burger).toHaveAttribute('aria-expanded', 'true');
    const item = screen.getByRole('menuitem', { name: 'Review 3 group suggestions' });
    expect(item).toHaveTextContent('3');

    fireEvent.click(item);
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('shows the count dot only when enabled, and keeps it out of the accessible name', () => {
    const { rerender } = render(
      <Indicator label={4} webHook="dot"><button type="button">Menu</button></Indicator>,
    );
    const dot = document.querySelector("[data-ui~='dot']");
    expect(dot).toHaveTextContent('4');
    expect(dot).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByRole('button', { name: 'Menu' })).toBeInTheDocument();

    rerender(<Indicator label={4} webHook="dot" disabled><button type="button">Menu</button></Indicator>);
    expect(document.querySelector("[data-ui~='dot']")).toBeNull();
  });
});

describe('focus handles', () => {
  it('moves focus to a heading, a status line, and a button from code without adding them to the tab order', () => {
    function Steps() {
      const heading = useRef<FocusHandle>(null);
      const status = useRef<FocusHandle>(null);
      const action = useRef<FocusHandle>(null);
      return (
        <>
          <Title order={2} ref={heading} focusable>Step 6</Title>
          <Text ref={status} role="status" focusable>Saved</Text>
          <Button ref={action}>Start again</Button>
          <button type="button" onClick={() => heading.current?.focus()}>to heading</button>
          <button type="button" onClick={() => status.current?.focus()}>to status</button>
          <button type="button" onClick={() => action.current?.focus()}>to action</button>
        </>
      );
    }
    render(<Steps />);
    const heading = screen.getByRole('heading', { name: 'Step 6' });
    const status = screen.getByRole('status');
    expect(heading).toHaveAttribute('tabindex', '-1');
    expect(status).toHaveAttribute('tabindex', '-1');

    fireEvent.click(screen.getByRole('button', { name: 'to heading' }));
    expect(heading).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'to status' }));
    expect(status).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'to action' }));
    expect(screen.getByRole('button', { name: 'Start again' })).toHaveFocus();
  });

  it('marks the text a dialog should focus first', () => {
    render(<Text role="status" focusable dialogAutoFocus>Saved</Text>);
    expect(screen.getByRole('status')).toHaveAttribute('data-autofocus', 'true');
  });
});

describe('field options', () => {
  it('keeps a read-only field focusable but refuses typing', () => {
    render(<TextInput label="App ID" value="abc" readOnly onChangeText={vi.fn()} />);
    expect(screen.getByRole('textbox', { name: 'App ID' })).toHaveAttribute('readonly');
  });

  it('lets a surface recolor field errors through --ui-field-error', () => {
    render(<TextInput label="App ID" value="" error="Paste your App ID." onChangeText={vi.fn()} />);
    expect(screen.getByText('Paste your App ID.').getAttribute('style') ?? '').toContain('--ui-field-error');
  });

  it('names a controlled password toggle and reports each press', () => {
    const onVisibilityChange = vi.fn();
    function Secret() {
      const [visible, setVisible] = useState(false);
      return (
        <PasswordInput
          label="App secret"
          value="s3cret"
          onChangeText={vi.fn()}
          visible={visible}
          onVisibilityChange={(next) => {
            setVisible(next);
            onVisibilityChange(next);
          }}
          toggleLabel={visible ? 'Hide' : 'Show'}
        />
      );
    }
    const { container } = render(<Secret />);
    const field = container.querySelector('input');
    expect(field).toHaveAttribute('type', 'password');
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(onVisibilityChange).toHaveBeenLastCalledWith(true);
    expect(container.querySelector('input')).not.toHaveAttribute('type', 'password');
    fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
    expect(onVisibilityChange).toHaveBeenLastCalledWith(false);
    expect(container.querySelector('input')).toHaveAttribute('type', 'password');
  });
});
