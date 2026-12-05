// The demo's component kit built on Tamagui 3. Its theme is generated from the
// app's own nativeTheme values, so the colors and sizes stay defined in one place.
import { useEffect, useSyncExternalStore, type ReactNode } from 'react'
import { animations } from './animations'
import { FILLED_INK, NATIVE_THEME } from '@stockbot/ui/theme/nativeTheme'
import {
  Input,
  Sheet,
  Text as TText,
  TamaguiProvider,
  XStack,
  YStack,
  createFont,
  createTamagui,
  createTokens,
} from 'tamagui'

export const KIT_NAME = 'tamagui'

type Scheme = 'light' | 'dark'
type Size = 'xs' | 'sm' | 'md' | 'lg' | 'xl'
const SIZES: Size[] = ['xs', 'sm', 'md', 'lg', 'xl']

const camel = (name: string) => name.replace(/^--stock-/, '').replace(/-([a-z0-9])/g, (_, char: string) => char.toUpperCase())

function themeFor(scheme: Scheme) {
  return Object.fromEntries(Object.entries(NATIVE_THEME[scheme].colors).map(([name, value]) => [camel(name), value]))
}

const lengths = NATIVE_THEME.light.lengths
const sized = (prefix: string) => Object.fromEntries(SIZES.map((key, index) => [key, lengths[`--stock-${prefix}-${key}` as keyof typeof lengths]]).concat([['0', 0]])) as Record<string, number>
void SIZES

const font = createFont({
  family: 'System',
  size: Object.fromEntries(SIZES.map((key) => [key, lengths[`--stock-font-size-${key}` as keyof typeof lengths]])),
  lineHeight: Object.fromEntries(SIZES.map((key) => [key, Math.round(lengths[`--stock-font-size-${key}` as keyof typeof lengths] * 1.4)])),
  weight: { 4: '400', 6: '600' },
  letterSpacing: { 4: 0 },
})

const tokens = createTokens({
  size: sized('spacing'),
  space: { ...sized('spacing'), '-xs': -lengths['--stock-spacing-xs'] } as Record<string, number>,
  radius: { ...sized('radius'), full: 999 },
  zIndex: { 0: 0, 1: 100, 2: 200 },
  color: {},
})

const config = createTamagui({
  tokens,
  fonts: { body: font, heading: font },
  themes: { light: themeFor('light'), dark: themeFor('dark') },
  animations,
  defaultFont: 'body',
  settings: { disableSSR: true },
})

export function KitProvider({ scheme, children }: { scheme: Scheme; children: ReactNode }) {
  return <TamaguiProvider config={config} defaultTheme={scheme}>{children}</TamaguiProvider>
}

type ColorName = 'teal' | 'red' | 'blue' | 'gray' | 'dark' | 'yellow' | 'orange' | 'green' | 'indigo' | 'amber'
type Variant = 'filled' | 'light' | 'outline' | 'subtle' | 'default'
const cap = (name: string) => name.charAt(0).toUpperCase() + name.slice(1)
const ink = (color: ColorName) => (FILLED_INK[color] === 'black' ? '$colorBlack' : '$colorWhite')

// ---- Layout ----
interface LayoutProps { gap?: Size | number; align?: 'flex-start' | 'center' | 'flex-end' | 'stretch'; justify?: 'flex-start' | 'center' | 'flex-end' | 'space-between'; children?: ReactNode }
const gapToken = (gap: Size | number | undefined) => (gap === undefined ? undefined : typeof gap === 'number' ? gap : (`$${gap}` as const))

export function Stack({ gap, align, justify, children }: LayoutProps) {
  return <YStack gap={gapToken(gap)} alignItems={align} justifyContent={justify}>{children}</YStack>
}

export function Group({ gap = 'md', align, justify, wrap, children }: LayoutProps & { wrap?: 'wrap' | 'nowrap' }) {
  return <XStack gap={gapToken(gap)} alignItems={align} justifyContent={justify} flexWrap={wrap}>{children}</XStack>
}

// ---- Text ----
export function Text({ size = 'md', c, fw, children }: { size?: Size; c?: 'dimmed' | 'red' | 'teal'; fw?: number; children?: ReactNode }) {
  const color = c === 'dimmed' ? '$colorDimmed' : c === 'red' ? '$colorError' : c === 'teal' ? '$colorTealText' : '$colorText'
  return <TText color={color} fontSize={`$${size}`} lineHeight={`$${size}`} fontWeight={fw === undefined ? undefined : (String(fw) as '600')}>{children}</TText>
}

export function Title({ order = 1, children }: { order?: 1 | 2 | 3 | 4 | 5 | 6; children?: ReactNode }) {
  const size: Size = order <= 2 ? 'xl' : order === 3 ? 'lg' : 'md'
  return <TText role="heading" color="$colorText" fontSize={`$${size}`} lineHeight={`$${size}`} fontWeight="600">{children}</TText>
}

// ---- Button ----
const BUTTON_PAD: Record<string, { v: Size; h: Size; font: Size }> = { xs: { v: 'xs', h: 'sm', font: 'xs' }, sm: { v: 'xs', h: 'md', font: 'sm' }, md: { v: 'sm', h: 'md', font: 'sm' } }

export function Button({ children, onPress, variant = 'filled', color = 'teal', size = 'md', disabled }: { children?: ReactNode; onPress?: () => void; variant?: Variant; color?: ColorName; size?: 'xs' | 'sm' | 'md'; disabled?: boolean }) {
  const key = cap(color)
  const pad = BUTTON_PAD[size] ?? BUTTON_PAD['md']!
  const palette = {
    filled: { bg: `$color${key}Filled`, hover: `$color${key}FilledHover`, fg: ink(color), bd: 'transparent' },
    light: { bg: `$color${key}Light`, hover: `$color${key}LightHover`, fg: `$color${key}LightColor`, bd: 'transparent' },
    outline: { bg: 'transparent', hover: `$color${key}OutlineHover`, fg: `$color${key}Outline`, bd: `$color${key}Outline` },
    subtle: { bg: 'transparent', hover: `$color${key}LightHover`, fg: `$color${key}LightColor`, bd: 'transparent' },
    default: { bg: '$colorDefault', hover: '$colorDefaultHover', fg: '$colorDefaultColor', bd: '$colorDefaultBorder' },
  }[variant]
  return (
    <XStack
      role="button"
      onPress={disabled ? undefined : onPress}
      opacity={disabled ? 0.5 : 1}
      backgroundColor={palette.bg as '$colorBody'}
      borderColor={palette.bd as '$colorBody'}
      borderWidth={1}
      borderRadius="$md"
      paddingVertical={`$${pad.v}`}
      paddingHorizontal={`$${pad.h}`}
      alignItems="center"
      justifyContent="center"
      pressStyle={{ backgroundColor: palette.hover as '$colorBody' }}
    >
      <TText color={palette.fg as '$colorText'} fontSize={`$${pad.font}`} fontWeight="600">{children}</TText>
    </XStack>
  )
}

// ---- Badge, Card ----
export function Badge({ children, color = 'gray', size = 'sm' }: { children?: ReactNode; color?: ColorName; size?: 'xs' | 'sm' | 'md' }) {
  const key = cap(color)
  return (
    <XStack backgroundColor={`$color${key}Light` as '$colorBody'} borderRadius="$xl" paddingHorizontal="$xs" paddingVertical={2} alignItems="center">
      <TText color={`$color${key}LightColor` as '$colorText'} fontSize={size === 'xs' ? '$xs' : '$xs'} fontWeight="600">{children}</TText>
    </XStack>
  )
}

export function Card({ children, withBorder }: { children?: ReactNode; withBorder?: boolean }) {
  return (
    <YStack backgroundColor="$colorBody" borderRadius="$md" padding="$md" borderWidth={withBorder ? 1 : 0} borderColor="$colorDefaultBorder">
      {children}
    </YStack>
  )
}

// ---- TextInput ----
export function TextInput({ value, onChangeText, placeholder, 'aria-label': ariaLabel }: { value: string; onChangeText: (text: string) => void; placeholder?: string; 'aria-label'?: string }) {
  return (
    <Input
      value={value}
      onChangeText={onChangeText}
      placeholder={placeholder}
      aria-label={ariaLabel}
      placeholderTextColor="$colorPlaceholder"
      color="$colorText"
      backgroundColor="$colorBody"
      borderColor="$colorDefaultBorder"
      borderWidth={1}
      borderRadius="$md"
      paddingHorizontal="$sm"
      height={36}
    />
  )
}

// ---- Tabs ----
export function Tabs({ data, value, onChange }: { data: { value: string; label: string; rightSection?: ReactNode }[]; value: string; onChange: (value: string) => void; grow?: boolean }) {
  return (
    <XStack role="tablist" borderBottomWidth={1} borderBottomColor="$colorDefaultBorder">
      {data.map((tab) => {
        const active = tab.value === value
        return (
          <XStack
            key={tab.value}
            flex={1}
            role="tab"
            aria-selected={active}
            onPress={() => onChange(tab.value)}
            gap="$xs"
            paddingVertical="$sm"
            alignItems="center"
            justifyContent="center"
            borderBottomWidth={2}
            borderBottomColor={active ? '$primaryColorFilled' : 'transparent'}
            marginBottom={-1}
          >
            <TText color="$colorText" fontSize="$sm">{tab.label}</TText>
            {tab.rightSection}
          </XStack>
        )
      })}
    </XStack>
  )
}

// ---- Modal as a bottom sheet ----
export function Modal({ opened, onClose, title, children }: { opened: boolean; onClose: () => void; title?: string; children?: ReactNode }) {
  return (
    <Sheet open={opened} onOpenChange={(open: boolean) => { if (!open) onClose() }} snapPoints={[55]} dismissOnSnapToBottom animation="quick" zIndex={200}>
      <Sheet.Overlay backgroundColor="black" opacity={0.5} />
      <Sheet.Handle />
      <Sheet.Frame backgroundColor="$colorBody" padding="$md" gap="$sm">
        {title ? <Title order={4}>{title}</Title> : null}
        {children}
      </Sheet.Frame>
    </Sheet>
  )
}

// ---- Toasts ----
interface ToastEntry { id: number; title?: string; message: string }
let toasts: ToastEntry[] = []
let serial = 0
const listeners = new Set<() => void>()
const publish = (next: ToastEntry[]) => { toasts = next; listeners.forEach((listener) => listener()) }

export function showToast({ title, message }: { title?: string; message: string; color?: ColorName }) {
  serial += 1
  const id = serial
  publish([...toasts, { id, title, message }].slice(-5))
  setTimeout(() => publish(toasts.filter((toast) => toast.id !== id)), 4000)
}

export function ToastLayer() {
  const current = useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener) } }, () => toasts)
  useEffect(() => () => publish([]), [])
  return (
    <YStack position="absolute" left="$md" right="$md" bottom="$md" gap="$xs" pointerEvents="box-none">
      {current.map((toast) => (
        <XStack key={toast.id} role="alert" backgroundColor="$colorBody" borderRadius="$md" borderLeftWidth={4} borderLeftColor="$primaryColorFilled" padding="$sm" shadowColor="black" shadowOpacity={0.2} shadowRadius={6} elevation={4}>
          <YStack flex={1}>
            {toast.title ? <TText color="$colorText" fontSize="$sm" fontWeight="600">{toast.title}</TText> : null}
            <TText color="$colorDimmed" fontSize="$sm">{toast.message}</TText>
          </YStack>
        </XStack>
      ))}
    </YStack>
  )
}
