import { useState } from 'react';
import { createEvent, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { nth } from '@stockbot/shared/indexed';
import {
  Anchor,
  Button,
  Checkbox,
  Form,
  Modal,
  PasswordInput,
  Radio,
  RadioGroup,
  TextInput,
} from '@stockbot/ui/primitives';

function Field(props: Partial<React.ComponentProps<typeof TextInput>>) {
  const [value, setValue] = useState('');
  return <TextInput label="Email" value={value} onChangeText={setValue} {...props} />;
}

function Choices({ initial = 'auto', disabled = '' }: { initial?: string; disabled?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <RadioGroup label="When a new item shows up" value={value} onChange={setValue}>
        <Radio value="auto" label="Restock automatically" disabled={disabled === 'auto'} />
        <Radio value="ask" label="Ask first" disabled={disabled === 'ask'} />
        <Radio value="never" label="Never restock" />
      </RadioGroup>
      <output data-testid="chosen">{value}</output>
    </>
  );
}

describe('TextInput', () => {
  it('is named by its label and carries the attributes autofill and validation read', () => {
    render(<Field label="Email" name="email" type="email" autoComplete="username" required />);
    const input = screen.getByLabelText(/^Email/);
    expect(input.tagName).toBe('INPUT');
    expect(input).toHaveAttribute('type', 'email');
    expect(input).toHaveAttribute('name', 'email');
    expect(input).toHaveAttribute('autocomplete', 'username');
    expect(input).toBeRequired();
    // The label is a real <label for>, so clicking it reaches the field.
    const label = screen.getByText('Email', { selector: 'label' });
    expect(label).toHaveAttribute('for', input.id);
  });

  it('reports changes as text and drops the required mark when optional', () => {
    const onChangeText = vi.fn();
    render(<TextInput label="Name" value="" onChangeText={onChangeText} />);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Ada' } });
    expect(onChangeText).toHaveBeenCalledWith('Ada');
    expect(screen.getByLabelText('Name')).not.toBeRequired();
    expect(screen.queryByText('*')).not.toBeInTheDocument();
  });

  it('describes and invalidates a field with an error', () => {
    render(<Field description="Used to sign in" error="Enter an email address" />);
    const input = screen.getByLabelText(/^Email/);
    expect(input).toBeInvalid();
    expect(input).toHaveAccessibleDescription('Used to sign in Enter an email address');
  });

  it('disables the field', () => {
    render(<Field disabled />);
    expect(screen.getByLabelText(/^Email/)).toBeDisabled();
  });
});

describe('PasswordInput', () => {
  it('hides the text until the toggle is pressed, then hides it again', () => {
    render(<PasswordInput label="Password" value="secret" onChangeText={() => {}} />);
    const input = screen.getByLabelText(/^Password/);
    const toggle = screen.getByRole('button', { name: 'Toggle password visibility' });
    const type = () => (input as HTMLInputElement).type;
    expect(type()).toBe('password');
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(toggle);
    expect(type()).toBe('text');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(toggle);
    expect(type()).toBe('password');
  });

  it('keeps focus in the field when the toggle is pressed and stays out of the tab order', () => {
    render(<PasswordInput label="Password" value="" onChangeText={() => {}} />);
    const toggle = screen.getByRole('button', { name: 'Toggle password visibility' });
    expect(toggle).toHaveAttribute('tabindex', '-1');
    const mouseDown = createEvent.mouseDown(toggle);
    fireEvent(toggle, mouseDown);
    expect(mouseDown.defaultPrevented).toBe(true);
  });

  it('shows no toggle when disabled and does not autofill by default', () => {
    render(<PasswordInput label="Password" value="" onChangeText={() => {}} disabled />);
    expect(screen.queryByRole('button', { name: 'Toggle password visibility' })).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^Password/)).toHaveAttribute('autocomplete', 'off');
  });
});

describe('Button', () => {
  it('renders a label with an interpolated count as one text label', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const count = 3;
    render(<Button onPress={() => {}}>Confirm {count}</Button>);
    const label = screen.getByText('Confirm 3');
    expect(label.textContent).toBe('Confirm 3');
    expect(screen.getByRole('button', { name: 'Confirm 3' })).toContainElement(label);
    const textNodeWarnings = errors.mock.calls.filter((args) => String(args[0]).includes('Unexpected text node'));
    errors.mockRestore();
    expect(textNodeWarnings).toEqual([]);
  });
});

describe('Form', () => {
  const renderForm = (props: { loading?: boolean; required?: boolean } = {}) => {
    const onSubmit = vi.fn();
    render(
      <Form aria-label="Sign in" onSubmit={onSubmit}>
        <Field required={props.required} />
        <Button submit loading={props.loading}>Sign in</Button>
      </Form>,
    );
    return onSubmit;
  };

  it('is a form and submits once from the submit button', () => {
    const onSubmit = renderForm();
    expect(screen.getByRole('form', { name: 'Sign in' }).tagName).toBe('FORM');
    const button = screen.getByRole('button', { name: 'Sign in' });
    expect(button).toHaveAttribute('type', 'submit');
    fireEvent.click(button);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('lets the browser stop a submit with an empty required field', () => {
    const onSubmit = renderForm({ required: true });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'ada@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('does not submit while the button is loading', () => {
    const onSubmit = renderForm({ loading: true });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('keeps a plain button from submitting', () => {
    const onSubmit = vi.fn();
    const onPress = vi.fn();
    render(
      <Form onSubmit={onSubmit}>
        <Button onPress={onPress}>Show hint</Button>
      </Form>,
    );
    const button = screen.getByRole('button', { name: 'Show hint' });
    expect(button).toHaveAttribute('type', 'button');
    fireEvent.click(button);
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe('RadioGroup', () => {
  it('is a labelled radiogroup of radios named by their labels', () => {
    render(<Choices />);
    const group = screen.getByRole('radiogroup', { name: 'When a new item shows up' });
    expect(group).toBeInTheDocument();
    expect(screen.getAllByRole('radio').map((radio) => radio.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false']);
    expect(screen.getByRole('radio', { name: 'Ask first' })).toBeInTheDocument();
  });

  it('selects from the circle, from the label text, and by label', () => {
    render(<Choices />);
    fireEvent.click(screen.getByRole('radio', { name: 'Ask first' }));
    expect(screen.getByTestId('chosen')).toHaveTextContent('ask');
    fireEvent.click(screen.getByText('Never restock'));
    expect(screen.getByTestId('chosen')).toHaveTextContent('never');
    fireEvent.click(screen.getByLabelText('Restock automatically'));
    expect(screen.getByTestId('chosen')).toHaveTextContent('auto');
  });

  it('is one tab stop: the selected radio, or the first when none is selected', () => {
    const { unmount } = render(<Choices initial="ask" />);
    expect(screen.getAllByRole('radio').map((radio) => radio.getAttribute('tabindex'))).toEqual(['-1', '0', '-1']);
    unmount();
    render(<Choices initial="" />);
    expect(screen.getAllByRole('radio').map((radio) => radio.getAttribute('tabindex'))).toEqual(['0', '-1', '-1']);
  });

  it('moves the selection with the arrow keys, wrapping at the ends', () => {
    render(<Choices />);
    const radios = () => screen.getAllByRole('radio');
    nth(radios(), 0).focus();
    fireEvent.keyDown(nth(radios(), 0), { key: 'ArrowDown' });
    expect(screen.getByTestId('chosen')).toHaveTextContent('ask');
    expect(nth(radios(), 1)).toHaveFocus();
    fireEvent.keyDown(nth(radios(), 1), { key: 'ArrowRight' });
    fireEvent.keyDown(nth(radios(), 2), { key: 'ArrowDown' });
    expect(screen.getByTestId('chosen')).toHaveTextContent('auto');
    fireEvent.keyDown(nth(radios(), 0), { key: 'ArrowUp' });
    expect(screen.getByTestId('chosen')).toHaveTextContent('never');
  });

  it('skips a disabled radio and will not select it', () => {
    render(<Choices disabled="ask" />);
    expect(screen.getByRole('radio', { name: 'Ask first' })).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(screen.getByRole('radio', { name: 'Ask first' }));
    expect(screen.getByTestId('chosen')).toHaveTextContent('auto');
    nth(screen.getAllByRole('radio'), 0).focus();
    fireEvent.keyDown(nth(screen.getAllByRole('radio'), 0), { key: 'ArrowDown' });
    expect(screen.getByTestId('chosen')).toHaveTextContent('never');
  });
});

describe('Anchor', () => {
  it('is a link to its address', () => {
    render(<Anchor href="/setup">Set up Stockbot</Anchor>);
    const link = screen.getByRole('link', { name: 'Set up Stockbot' });
    expect(link.tagName).toBe('A');
    expect(link).toHaveAttribute('href', '/setup');
  });

  it('leaves navigation to the browser instead of also opening a new tab', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    render(<Anchor href="/setup">Set up Stockbot</Anchor>);
    const click = createEvent.click(screen.getByRole('link', { name: 'Set up Stockbot' }));
    fireEvent(screen.getByRole('link', { name: 'Set up Stockbot' }), click);
    expect(open).not.toHaveBeenCalled();
    // The click is not swallowed, so the browser follows the href.
    expect(click.defaultPrevented).toBe(false);
    open.mockRestore();
  });
});

describe('Checkbox', () => {
  function Tick({ disabled = false, label = 'Include' as string | undefined, ariaLabel = undefined as string | undefined }) {
    const [on, setOn] = useState(false);
    return (
      <>
        <Checkbox checked={on} onChange={setOn} label={label} aria-label={ariaLabel} disabled={disabled} />
        <output data-testid="on">{String(on)}</output>
      </>
    );
  }

  it('is a checkbox named by its label, toggled from the box and from the label', () => {
    render(<Tick />);
    const box = screen.getByRole('checkbox', { name: 'Include' });
    expect(box).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(box);
    expect(screen.getByTestId('on')).toHaveTextContent('true');
    expect(box).toBeChecked();
    fireEvent.click(screen.getByText('Include'));
    expect(screen.getByTestId('on')).toHaveTextContent('false');
  });

  it('lets an aria-label name it instead of the visible label', () => {
    render(<Tick ariaLabel="Include milk" />);
    expect(screen.getByRole('checkbox', { name: 'Include milk' })).toBeInTheDocument();
  });

  it('works as a bare box and is one tab stop', () => {
    render(<Tick label={undefined} ariaLabel="Select milk" />);
    const box = screen.getByRole('checkbox', { name: 'Select milk' });
    expect(box).toHaveAttribute('tabindex', '0');
    fireEvent.click(box);
    expect(screen.getByTestId('on')).toHaveTextContent('true');
  });

  it('does nothing when disabled', () => {
    render(<Tick disabled />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Include' }));
    fireEvent.click(screen.getByText('Include'));
    expect(screen.getByTestId('on')).toHaveTextContent('false');
    expect(screen.getByRole('checkbox', { name: 'Include' })).toHaveAttribute('aria-disabled', 'true');
  });
});

describe('Modal', () => {
  function Opener({ closeOnClickOutside = true }: { closeOnClickOutside?: boolean }) {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>Open</button>
        <Modal opened={open} onClose={() => setOpen(false)} title="Wipe inventory" closeOnClickOutside={closeOnClickOutside}>
          <TextInput label="Confirm" value="" onChangeText={() => {}} />
          <Button onPress={() => {}}>Go</Button>
        </Modal>
      </>
    );
  }

  it('is a modal dialog named by its title, and gone when closed', () => {
    render(<Opener />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Open'));
    const dialog = screen.getByRole('dialog', { name: 'Wipe inventory' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByRole('heading', { name: 'Wipe inventory' })).toBeInTheDocument();
    expect(document.body.contains(dialog)).toBe(true);
  });

  it('closes from the close button, Escape, and a click outside', () => {
    render(<Opener />);
    fireEvent.click(screen.getByText('Open'));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Open'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Open'));
    const dialog = screen.getByRole('dialog');
    fireEvent.mouseDown(dialog);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.mouseDown(dialog.parentElement as HTMLElement);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('can ignore a click outside', () => {
    render(<Opener closeOnClickOutside={false} />);
    fireEvent.click(screen.getByText('Open'));
    fireEvent.mouseDown(screen.getByRole('dialog').parentElement as HTMLElement);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('moves focus in, keeps Tab inside, locks page scroll, and gives focus back', () => {
    render(<Opener />);
    const opener = screen.getByText('Open');
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole('dialog');
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.body.style.overflow).toBe('hidden');
    const items = [...dialog.querySelectorAll<HTMLElement>('button, input')];
    const last = nth(items, items.length - 1);
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(nth(items, 0));
    fireEvent.keyDown(nth(items, 0), { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(document.body.style.overflow).not.toBe('hidden');
    expect(document.activeElement).toBe(opener);
  });
});
