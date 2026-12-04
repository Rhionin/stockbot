import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Text as NativeText, View } from 'react-native';
import { useTheme, webHookProps, webProps, webStyle } from '../theme';
import type { ThemeColor } from '../theme/themeVars';
import { ActionIcon } from './ActionIcon';
import { variantColors } from './variantColors';

export type ToastPosition = 'bottom-right' | 'top-center';

export interface ToastOptions {
  /** Showing a toast with an id that is already open replaces it. */
  id?: string;
  title?: ReactNode;
  message: ReactNode;
  /** The accent bar's color. */
  color?: ThemeColor;
  /** Milliseconds before it closes itself; `false` keeps it until dismissed. Default 4000. */
  autoClose?: number | false;
  position?: ToastPosition;
  /** Runs once the toast is on screen. */
  onOpen?: () => void;
  /** Runs when the toast closes by timer, close button or `hideToast`; not on `cleanToasts`. */
  onClose?: () => void;
  /** Web-only CSS and test hook (`data-ui`), beside the shared `toast` hook. */
  webHook?: string;
}

interface ToastEntry extends ToastOptions {
  id: string;
}

const MAX_VISIBLE = 5;
const DEFAULT_AUTO_CLOSE_MS = 4000;
const CLOSE_LABEL = 'Dismiss notification';

let entries: ToastEntry[] = [];
let serial = 0;
const listeners = new Set<() => void>();

function publish(next: ToastEntry[]): void {
  entries = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Opens a toast and returns its id. */
export function showToast(options: ToastOptions): string {
  serial += 1;
  const id = options.id ?? `toast-${String(serial)}`;
  const entry: ToastEntry = { ...options, id };
  publish(entries.some((candidate) => candidate.id === id)
    ? entries.map((candidate) => (candidate.id === id ? entry : candidate))
    : [...entries, entry]);
  return id;
}

/** Closes a toast, running its `onClose`. An unknown id does nothing. */
export function hideToast(id: string): void {
  const closing = entries.find((candidate) => candidate.id === id);
  if (closing === undefined) return;
  publish(entries.filter((candidate) => candidate.id !== id));
  closing.onClose?.();
}

/** Drops every toast without running their `onClose`. */
export function cleanToasts(): void {
  if (entries.length > 0) publish([]);
}

function useToasts(): ToastEntry[] {
  return useSyncExternalStore(subscribe, () => entries, () => entries);
}

function ToastItem({ toast }: { toast: ToastEntry }) {
  const theme = useTheme();
  const [paused, setPaused] = useState(false);
  const autoClose = toast.autoClose === undefined ? DEFAULT_AUTO_CLOSE_MS : toast.autoClose;
  const onOpen = useRef(toast.onOpen);
  onOpen.current = toast.onOpen;

  useEffect(() => {
    onOpen.current?.();
  }, []);

  useEffect(() => {
    if (autoClose === false || paused) return;
    const timer = setTimeout(() => hideToast(toast.id), autoClose);
    return () => clearTimeout(timer);
  }, [autoClose, paused, toast.id, toast]);

  const messageStyle = {
    color: toast.title === undefined ? theme.color('--mantine-color-text') : theme.color('--mantine-color-dimmed'),
    fontSize: theme.length('--mantine-font-size-sm'),
    lineHeight: theme.lineHeight('--mantine-line-height-sm', 14),
  };
  const accent = variantColors(theme, 'filled', toast.color ?? 'teal').background;
  const hook = toast.webHook === undefined ? 'toast' : `toast ${toast.webHook}`;
  return (
    <View
      role="alert"
      aria-live="assertive"
      {...webHookProps(hook)}
      {...webProps({
        onMouseEnter: () => setPaused(true),
        onMouseLeave: () => setPaused(false),
        onFocus: () => setPaused(true),
        onBlur: () => setPaused(false),
      })}
      style={[
        {
          flexDirection: 'row',
          alignItems: 'center',
          width: '100%',
          paddingVertical: theme.length('--mantine-spacing-xs'),
          paddingLeft: theme.length('--mantine-spacing-md'),
          paddingRight: theme.length('--mantine-spacing-xs'),
          borderRadius: theme.length('--mantine-radius-default'),
          borderLeftWidth: theme.rem(4),
          borderLeftColor: accent,
          backgroundColor: theme.color('--mantine-color-body'),
        },
        webStyle({
          boxSizing: 'border-box',
          minWidth: 0,
          boxShadow: 'var(--mantine-shadow-md)',
          '--notification-color': accent,
        }),
      ]}
    >
      <View style={{ flex: 1, minWidth: 0 }}>
        {toast.title === undefined ? null : (
          <NativeText
            style={{
              color: theme.color('--mantine-color-text'),
              fontSize: theme.length('--mantine-font-size-sm'),
              fontWeight: '500',
              lineHeight: theme.lineHeight('--mantine-line-height-sm', 14),
            }}
          >
            {toast.title}
          </NativeText>
        )}
        {typeof toast.message === 'string' ? (
          <NativeText {...webHookProps('toast-message')} style={messageStyle}>{toast.message}</NativeText>
        ) : (
          <View {...webHookProps('toast-message')}>{toast.message}</View>
        )}
      </View>
      <ActionIcon variant="subtle" color="gray" size="md" aria-label={CLOSE_LABEL} onPress={() => hideToast(toast.id)}>
        <NativeText aria-hidden style={{ fontSize: theme.rem(16), lineHeight: theme.rem(16) }}>×</NativeText>
      </ActionIcon>
    </View>
  );
}

function ToastStack({ position, toasts }: { position: ToastPosition; toasts: ToastEntry[] }) {
  const theme = useTheme();
  if (toasts.length === 0) return null;
  const bottom = position === 'bottom-right';
  return (
    <View
      {...webHookProps(`toast-stack toast-stack--${position}`)}
      style={[
        { gap: theme.length('--mantine-spacing-xs') },
        webStyle({
          position: 'fixed',
          zIndex: 400,
          boxSizing: 'border-box',
          width: 'min(440px, calc(100vw - var(--mantine-spacing-md) * 2))',
          maxWidth: 'calc(100vw - var(--mantine-spacing-md) * 2)',
          ...(bottom
            ? { right: 'var(--mantine-spacing-md)', bottom: 'var(--mantine-spacing-md)' }
            : { top: 'var(--mantine-spacing-md)', left: '50%', transform: 'translateX(-50%)' }),
        }),
      ]}
    >
      {toasts.map((toast) => <ToastItem key={toast.id} toast={toast} />)}
    </View>
  );
}

/**
 * Renders the open toasts: bottom right, or top center for those that ask. Mount it once near the
 * root. Only the first five show; the rest wait their turn and start their timers when they appear.
 */
export function ToastHost() {
  const toasts = useToasts().slice(0, MAX_VISIBLE);
  return (
    <>
      <ToastStack position="bottom-right" toasts={toasts.filter((toast) => toast.position !== 'top-center')} />
      <ToastStack position="top-center" toasts={toasts.filter((toast) => toast.position === 'top-center')} />
    </>
  );
}
