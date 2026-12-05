import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FlatList, SafeAreaView, StatusBar, View } from 'react-native'
import { KIT_NAME, Badge, Button, Card, Group, KitProvider, Modal, Stack, Tabs, Text, TextInput, Title, ToastLayer, showToast } from '@spike/kit'
import { makeRows, type Row, type Status } from './data'
import { sampleFrames, timeToPaint, type FrameStats } from './perf'

const ROWS = makeRows(200)
const STATUS_COLOR = { pending: 'gray', flagged: 'orange', done: 'teal' } as const

interface Results {
  scroll?: FrameStats
  themeMs?: number
  mountMs?: number
}

function RowCard({ row, onOpen, onConfirm }: { row: Row; onOpen: (row: Row) => void; onConfirm: (row: Row) => void }) {
  return (
    <Card withBorder>
      <Stack gap="xs">
        <Group justify="space-between" align="center">
          <Text fw={600}>{row.name}</Text>
          <Badge color={STATUS_COLOR[row.status]}>{row.status}</Badge>
        </Group>
        <Text size="xs" c="dimmed">{`Barcode ${row.barcode} · qty ${String(row.qty)}`}</Text>
        <Group gap="xs">
          <Button size="xs" variant="light" onPress={() => onOpen(row)}>Details</Button>
          <Button size="xs" onPress={() => onConfirm(row)}>Confirm</Button>
        </Group>
      </Stack>
    </Card>
  )
}

export function App() {
  const [scheme, setScheme] = useState<'light' | 'dark'>('light')
  const [tab, setTab] = useState<'all' | Status>('all')
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<Row | null>(null)
  const [listKey, setListKey] = useState(0)
  const [results, setResults] = useState<Results>({})
  const [busy, setBusy] = useState(false)
  const list = useRef<FlatList<Row>>(null)

  // The web build of the shared theme reads its scheme from the page.
  useEffect(() => {
    if (typeof document !== 'undefined') document.documentElement.setAttribute('data-color-scheme', scheme)
  }, [scheme])

  const counts = useMemo(() => ({
    all: ROWS.length,
    pending: ROWS.filter((row) => row.status === 'pending').length,
    flagged: ROWS.filter((row) => row.status === 'flagged').length,
    done: ROWS.filter((row) => row.status === 'done').length,
  }), [])
  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return ROWS.filter((row) => (tab === 'all' || row.status === tab) && (needle === '' || row.name.toLowerCase().includes(needle)))
  }, [tab, query])

  const confirm = useCallback((row: Row) => showToast({ title: 'Confirmed', message: `${row.name} (${row.barcode})`, color: 'teal' }), [])
  const openRow = useCallback((row: Row) => setOpen(row), [])

  const runScroll = async () => {
    setBusy(true)
    const sampling = sampleFrames(4000)
    const start = performance.now()
    const step = () => {
      const elapsed = performance.now() - start
      if (elapsed >= 4000) return
      list.current?.scrollToOffset({ offset: elapsed * 1.2, animated: false })
      requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
    const scroll = await sampling
    list.current?.scrollToOffset({ offset: 0, animated: false })
    setResults((previous) => ({ ...previous, scroll }))
    setBusy(false)
  }

  const runTheme = async () => {
    setBusy(true)
    let total = 0
    let next = scheme
    for (let flip = 0; flip < 10; flip += 1) {
      next = next === 'light' ? 'dark' : 'light'
      total += await timeToPaint(() => setScheme(next))
    }
    setResults((previous) => ({ ...previous, themeMs: total / 10 }))
    setBusy(false)
  }

  const runMount = async () => {
    setBusy(true)
    const mountMs = await timeToPaint(() => setListKey((key) => key + 1))
    setResults((previous) => ({ ...previous, mountMs }))
    setBusy(false)
  }

  const fmt = (value: number | undefined, unit = 'ms') => (value === undefined ? '—' : `${value.toFixed(1)} ${unit}`)
  const scroll = results.scroll

  return (
    <KitProvider scheme={scheme}>
      <StatusBar barStyle={scheme === 'dark' ? 'light-content' : 'dark-content'} />
      <SafeAreaView style={{ flex: 1, backgroundColor: scheme === 'dark' ? '#1a1b1e' : '#ffffff' }}>
        <View style={{ padding: 12, gap: 10 }}>
          <Group justify="space-between" align="center">
            <Title order={3}>{`Queue slice · ${KIT_NAME}`}</Title>
            <Button size="xs" variant="outline" onPress={() => setScheme(scheme === 'light' ? 'dark' : 'light')}>{scheme === 'light' ? 'Dark' : 'Light'}</Button>
          </Group>
          <TextInput value={query} onChangeText={setQuery} placeholder="Filter by name" aria-label="Filter by name" />
          <Tabs
            grow
            value={tab}
            onChange={(value) => setTab(value as 'all' | Status)}
            data={[
              { value: 'all', label: 'All', rightSection: <Badge size="xs">{String(counts.all)}</Badge> },
              { value: 'pending', label: 'Pending', rightSection: <Badge size="xs">{String(counts.pending)}</Badge> },
              { value: 'flagged', label: 'Flagged', rightSection: <Badge size="xs" color="orange">{String(counts.flagged)}</Badge> },
              { value: 'done', label: 'Done', rightSection: <Badge size="xs" color="teal">{String(counts.done)}</Badge> },
            ]}
          />
          <Card withBorder>
            <Stack gap="xs">
              <Text fw={600} size="sm">On-device probes</Text>
              <Group gap="xs" wrap="wrap">
                <Button size="xs" disabled={busy} onPress={() => void runScroll()}>Scroll 4 s</Button>
                <Button size="xs" disabled={busy} onPress={() => void runTheme()}>Theme ×10</Button>
                <Button size="xs" disabled={busy} onPress={() => void runMount()}>Remount list</Button>
              </Group>
              <Text size="xs">{`Scroll: avg ${fmt(scroll?.avgMs)} · p95 ${fmt(scroll?.p95Ms)} · worst ${fmt(scroll?.worstMs)} · slow ${scroll === undefined ? '—' : String(scroll.slowFrames)}/${scroll === undefined ? '—' : String(scroll.frames)}`}</Text>
              <Text size="xs">{`Theme switch to paint: ${fmt(results.themeMs)} · list mount to paint: ${fmt(results.mountMs)}`}</Text>
            </Stack>
          </Card>
        </View>
        <FlatList
          key={listKey}
          ref={list}
          data={rows}
          keyExtractor={(row) => String(row.id)}
          contentContainerStyle={{ padding: 12, gap: 8 }}
          renderItem={({ item }) => <RowCard row={item} onOpen={openRow} onConfirm={confirm} />}
        />
        <Modal opened={open !== null} onClose={() => setOpen(null)} title={open?.name ?? ''}>
          <Stack gap="xs">
            <Text>{`Barcode ${open?.barcode ?? ''}`}</Text>
            <Text c="dimmed">{`Quantity ${String(open?.qty ?? 0)} · ${open?.status ?? ''}`}</Text>
            <Group gap="xs">
              <Button onPress={() => { if (open) confirm(open); setOpen(null) }}>Confirm</Button>
              <Button variant="light" onPress={() => setOpen(null)}>Close</Button>
            </Group>
          </Stack>
        </Modal>
        <ToastLayer />
      </SafeAreaView>
    </KitProvider>
  )
}
