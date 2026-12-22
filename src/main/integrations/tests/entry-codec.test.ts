import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { addWidget } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { choiceOf, installedEntryOf, parseBuiltInChoices, parseHandBack, parseInstalledEntries, serializeInstalled } from '../entry-codec.js'
import { ORIGIN, builtIn, cryptoDeclaration, installed, nodeDeclaration, resolverDeclaration, seeded } from './support.js'

const stored = (entry: object): Record<string, unknown> => JSON.parse(JSON.stringify(entry)) as Record<string, unknown>

describe('the installed rows on disk', () => {
  const entries = seeded(
    installed(cryptoDeclaration('monero'), 'XMR_0_1'),
    installed(resolverDeclaration('sol', ['.sol', '.bonk']), '.sol'),
    installed(resolverDeclaration('sol', ['.sol', '.bonk']), '.bonk', ORIGIN, { installedAt: 5 })
  )

  it('read back as the rows that were written, one row to a key', () => {
    const rows = entries.filter((entry) => !entry.builtIn)
    expect(rows).toHaveLength(3)
    const text = serializeInstalled(rows)
    const read = parseInstalledEntries((JSON.parse(text) as { entries: unknown }).entries)
    expect(read.dropped).toBe(0)
    expect(read.entries).toEqual(rows)
  })

  it('keep the mark that the person placed a resolver above the engine row, and only on a name resolver', () => {
    const resolver = entries.find((entry) => entry.type === 'name-resolution' && !entry.builtIn)
    if (resolver === undefined) throw new Error('no resolver row')
    const marked = installedEntryOf(stored({ ...resolver, enginePlaced: true }))
    expect(marked?.enginePlaced).toBe(true)
    expect(installedEntryOf(stored(resolver))?.enginePlaced).toBeUndefined()
    expect(installedEntryOf(stored({ ...resolver, enginePlaced: 'yes' }))).toBeNull()
    expect(installedEntryOf(stored({ ...entries[0], enginePlaced: true }))?.enginePlaced).toBeUndefined()
    const read = parseInstalledEntries((JSON.parse(serializeInstalled(marked === null ? [] : [marked])) as { entries: unknown }).entries)
    expect(read.entries[0]?.enginePlaced).toBe(true)
  })

  it('take the name from the pinned declaration and the scope from the key, whatever the file says', () => {
    const first = entries[0]
    const row = installedEntryOf({ ...stored(first ?? {}), name: 'Your bank', scope: { origin: 'https://x.example' } })
    expect(row?.name).toBe('MONERO')
    expect(row?.scope).toBe('browser')
  })

  it.each<[string, (row: Record<string, unknown>) => void]>([
    ['a declaration that changed after it was accepted', (row) => { (row.declaration as { name: string }).name = 'Something else' }],
    ['a declaration the loader does not read', (row) => { row.declaration = { type: 'crypto', id: 'monero' } }],
    ['a hash that is not a hash', (row) => { row.declarationHash = 'abc' }],
    ['a principal that is not the one its origin and id make', (row) => { row.principal = integrationPrincipal('https://evil.example', 'monero') }],
    ['an id that names another integration', (row) => { row.id = 'https://other.example#monero' }],
    ['a different origin than the principal is made for', (row) => { row.origin = 'https://other.example' }],
    ['a type other than the declaration\'s', (row) => { row.type = 'network-node' }],
    ['a key the declaration does not list', (row) => { row.key = 'BTC_0_1' }],
    ['a state its group does not use', (row) => { row.state = 'ask' }],
    ['a state that is not a state', (row) => { row.state = 'maybe' }],
    ['an order that is negative', (row) => { row.order = -1 }],
    ['an order that is a fraction', (row) => { row.order = 0.5 }],
    ['a default that is not a boolean', (row) => { row.isDefault = 'yes' }],
    ['a private-windows answer that is not a boolean', (row) => { row.privateWindows = 1 }],
    ['a time that is not a number', (row) => { row.installedAt = '2' }]
  ])('are dropped for %s', (_why, spoil) => {
    const row = stored(entries[0] ?? {})
    spoil(row)
    expect(installedEntryOf(row)).toBeNull()
  })

  it.each([null, 'x', 4, [], {}, { id: 'x' }])('are dropped when the item is %j', (item) => {
    expect(installedEntryOf(item)).toBeNull()
  })

  it('keep a good row beside a bad one and count what was dropped, a repeat of a row included', () => {
    const good = stored(entries[0] ?? {})
    const read = parseInstalledEntries([good, { nonsense: true }, good, 7])
    expect(read.entries).toHaveLength(1)
    expect(read.dropped).toBe(3)
    expect(read.unread).toEqual([{ index: 1, position: 1 }])
  })

  it('are not a list when the file does not hold one', () => {
    expect(parseInstalledEntries('x')).toEqual({ entries: [], indexes: [], dropped: 0, unread: [], past: 0 })
    expect(parseInstalledEntries({ 0: {} })).toEqual({ entries: [], indexes: [], dropped: 0, unread: [], past: 0 })
  })

  it('keep a tunnel row under a site key and refuse one under a key that is no origin', () => {
    const tunnel = { type: 'tunnel', id: 'vpn', name: 'VPN', kinds: ['tcp'] } as const
    const row = stored(seeded(installed(tunnel, 'browser'))[0] ?? {})
    expect(installedEntryOf(row)).not.toBeNull()
    expect(installedEntryOf({ ...row, key: 'https://site.example' })?.scope).toEqual({ origin: 'https://site.example' })
    expect(installedEntryOf({ ...row, key: 'not an origin' })).toBeNull()
  })

  it('keep a node row for each code the declaration lists', () => {
    const node = nodeDeclaration('node', ['IPFS_0_1', 'SWARM_0_1'])
    const rows = seeded(installed(node, 'IPFS_0_1'), installed(node, 'SWARM_0_1'))
    expect(parseInstalledEntries(rows.map(stored)).entries).toHaveLength(2)
  })
})

describe('the choices for the built-ins on disk', () => {
  const good = { id: 'builtin:ens', key: '.eth', order: 0, state: 'on' }

  it('read back as written', () => {
    const [row] = seeded(builtIn('ens', 'name-resolution', '.eth'))
    expect(row).toBeDefined()
    if (row === undefined) return
    expect(parseBuiltInChoices([stored(choiceOf({ ...row, isDefault: true, privateWindows: false }))])).toEqual([
      { id: 'builtin:ens', key: '.eth', order: 0, state: 'on', isDefault: true, privateWindows: false }
    ])
  })

  it('keeps the id of the module a standard code is defined by, whose code is upper case and as long as a code may be', () => {
    const id = `builtin:std-${'A'.repeat(96)}`
    expect(parseBuiltInChoices([stored({ ...good, id })]).map((choice) => choice.id)).toEqual([id])
  })

  it.each<[string, object]>([
    ['an id that names no built-in', { ...good, id: 'https://x.example#a' }],
    ['an id past the bound', { ...good, id: `builtin:${'a'.repeat(101)}` }],
    ['a key that is empty', { ...good, key: '' }],
    ['a key that is not text', { ...good, key: 3 }],
    ['an order that is not a count', { ...good, order: -2 }],
    ['a state that is not one', { ...good, state: 'removed' }],
    ['a default that is not a boolean', { ...good, isDefault: 1 }],
    ['an answer that is not a boolean', { ...good, privateWindows: 'no' }]
  ])('drop %s', (_why, item) => {
    expect(parseBuiltInChoices([item])).toEqual([])
  })

  it('drop a repeat of the same row and read nothing from what is not a list', () => {
    expect(parseBuiltInChoices([good, { ...good, state: 'off' }])).toHaveLength(1)
    expect(parseBuiltInChoices('x')).toEqual([])
  })
})

describe('a tunnel an earlier build kept idle', () => {
  it('is read as on, so that it can be picked', () => {
    const [row] = seeded(installed({ type: 'tunnel', id: 'tor', name: 'Tor', kinds: ['tcp'] }, 'browser'))
    const stored = JSON.parse(serializeInstalled(row === undefined ? [] : [row])) as { entries: Array<Record<string, unknown>> }
    expect(installedEntryOf({ ...stored.entries[0], state: 'idle' })?.state).toBe('on')
    expect(installedEntryOf({ ...stored.entries[0], state: 'ask' })).toBeNull()
  })
})

describe('the groups handed back, on disk', () => {
  const GROUP = { type: 'crypto', key: 'BTC_0_1' } as const

  it('are written beside the rows and read back as written, and left out of a file that names none', () => {
    const text = serializeInstalled([], [GROUP, { type: 'dashboard', key: 'dashboard' }])
    expect(parseHandBack((JSON.parse(text) as { handBack: unknown }).handBack)).toEqual([GROUP, { type: 'dashboard', key: 'dashboard' }])
    expect(JSON.parse(serializeInstalled([])) as object).not.toHaveProperty('handBack')
    expect(parseHandBack(undefined)).toEqual([])
  })

  it('keep only the exclusive groups with a key, once each', () => {
    const list = [GROUP, GROUP, { type: 'network-node', key: 'IPFS_0_1' }, { type: 'constructor', key: 'x' }, { type: 'crypto', key: '' }, { type: 'crypto', key: 7 }, { type: 7, key: 'BTC_0_1' }, 'crypto', null]
    expect(parseHandBack(list)).toEqual([GROUP])
    expect(parseHandBack({ type: 'crypto', key: 'BTC_0_1' })).toEqual([])
  })
})

describe('a widget row on disk', () => {
  const widget = { id: 'weather', name: 'Weather', entry: 'widget.html', minWidth: 200 }
  const rows = (): IntegrationEntry[] => {
    const edit = addWidget([], { origin: ORIGIN, widget, installedAt: 7 })
    if (!edit.ok) throw new Error(edit.reason)
    return [...edit.entries]
  }

  it('reads back as written, without a declaration or a principal', () => {
    const read = parseInstalledEntries((JSON.parse(serializeInstalled(rows())) as { entries: unknown }).entries)
    expect(read.dropped).toBe(0)
    expect(read.entries).toEqual(rows())
    expect(read.entries[0]?.principal).toBeUndefined()
  })

  it('takes the name from the widget, whatever the file says', () => {
    expect(installedEntryOf({ ...stored(rows()[0] ?? {}), name: 'Your bank' })?.name).toBe('Weather')
  })

  it.each<[string, (row: Record<string, unknown>) => void]>([
    ['an entry that leaves the site', (row) => { (row.widget as { entry: string }).entry = '../outside.html' }],
    ['a field no widget has', (row) => { (row.widget as Record<string, unknown>).extra = 1 }],
    ['an id that does not match the widget', (row) => { row.id = 'https://other.example#widget:weather' }],
    ['a key that is not the widget\'s', (row) => { row.key = 'widget:other' }],
    ['a type that is not the dashboard', (row) => { row.type = 'tunnel' }],
    ['a state an additive group has no use for', (row) => { row.state = 'idle' }],
    ['an origin that is not one', (row) => { row.origin = 'https://site.example#x'; row.id = 'https://site.example#x#widget:weather' }]
  ])('drops a row with %s', (_name, change) => {
    const row = stored(rows()[0] ?? {})
    change(row)
    expect(installedEntryOf(row)).toBeNull()
  })

  it('is no group handed back: a widget key is not exclusive', () => {
    expect(parseHandBack([{ type: 'dashboard', key: 'widget:weather' }, { type: 'dashboard', key: 'dashboard' }])).toEqual([{ type: 'dashboard', key: 'dashboard' }])
  })
})
