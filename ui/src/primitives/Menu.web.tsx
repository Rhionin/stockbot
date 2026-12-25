import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useAppNavigate } from './navigation';
import { useOverlayHistory } from './overlayHistory.web';
import type { MenuItemProps, MenuProps, MenuTargetProps } from './menuTypes';

export type { MenuItemProps, MenuProps, MenuTargetProps } from './menuTypes';

const MenuContext = createContext<{ close: () => void; closeThen: (action: () => void) => void } | null>(null);

const ITEM = '[role="menuitem"]:not([aria-disabled="true"])';
const OFFSET = 8;

/**
 * Mantine's Menu as the ARIA menu button: the target opens a `role="menu"` list in a
 * portal, focus moves to the first item, arrow keys move between items, Escape and
 * a press outside close it, and focus returns to the target. Native twin: Menu.tsx.
 */
export function Menu({ target, children, position = 'bottom-end', dropdownWebHook, portalTarget, defaultOpened = false, onOpenChange }: MenuProps) {
  const [opened, setOpened] = useState(defaultOpened);
  const notify = useRef(onOpenChange);
  useLayoutEffect(() => { notify.current = onOpenChange; });
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    notify.current?.(opened);
  }, [opened]);
  const menuId = `ui-menu-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const trigger = useRef<HTMLElement | null>(null);
  const dropdown = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<CSSProperties>({ visibility: 'hidden' });
  // Only an open the user asked for moves focus into the menu; `defaultOpened` does not.
  const userOpened = useRef(false);
  const open = useCallback(() => {
    userOpened.current = true;
    setOpened(true);
  }, []);

  const close = useCallback((returnFocus = true) => {
    setOpened(false);
    setPlace({ visibility: 'hidden' });
    if (returnFocus) trigger.current?.focus();
  }, []);

  const [triggerLabelId, setTriggerLabelId] = useState<string | undefined>();
  const setTrigger = useCallback((node: unknown) => {
    const element = (node as HTMLElement | null) ?? null;
    trigger.current = element;
    if (!element) {
      setTriggerLabelId(undefined);
      return;
    }
    if (!element.id) element.id = `${menuId}-target`;
    setTriggerLabelId(element.id);
  }, [menuId]);

  // ArrowDown or ArrowUp on the target opens the menu, like a native menu button.
  useEffect(() => {
    const node = trigger.current;
    if (!node) return undefined;
    if (!node.id) node.id = `${menuId}-target`;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        open();
      }
    };
    node.addEventListener('keydown', onKeyDown);
    return () => node.removeEventListener('keydown', onKeyDown);
  });

  const reposition = useCallback(() => {
    const node = trigger.current;
    const menu = dropdown.current;
    if (!node || !menu) return;
    const rect = node.getBoundingClientRect();
    // A transformed ancestor (the parity page's frames) becomes the containing block of
    // a fixed element; measure where 0,0 lands and place relative to that.
    const applied = { left: menu.style.left, top: menu.style.top };
    menu.style.left = '0px';
    menu.style.top = '0px';
    const origin = menu.getBoundingClientRect();
    // Put back what React last wrote, or React would not rewrite an unchanged value.
    menu.style.left = applied.left;
    menu.style.top = applied.top;
    const height = menu.offsetHeight;
    const width = menu.offsetWidth;
    const below = rect.bottom + OFFSET;
    const top = below + height > window.innerHeight && rect.top - OFFSET - height >= 0 ? rect.top - OFFSET - height : below;
    const end = position === 'bottom-end';
    const left = end ? rect.right - width : rect.left;
    setPlace({ top: top - origin.top, left: Math.max(OFFSET, Math.min(left, window.innerWidth - width - OFFSET)) - origin.left });
  }, [position]);

  useLayoutEffect(() => {
    if (!opened) return undefined;
    reposition();
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    return () => {
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
    };
  }, [opened, reposition]);

  // The dropdown stays hidden until its placement renders, so focus moves in after that.
  useLayoutEffect(() => {
    if (!opened || place.visibility === 'hidden' || !userOpened.current) return;
    userOpened.current = false;
    dropdown.current?.querySelector<HTMLElement>(ITEM)?.focus();
  }, [opened, place]);

  useEffect(() => {
    if (!opened) return undefined;
    const onPointerDown = (event: MouseEvent) => {
      const at = event.target as Node;
      if (dropdown.current?.contains(at) || trigger.current?.contains(at)) return;
      close(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [opened, close]);

  const { closeThen } = useOverlayHistory(opened, () => close(false));

  const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = [...(dropdown.current?.querySelectorAll<HTMLElement>(ITEM) ?? [])];
    const index = items.indexOf(document.activeElement as HTMLElement);
    const move = (next: number) => {
      event.preventDefault();
      items[(next + items.length) % items.length]?.focus();
    };
    switch (event.key) {
      case 'ArrowDown': move(index + 1); break;
      case 'ArrowUp': move(index - 1); break;
      case 'Home': move(0); break;
      case 'End': move(items.length - 1); break;
      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        close();
        break;
      case 'Tab':
        close(false);
        break;
      default:
    }
  };

  const targetProps: MenuTargetProps = {
    ref: setTrigger,
    onPress: () => (opened ? close(false) : open()),
    'aria-haspopup': 'menu',
    'aria-expanded': opened,
    'aria-controls': opened ? menuId : undefined,
  };

  return (
    <>
      {/* Render-prop target must accept the trigger ref callback; the ref is not read here. */}
      {/* eslint-disable-next-line react-hooks/refs -- Menu target API passes setTrigger without reading trigger.current */}
      {target(targetProps)}
      {opened
        ? createPortal(
          <div
            ref={dropdown}
            id={menuId}
            role="menu"
            aria-labelledby={triggerLabelId}
            data-ui={dropdownWebHook ? `menu-dropdown ${dropdownWebHook}` : 'menu-dropdown'}
            style={{ ...dropdownStyle, ...place }}
            onKeyDown={onMenuKeyDown}
          >
            <MenuContext.Provider value={{ close, closeThen }}>{children}</MenuContext.Provider>
          </div>,
          portalTarget ?? document.body,
        )
        : null}
    </>
  );
}

/** One action in a Menu. It closes the menu, returns focus to the target, then runs. */
export function MenuItem({ children, onPress, to, color, disabled = false, leftSection, rightSection, webHook, 'aria-expanded': ariaExpanded, 'aria-controls': ariaControls }: MenuItemProps) {
  const menu = useContext(MenuContext);
  const navigate = useAppNavigate();
  const [hovered, setHovered] = useState(false);
  const activate = () => {
    if (disabled) return;
    const run = () => {
      if (to !== undefined && navigate) navigate(to);
      else onPress?.();
    };
    if (!menu) {
      run();
      return;
    }
    menu.close();
    menu.closeThen(run);
  };
  const style: CSSProperties = {
    ...itemStyle,
    color: disabled ? 'var(--stock-color-disabled-color)' : color ? `var(--stock-color-${color}-6)` : 'var(--stock-color-text)',
    background: hovered && !disabled ? (color ? `var(--stock-color-${color}-light-hover)` : 'var(--ui-menu-item-hover)') : 'transparent',
    cursor: disabled ? 'not-allowed' : 'pointer',
    opacity: disabled ? 0.6 : 1,
  };
  const common = {
    role: 'menuitem',
    tabIndex: -1,
    'aria-disabled': disabled || undefined,
    'aria-expanded': ariaExpanded,
    'aria-controls': ariaControls,
    'data-ui': webHook ? `menu-item ${webHook}` : 'menu-item',
    'data-ui-focus': '',
    style,
    onMouseEnter: () => setHovered(true),
    onMouseLeave: () => setHovered(false),
    onFocus: () => setHovered(true),
    onBlur: () => setHovered(false),
  } as const;
  const content = (
    <>
      {leftSection ? <span style={sectionStyle}>{leftSection}</span> : null}
      <span style={labelStyle}>{children}</span>
      {rightSection ? <span style={rightSectionStyle}>{rightSection}</span> : null}
    </>
  );
  if (to !== undefined) {
    return (
      <a
        {...common}
        href={to}
        onClick={(event) => {
          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !navigate) return;
          event.preventDefault();
          activate();
        }}
      >
        {content}
      </a>
    );
  }
  return (
    <button {...common} type="button" onClick={activate}>
      {content}
    </button>
  );
}

/** A quiet heading over a group of items. */
export function MenuLabel({ children, webHook }: { children?: ReactNode; webHook?: string }) {
  return <div data-ui={webHook ? `menu-label ${webHook}` : 'menu-label'} style={menuLabelStyle}>{children}</div>;
}

/** A rule between groups of items. */
export function MenuDivider() {
  return <div role="separator" data-ui="menu-divider" style={dividerStyle} />;
}

const dropdownStyle: CSSProperties = {
  position: 'fixed',
  zIndex: 300,
  maxWidth: 'calc(100vw - 16px)',
  padding: 'calc(0.25rem * var(--stock-scale))',
  background: 'var(--ui-popover-bg)',
  border: '1px solid var(--ui-popover-border)',
  borderRadius: 'var(--stock-radius-default)',
  boxShadow: 'var(--stock-shadow-md)',
  color: 'var(--stock-color-text)',
};
const itemStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  width: '100%',
  boxSizing: 'border-box',
  padding: 'calc(var(--stock-spacing-xs) / 1.5) var(--stock-spacing-sm)',
  border: 0,
  borderRadius: 'var(--stock-radius-default)',
  font: 'inherit',
  fontSize: 'var(--stock-font-size-sm)',
  lineHeight: 'var(--stock-line-height)',
  textAlign: 'left',
  textDecoration: 'none',
  userSelect: 'none',
  WebkitTapHighlightColor: 'transparent',
};
const sectionStyle: CSSProperties = { display: 'flex', alignItems: 'center', marginInlineEnd: 'var(--stock-spacing-xs)' };
const labelStyle: CSSProperties = { flex: 1, minWidth: 0 };
const rightSectionStyle: CSSProperties = { display: 'flex', alignItems: 'center', flex: 'none', marginInlineStart: 'var(--stock-spacing-xs)' };
const menuLabelStyle: CSSProperties = {
  padding: 'calc(var(--stock-spacing-xs) / 2) var(--stock-spacing-sm)',
  color: 'var(--stock-color-dimmed)',
  fontSize: 'var(--stock-font-size-xs)',
  fontWeight: 'var(--stock-font-weight-medium)',
  cursor: 'default',
};
const dividerStyle: CSSProperties = {
  margin: 'calc(0.25rem * var(--stock-scale)) 0',
  border: 0,
  borderTop: 'calc(0.0625rem * var(--stock-scale)) solid',
  borderColor: 'var(--ui-popover-border)',
};
