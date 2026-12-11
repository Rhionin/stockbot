import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanToasts, hideToast, showToast, ToastHost } from '@stockbot/ui/primitives';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('toasts', () => {
  it('shows a title and message as an alert, and closes itself after the default four seconds', () => {
    render(<ToastHost />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    act(() => {
      showToast({ title: 'Saved', message: 'Your changes are in.' });
    });
    const toast = screen.getByRole('alert');
    expect(toast).toHaveTextContent('Saved');
    expect(toast).toHaveTextContent('Your changes are in.');
    act(() => {
      vi.advanceTimersByTime(3999);
    });
    expect(screen.getByRole('alert')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(2);
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('stays open without autoClose until dismissed, running onClose once', () => {
    const onClose = vi.fn();
    render(<ToastHost />);
    act(() => {
      showToast({ message: 'Stuck', autoClose: false, onClose });
    });
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByRole('alert')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('pauses its timer while the pointer is over it', () => {
    render(<ToastHost />);
    act(() => {
      showToast({ message: 'Hover me', autoClose: 1000 });
    });
    const toast = screen.getByRole('alert');
    fireEvent.mouseEnter(toast);
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByRole('alert')).toBeInTheDocument();
    fireEvent.mouseLeave(toast);
    act(() => {
      vi.advanceTimersByTime(1001);
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('replaces an open toast that has the same id and restarts its timer', () => {
    render(<ToastHost />);
    act(() => {
      showToast({ id: 'mode', message: 'Switched to stock in', autoClose: 2000 });
    });
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    act(() => {
      showToast({ id: 'mode', message: 'Switched to stock out', autoClose: 2000 });
    });
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent('Switched to stock out');
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(screen.getByRole('alert')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('hides one toast by id and leaves the others', () => {
    render(<ToastHost />);
    act(() => {
      showToast({ id: 'a', message: 'First', autoClose: false });
      showToast({ id: 'b', message: 'Second', autoClose: false });
    });
    act(() => {
      hideToast('a');
      hideToast('missing');
    });
    expect(screen.queryByText('First')).not.toBeInTheDocument();
    expect(screen.getByText('Second')).toBeInTheDocument();
  });

  it('runs onOpen when shown, and cleanToasts drops everything without onClose', () => {
    const onOpen = vi.fn();
    const onClose = vi.fn();
    render(<ToastHost />);
    act(() => {
      showToast({ message: 'Hello', autoClose: false, onOpen, onClose });
    });
    expect(onOpen).toHaveBeenCalledTimes(1);
    act(() => {
      cleanToasts();
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('puts top-center toasts in their own stack and shows only five at a time', () => {
    render(<ToastHost />);
    act(() => {
      showToast({ message: 'Captured 123', position: 'top-center', autoClose: false });
      for (let index = 1; index <= 6; index += 1) showToast({ id: `n${String(index)}`, message: `Note ${String(index)}`, autoClose: false });
    });
    const top = document.querySelector("[data-ui~='toast-stack--top-center']");
    expect(top).toHaveTextContent('Captured 123');
    expect(screen.getAllByRole('alert')).toHaveLength(5);
    expect(screen.queryByText('Note 5')).not.toBeInTheDocument();
    act(() => {
      hideToast('n1');
    });
    expect(screen.queryByText('Note 5')).toBeInTheDocument();
  });

  it('adds its web hook beside the shared one', () => {
    render(<ToastHost />);
    act(() => {
      showToast({ message: 'Undo', webHook: 'restock-toast', autoClose: false });
    });
    expect(screen.getByRole('alert')).toHaveAttribute('data-ui', 'toast restock-toast');
  });
});
