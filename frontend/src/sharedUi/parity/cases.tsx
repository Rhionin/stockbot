import { useState, type ReactNode } from 'react';
import * as M from '@mantine/core';
import * as U from '@stockbot/ui/primitives';
import { ProcessingScanCard } from '../../components/queue/ProcessingScanCard';

export interface ParityCase {
  name: string;
  mantine: ReactNode;
  shared: ReactNode;
  /** Animated or transitional pixels; compare styles and size only. */
  skipPixels?: boolean;
  /** Share of pixels allowed to differ; icons anti-alias a sub-pixel apart. Defaults to 0.2%. */
  pixelTolerance?: number;
}

const noop = () => {};

/** A frame that holds a modal's fixed-position overlay, so two modals can sit side by side. */
// eslint-disable-next-line react-refresh/only-export-components -- parity fixtures, not an app module
function Contained({ children }: { children: (target: HTMLElement) => ReactNode }) {
  const [frame, setFrame] = useState<HTMLElement | null>(null);
  return (
    <div
      ref={setFrame}
      style={{ position: 'relative', transform: 'translate(0)', height: 300, overflow: 'hidden', background: 'var(--mantine-color-body)', color: 'var(--mantine-color-text)' }}
    >
      {frame ? children(frame) : null}
    </div>
  );
}
const body = 'This first scan is a snapshot of what is already here.';

// eslint-disable-next-line react-refresh/only-export-components -- parity fixtures, not an app module
function Pencil() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <path fill="currentColor" d="M3 17.25V21h3.75L17.8 9.94l-3.75-3.75L3 17.25zM20.7 7.04a1 1 0 0 0 0-1.41l-2.33-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.82-1.83z" />
    </svg>
  );
}

export const PARITY_CASES: ParityCase[] = [
  ...(['xs', 'sm', 'md'] as const).map((size) => ({
    name: `text-${size}`,
    mantine: <M.Text size={size}>Checking the open food database…</M.Text>,
    shared: <U.Text size={size}>Checking the open food database…</U.Text>,
  })),
  {
    name: 'text-dimmed-xs',
    mantine: <M.Text size="xs" c="dimmed">Barcode: 0123456789012</M.Text>,
    shared: <U.Text size="xs" c="dimmed">Barcode: 0123456789012</U.Text>,
  },
  {
    name: 'text-red-sm-mt',
    mantine: <M.Text size="sm" c="red" mt="xs">Unable to finish the opening scan.</M.Text>,
    shared: <U.Text size="sm" c="red" mt="xs">Unable to finish the opening scan.</U.Text>,
  },
  {
    name: 'text-sm-bold',
    mantine: <M.Text size="sm" fw={600}>These products have their own supply setting.</M.Text>,
    shared: <U.Text size="sm" fw={600}>These products have their own supply setting.</U.Text>,
  },
  {
    name: 'text-teal-center',
    mantine: <M.Text c="teal" ta="center">Centered teal</M.Text>,
    shared: <U.Text c="teal" ta="center">Centered teal</U.Text>,
  },
  {
    name: 'title-3-sm',
    mantine: <M.Title order={3} size="sm" mb={0}>Looking up product</M.Title>,
    shared: <U.Title order={3} size="sm" mb={0}>Looking up product</U.Title>,
  },
  ...([2, 3, 4] as const).map((order) => ({
    name: `title-${order}`,
    mantine: <M.Title order={order}>Household devices</M.Title>,
    shared: <U.Title order={order}>Household devices</U.Title>,
  })),
  {
    name: 'title-1-size-h3',
    mantine: <M.Title order={1} size="h3">Settings</M.Title>,
    shared: <U.Title order={1} size="h3">Settings</U.Title>,
  },
  {
    name: 'title-2-size-h4',
    mantine: <M.Title order={2} size="h4">First API calls</M.Title>,
    shared: <U.Title order={2} size="h4">First API calls</U.Title>,
  },
  {
    name: 'stack-gap-0',
    mantine: <M.Stack gap={0}><M.Text size="xs">One</M.Text><M.Text size="xs">Two</M.Text></M.Stack>,
    shared: <U.Stack gap={0}><U.Text size="xs">One</U.Text><U.Text size="xs">Two</U.Text></U.Stack>,
  },
  {
    name: 'stack-gap-4',
    mantine: <M.Stack gap={4}><M.Text size="sm">One</M.Text><M.Text size="sm">Two</M.Text></M.Stack>,
    shared: <U.Stack gap={4}><U.Text size="sm">One</U.Text><U.Text size="sm">Two</U.Text></U.Stack>,
  },
  {
    name: 'group-xs-wrap',
    mantine: (
      <M.Group gap="xs" wrap="wrap">
        {['Keep group', 'Keep each', 'Use the product setting'].map((label) => (
          <M.Button key={label} size="xs" variant="light">{label}</M.Button>
        ))}
        <M.Button size="xs" variant="default">Cancel</M.Button>
      </M.Group>
    ),
    shared: (
      <U.Group gap="xs" wrap="wrap">
        {['Keep group', 'Keep each', 'Use the product setting'].map((label) => (
          <U.Button key={label} size="xs" variant="light" onPress={noop}>{label}</U.Button>
        ))}
        <U.Button size="xs" variant="default" onPress={noop}>Cancel</U.Button>
      </U.Group>
    ),
  },
  ...(
    [
      ['filled', undefined, 'sm'],
      ['filled', 'red', 'sm'],
      ['filled', undefined, 'xs'],
      ['light', undefined, 'xs'],
      ['light', 'red', 'sm'],
      ['default', undefined, 'sm'],
      ['default', undefined, 'xs'],
      ['subtle', undefined, 'sm'],
      ['subtle', 'red', 'xs'],
      ['outline', undefined, 'sm'],
      ['filled', undefined, 'compact-sm'],
      ['filled', undefined, 'md'],
    ] as const
  ).map(([variant, color, size]) => ({
    name: `button-${variant}-${color ?? 'primary'}-${size}`,
    mantine: <M.Group><M.Button variant={variant} color={color} size={size}>This scan is complete</M.Button></M.Group>,
    shared: <U.Group><U.Button variant={variant} color={color} size={size} onPress={noop}>This scan is complete</U.Button></U.Group>,
  })),
  {
    name: 'button-disabled',
    mantine: <M.Group><M.Button disabled>Saved</M.Button></M.Group>,
    shared: <U.Group><U.Button disabled onPress={noop}>Saved</U.Button></U.Group>,
  },
  {
    name: 'button-loading',
    mantine: <M.Group><M.Button size="xs" loading>This scan is complete</M.Button></M.Group>,
    shared: <U.Group><U.Button size="xs" loading onPress={noop}>This scan is complete</U.Button></U.Group>,
    skipPixels: true,
  },
  {
    name: 'button-full-width',
    mantine: <M.Button fullWidth variant="light">Add to list</M.Button>,
    shared: <U.Button fullWidth variant="light" onPress={noop}>Add to list</U.Button>,
  },
  ...(
    [
      ['xs', 'light', undefined],
      ['sm', 'filled', undefined],
      ['sm', 'light', 'red'],
      ['md', 'outline', 'gray'],
      ['lg', 'filled', 'yellow'],
    ] as const
  ).map(([size, variant, color]) => ({
    name: `badge-${size}-${variant}-${color ?? 'primary'}`,
    mantine: <M.Badge size={size} variant={variant} color={color}>Open Food Facts</M.Badge>,
    shared: <U.Badge size={size} variant={variant} color={color}>Open Food Facts</U.Badge>,
  })),
  {
    name: 'alert-blue-title',
    mantine: (
      <M.Alert color="blue" title="Opening inventory">
        <M.Text size="sm">{body}</M.Text>
      </M.Alert>
    ),
    shared: (
      <U.Alert color="blue" title="Opening inventory">
        <U.Text size="sm">{body}</U.Text>
      </U.Alert>
    ),
  },
  {
    name: 'alert-red-plain',
    mantine: <M.Alert color="red">Could not reach the server.</M.Alert>,
    shared: <U.Alert color="red">Could not reach the server.</U.Alert>,
  },
  {
    name: 'alert-red-py-xs',
    mantine: <M.Alert color="red" py="xs">Unable to save the default rule.</M.Alert>,
    shared: <U.Alert color="red" py="xs">Unable to save the default rule.</U.Alert>,
  },
  {
    name: 'alert-yellow-title-only',
    mantine: <M.Alert color="yellow" title="Partial batch" />,
    shared: <U.Alert color="yellow" title="Partial batch" />,
  },
  {
    name: 'card-scan',
    mantine: (
      <M.Card component="article" withBorder padding="xs" radius="md">
        <M.Group gap="xs" wrap="nowrap" align="center">
          <M.Stack gap={0}>
            <M.Title order={3} size="sm" mb={0}>Looking up product</M.Title>
            <M.Text size="xs" c="dimmed">Barcode: 0123456789012</M.Text>
          </M.Stack>
        </M.Group>
      </M.Card>
    ),
    shared: (
      <U.Card role="article" withBorder padding="xs" radius="md">
        <U.Group gap="xs" wrap="nowrap" align="center">
          <U.Stack gap={0}>
            <U.Title order={3} size="sm" mb={0}>Looking up product</U.Title>
            <U.Text size="xs" c="dimmed">Barcode: 0123456789012</U.Text>
          </U.Stack>
        </U.Group>
      </U.Card>
    ),
  },
  {
    // Migrated component against its last Mantine markup (index.css then
    // sized the title with .processing-scan-card .mantine-Title-root).
    name: 'processing-scan-card',
    mantine: (
      <M.Card component="article" withBorder padding="xs" radius="md" aria-busy="true">
        <M.Group gap="xs" wrap="nowrap" align="center">
          <M.Loader size="xs" />
          <M.Stack gap={0}>
            <M.Title order={3} size="sm" mb={0} style={{ fontSize: '0.92rem', lineHeight: 1.25 }}>Looking up product</M.Title>
            <M.Text size="xs" c="dimmed">Barcode: {'0123456789012'}</M.Text>
            <M.Text size="xs">Checking the open food database…</M.Text>
          </M.Stack>
        </M.Group>
      </M.Card>
    ),
    shared: <ProcessingScanCard notice={{ barcode: '0123456789012' } as never} />,
    skipPixels: true,
  },
  {
    name: 'button-touch-target',
    mantine: <M.Group><M.Button style={{ minHeight: 44, minWidth: 44 }} variant="default">Print wall barcodes</M.Button></M.Group>,
    shared: <U.Group><U.Button style={{ minHeight: 44, minWidth: 44 }} variant="default" onPress={noop}>Print wall barcodes</U.Button></U.Group>,
  },
  {
    name: 'stack-maw',
    mantine: <M.Stack maw={200} gap="lg"><M.Text>Devices are listed here for the whole household.</M.Text></M.Stack>,
    shared: <U.Stack maw={200} gap="lg"><U.Text>Devices are listed here for the whole household.</U.Text></U.Stack>,
  },
  {
    name: 'textinput-label-sm',
    mantine: <M.TextInput label="Name" />,
    shared: <U.TextInput label="Name" value="" onChangeText={noop} />,
  },
  {
    name: 'textinput-lg-required-email',
    mantine: <M.TextInput label="Email" type="email" size="lg" required />,
    shared: <U.TextInput label="Email" type="email" size="lg" required value="" onChangeText={noop} />,
  },
  {
    name: 'textinput-filled',
    mantine: <M.TextInput label="Household name" defaultValue="Ada Lovelace" />,
    shared: <U.TextInput label="Household name" value="Ada Lovelace" onChangeText={noop} />,
  },
  {
    name: 'textinput-placeholder',
    mantine: <M.TextInput placeholder="Search products" />,
    shared: <U.TextInput placeholder="Search products" value="" onChangeText={noop} />,
  },
  {
    name: 'textinput-description-error',
    mantine: <M.TextInput label="Email" description="Used to sign in" error="Enter an email address" />,
    shared: <U.TextInput label="Email" description="Used to sign in" error="Enter an email address" value="" onChangeText={noop} />,
  },
  {
    name: 'textinput-disabled',
    mantine: <M.TextInput label="Name" defaultValue="Ada" disabled />,
    shared: <U.TextInput label="Name" value="Ada" disabled onChangeText={noop} />,
  },
  {
    name: 'textinput-touch',
    // The invite page's phone rule: min-height 44px on the field, nothing else.
    mantine: <M.TextInput label="Name" defaultValue="Ada" styles={{ input: { minHeight: 44 } }} />,
    shared: <U.TextInput label="Name" value="Ada" touch onChangeText={noop} />,
  },
  {
    name: 'passwordinput-sm',
    mantine: <M.PasswordInput label="Password" />,
    shared: <U.PasswordInput label="Password" value="" onChangeText={noop} />,
  },
  {
    name: 'passwordinput-lg-required',
    mantine: <M.PasswordInput label="Password" size="lg" required autoComplete="current-password" />,
    shared: <U.PasswordInput label="Password" size="lg" required autoComplete="current-password" value="" onChangeText={noop} />,
  },
  {
    name: 'passwordinput-disabled',
    mantine: <M.PasswordInput label="Password" disabled />,
    shared: <U.PasswordInput label="Password" disabled value="" onChangeText={noop} />,
  },
  {
    name: 'radiogroup',
    mantine: (
      <M.Radio.Group label="When a new item shows up" value="auto">
        <M.Stack gap="xs" mt="xs">
          <M.Radio value="auto" label="Restock it automatically" />
          <M.Radio value="ask" label="Ask before restocking new items" />
        </M.Stack>
      </M.Radio.Group>
    ),
    shared: (
      <U.RadioGroup label="When a new item shows up" value="auto" onChange={noop}>
        <U.Stack gap="xs" mt="xs">
          <U.Radio value="auto" label="Restock it automatically" />
          <U.Radio value="ask" label="Ask before restocking new items" />
        </U.Stack>
      </U.RadioGroup>
    ),
  },
  {
    name: 'radiogroup-disabled',
    mantine: (
      <M.Radio.Group value="ask">
        <M.Stack gap="xs">
          <M.Radio value="auto" label="Restock it automatically" disabled />
          <M.Radio value="ask" label="Ask before restocking new items" disabled />
        </M.Stack>
      </M.Radio.Group>
    ),
    shared: (
      <U.RadioGroup value="ask" onChange={noop}>
        <U.Stack gap="xs">
          <U.Radio value="auto" label="Restock it automatically" disabled />
          <U.Radio value="ask" label="Ask before restocking new items" disabled />
        </U.Stack>
      </U.RadioGroup>
    ),
  },
  ...(
    [
      ['unchecked-sm', 'sm', false, false],
      ['checked-sm', 'sm', true, false],
      ['checked-xs', 'xs', true, false],
      ['unchecked-disabled', 'sm', false, true],
      ['checked-disabled', 'sm', true, true],
    ] as const
  ).map(([name, size, checked, disabled]) => ({
    name: `checkbox-${name}`,
    mantine: <M.Checkbox size={size} checked={checked} disabled={disabled} label="Select all" onChange={noop} />,
    shared: <U.Checkbox size={size} checked={checked} disabled={disabled} label="Select all" onChange={noop} />,
    pixelTolerance: checked ? 0.005 : undefined,
  })),
  {
    name: 'checkbox-no-label',
    mantine: <M.Group><M.Checkbox aria-label="Select milk" checked onChange={noop} /></M.Group>,
    shared: <U.Group><U.Checkbox aria-label="Select milk" checked onChange={noop} /></U.Group>,
    pixelTolerance: 0.005,
  },
  ...(
    [
      ['md-title', { size: 'md', title: 'Add item instance' }],
      ['sm-title', { size: 'sm', title: 'Remove this store app' }],
      ['lg-title', { size: 'lg', title: 'Wipe inventory' }],
      ['no-title', { size: 'md', title: undefined }],
      ['centered', { size: 'sm', title: 'Confirm', centered: true }],
    ] as const
  ).map(([name, props]) => ({
    name: `modal-${name}`,
    mantine: (
      <Contained>
        {(target) => (
          <M.Modal
            opened
            onClose={noop}
            size={props.size}
            title={props.title}
            centered={'centered' in props ? props.centered : false}
            portalProps={{ target }}
            transitionProps={{ duration: 0 }}
            withCloseButton={props.title !== undefined}
          >
            <M.Text size="sm">This first scan is a snapshot of what is already here.</M.Text>
            <M.Button mt="sm">Save</M.Button>
          </M.Modal>
        )}
      </Contained>
    ),
    shared: (
      <Contained>
        {(target) => (
          <U.Modal
            opened
            onClose={noop}
            size={props.size}
            title={props.title}
            centered={'centered' in props ? props.centered : false}
            portalTarget={target}
            withCloseButton={props.title !== undefined}
          >
            <U.Text size="sm">This first scan is a snapshot of what is already here.</U.Text>
            <U.Button mt="sm" onPress={noop}>Save</U.Button>
          </U.Modal>
        )}
      </Contained>
    ),
    pixelTolerance: 0.01,
  })),
  ...(
    [
      ['subtle', 'gray', 'md'],
      ['subtle', 'dark', 'md'],
      ['filled', undefined, 'sm'],
      ['light', 'red', 'lg'],
      ['default', undefined, 'md'],
    ] as const
  ).map(([variant, color, size]) => ({
    name: `action-icon-${variant}-${color ?? 'primary'}-${size}`,
    mantine: <M.Group><M.ActionIcon variant={variant} color={color} size={size} aria-label="Rename"><Pencil /></M.ActionIcon></M.Group>,
    shared: <U.Group><U.ActionIcon variant={variant} color={color} size={size} aria-label="Rename" onPress={noop}><Pencil /></U.ActionIcon></U.Group>,
    pixelTolerance: 0.01,
  })),
  {
    name: 'close-button',
    mantine: <M.Group><M.CloseButton aria-label="Close" /></M.Group>,
    shared: <U.Group><U.CloseButton onPress={noop} /></U.Group>,
    pixelTolerance: 0.01,
  },
  ...([true, false] as const).map((checked) => ({
    name: `switch-${checked ? 'on' : 'off'}`,
    mantine: <M.Switch label="Let me contribute products I type in" checked={checked} onChange={noop} />,
    shared: <U.Switch label="Let me contribute products I type in" checked={checked} onChange={noop} />,
    // The thumb's dot is a gradient here and a pseudo-element in Mantine; its edge anti-aliases differently.
    pixelTolerance: 0.004,
  })),
  {
    name: 'segmented-control',
    mantine: (
      <M.SegmentedControl
        value="months"
        onChange={noop}
        data={[{ value: 'months', label: 'Months of supply' }, { value: 'amount', label: 'Fixed amount' }]}
      />
    ),
    shared: (
      <U.SegmentedControl
        value="months"
        onChange={noop}
        data={[{ value: 'months', label: 'Months of supply' }, { value: 'amount', label: 'Fixed amount' }]}
      />
    ),
  },
  {
    name: 'number-input',
    mantine: <M.NumberInput label="Months" description="0 means don't restock." value={3} onChange={noop} hideControls />,
    shared: <U.NumberInput label="Months" description="0 means don't restock." value={3} onChange={noop} hideControls />,
  },
  {
    name: 'radio-description',
    mantine: (
      <M.Radio.Group label="When an item is scanned" description="Scans wait until you confirm them." value="queue" onChange={noop}>
        <M.Stack gap="xs" mt="xs">
          <M.Radio value="queue" label="Require review" description="Scans wait in the Scan Queue." />
          <M.Radio value="immediate" label="Adjust stock immediately" />
        </M.Stack>
      </M.Radio.Group>
    ),
    shared: (
      <U.RadioGroup label="When an item is scanned" description="Scans wait until you confirm them." value="queue" onChange={noop}>
        <U.Stack gap="xs" mt="xs">
          <U.Radio value="queue" label="Require review" description="Scans wait in the Scan Queue." />
          <U.Radio value="immediate" label="Adjust stock immediately" />
        </U.Stack>
      </U.RadioGroup>
    ),
    pixelTolerance: 0.01,
  },
  ...(
    [
      ['bottom', 'md'],
      ['bottom', 'sm'],
      ['right', 'xs'],
    ] as const
  ).map(([position, size]) => ({
    name: `drawer-${position}-${size}`,
    mantine: (
      <Contained>
        {(target) => (
          <M.Drawer.Root opened onClose={noop} position={position} size={size} portalProps={{ target }} transitionProps={{ duration: 0 }}>
            <M.Drawer.Overlay />
            <M.Drawer.Content>
              <M.Drawer.Header component="div">
                <M.Drawer.Title>Find an item</M.Drawer.Title>
                <M.Drawer.CloseButton aria-label="Close" />
              </M.Drawer.Header>
              <M.Drawer.Body>
                <M.Text size="sm">{body}</M.Text>
              </M.Drawer.Body>
            </M.Drawer.Content>
          </M.Drawer.Root>
        )}
      </Contained>
    ),
    shared: (
      <Contained>
        {(target) => (
          <U.Drawer opened onClose={noop} position={position} size={size} title="Find an item" portalTarget={target}>
            <U.Text size="sm">{body}</U.Text>
          </U.Drawer>
        )}
      </Contained>
    ),
    pixelTolerance: 0.01,
  })),
  {
    name: 'menu-open',
    mantine: (
      <Contained>
        {(target) => (
          <M.Group justify="flex-end" p="md">
            <M.Menu defaultOpened trapFocus={false} position="bottom-end" portalProps={{ target }} transitionProps={{ duration: 0 }} withInitialFocusPlaceholder={false}>
              <M.Menu.Target>
                <M.ActionIcon variant="subtle" aria-label="Actions"><Pencil /></M.ActionIcon>
              </M.Menu.Target>
              <M.Menu.Dropdown>
                <M.Menu.Item>Restock target…</M.Menu.Item>
                <M.Menu.Divider />
                <M.Menu.Label>Group</M.Menu.Label>
                <M.Menu.Item>Rename</M.Menu.Item>
                <M.Menu.Item color="red">Delete category…</M.Menu.Item>
              </M.Menu.Dropdown>
            </M.Menu>
          </M.Group>
        )}
      </Contained>
    ),
    shared: (
      <Contained>
        {(target) => (
          <U.Group justify="flex-end" style={{ padding: 'var(--mantine-spacing-md)' as unknown as number, width: '100%' }}>
            <U.Menu
              defaultOpened
              position="bottom-end"
              portalTarget={target}
              target={(props) => <U.ActionIcon {...props} variant="subtle" aria-label="Actions"><Pencil /></U.ActionIcon>}
            >
              <U.MenuItem onPress={noop}>Restock target…</U.MenuItem>
              <U.MenuDivider />
              <U.MenuLabel>Group</U.MenuLabel>
              <U.MenuItem onPress={noop}>Rename</U.MenuItem>
              <U.MenuItem color="red" onPress={noop}>Delete category…</U.MenuItem>
            </U.Menu>
          </U.Group>
        )}
      </Contained>
    ),
    pixelTolerance: 0.02,
  },
  {
    name: 'anchor',
    mantine: <M.Text><M.Anchor href="/setup">Set up Stockbot</M.Anchor></M.Text>,
    shared: <U.Text><U.Anchor href="/setup">Set up Stockbot</U.Anchor></U.Text>,
  },
  ...(['xs', 'sm', 'md'] as const).map((size) => ({
    name: `loader-${size}`,
    mantine: <M.Group><M.Loader size={size} /></M.Group>,
    shared: <U.Group><U.Loader size={size} /></U.Group>,
    skipPixels: true,
  })),
  {
    name: 'table',
    mantine: (
      <M.Table aria-label="Scanner events">
        <M.Table.Thead>
          <M.Table.Tr><M.Table.Th>Event</M.Table.Th><M.Table.Th>Count</M.Table.Th></M.Table.Tr>
        </M.Table.Thead>
        <M.Table.Tbody>
          <M.Table.Tr><M.Table.Td>Scans</M.Table.Td><M.Table.Td>12</M.Table.Td></M.Table.Tr>
          <M.Table.Tr><M.Table.Td>Errors</M.Table.Td><M.Table.Td>0</M.Table.Td></M.Table.Tr>
        </M.Table.Tbody>
      </M.Table>
    ),
    shared: (
      <U.Table aria-label="Scanner events">
        <U.TableHead>
          <U.TableRow><U.TableHeader>Event</U.TableHeader><U.TableHeader>Count</U.TableHeader></U.TableRow>
        </U.TableHead>
        <U.TableBody>
          <U.TableRow><U.TableCell>Scans</U.TableCell><U.TableCell>12</U.TableCell></U.TableRow>
          <U.TableRow><U.TableCell>Errors</U.TableCell><U.TableCell>0</U.TableCell></U.TableRow>
        </U.TableBody>
      </U.Table>
    ),
  },
  {
    name: 'paper-card',
    mantine: <M.Paper withBorder p="md" radius="md"><M.Text size="sm">{body}</M.Text></M.Paper>,
    shared: <U.Card surface="paper" withBorder padding="md" radius="md"><U.Text size="sm">{body}</U.Text></U.Card>,
  },
  {
    name: 'tabs',
    mantine: (
      <M.Tabs value="in">
        <M.Tabs.List>
          <M.Tabs.Tab value="in">Stock in</M.Tabs.Tab>
          <M.Tabs.Tab value="out">Stock out</M.Tabs.Tab>
        </M.Tabs.List>
      </M.Tabs>
    ),
    shared: (
      <U.Tabs
        aria-label="Scan view"
        value="in"
        onChange={() => undefined}
        data={[{ value: 'in', label: 'Stock in' }, { value: 'out', label: 'Stock out' }]}
      />
    ),
  },
  {
    name: 'fieldset',
    mantine: <M.Fieldset legend="Add as a new item" p="xs"><M.Text size="sm">{body}</M.Text></M.Fieldset>,
    shared: <U.Fieldset legend="Add as a new item" padding="xs"><U.Text size="sm">{body}</U.Text></U.Fieldset>,
  },
];
