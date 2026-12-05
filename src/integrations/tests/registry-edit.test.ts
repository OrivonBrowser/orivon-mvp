import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../broker/policy/principal.js'
import type { Integration } from '../../contracts/index.js'
import { OFFICIAL_MODULES } from '../../standards/official/index.js'
import { add, addExtension, addWidget, backToBuiltIn, makeDefault, move, moveInList, moveWidget, remove, removeIntegration, replaceActive, setPrivateWindows, setState, takeKeyUnlessChosen } from '../registry-edit.js'
import type { NewInstalled } from '../registry-edit.js'
import { activeFor, defaultFor, entriesOf, entriesOfType, findEntry } from '../registry-model.js'
import type { IntegrationEntry } from '../registry-model.js'
import { HASH, ORIGIN, accepted, addressListDeclaration, builtIn, cryptoDeclaration, installed, installedId, nodeDeclaration, orElse, seeded } from './fixtures.js'

const ETH = 'ETH_NET_0_1_READONLY'

/** The rows of a key as 'name:state', in order. */
const rowsOf = (entries: readonly IntegrationEntry[], type: Integration['type'], key: string): string[] =>
  entriesOf(entries, type, key).map((entry) => `${entry.name}:${entry.state}`)

describe('add', () => {
  it('lands an ordered row below the last row of its key and moves nothing above it', () => {
    const before = seeded(builtIn('helios', 'network-node', ETH), builtIn('ipfs', 'network-node', 'IPFS_0_1'))
    const after = accepted(add(before, installed(nodeDeclaration('drpc', [ETH]), ETH)))
    expect(rowsOf(after, 'network-node', ETH)).toEqual(['HELIOS:on', 'DRPC:on'])
    expect(entriesOf(after, 'network-node', ETH).map((entry) => entry.order)).toEqual([0, 1])
    for (const row of before) expect(after).toContainEqual(row)
  })

  it('keeps the keys apart: a row for one code leaves the rows of another where they are', () => {
    const before = seeded(builtIn('helios', 'network-node', ETH), builtIn('esplora', 'network-node', 'BTC_NET_0_1'))
    const after = accepted(add(before, installed(nodeDeclaration('drpc', [ETH]), ETH)))
    expect(entriesOf(after, 'network-node', 'BTC_NET_0_1')).toEqual(entriesOf(before, 'network-node', 'BTC_NET_0_1'))
  })

  it('makes an exclusive row active only when none is, and idle otherwise', () => {
    const first = seeded(installed(cryptoDeclaration('first', ['XMR_0_1']), 'XMR_0_1'))
    expect(rowsOf(first, 'crypto', 'XMR_0_1')).toEqual(['FIRST:on'])
    const second = accepted(add(first, installed(cryptoDeclaration('second', ['XMR_0_1']), 'XMR_0_1')))
    expect(rowsOf(second, 'crypto', 'XMR_0_1')).toEqual(['FIRST:on', 'SECOND:idle'])
    const off = accepted(setState(first, { id: installedId('first'), key: 'XMR_0_1' }, 'off'))
    expect(rowsOf(accepted(add(off, installed(cryptoDeclaration('second', ['XMR_0_1']), 'XMR_0_1'))), 'crypto', 'XMR_0_1')).toEqual(['FIRST:off', 'SECOND:on'])
  })

  it('starts an installed dashboard idle, whatever else is on, so only choosing it makes it the dashboard', () => {
    const newTab = builtIn('newtab', 'dashboard', 'dashboard')
    const home = installed({ type: 'dashboard', id: 'home', name: 'Home', entry: 'home.html' }, 'dashboard')
    const second = installed({ type: 'dashboard', id: 'second', name: 'Second', entry: 'home.html' }, 'dashboard', { origin: 'https://second.example' })
    expect(rowsOf(seeded(newTab, home), 'dashboard', 'dashboard')).toEqual(['NEWTAB:on', 'Home:idle'])
    const switchedOff = accepted(setState(seeded(newTab, home), { id: 'builtin:newtab', key: 'dashboard' }, 'off'))
    expect(rowsOf(switchedOff, 'dashboard', 'dashboard')).toEqual(['NEWTAB:off', 'Home:idle'])
    expect(rowsOf(accepted(add(switchedOff, second)), 'dashboard', 'dashboard')).toEqual(['NEWTAB:off', 'Home:idle', 'Second:idle'])
    expect(activeFor(accepted(add(switchedOff, second)), 'dashboard', 'dashboard')).toBeUndefined()
    expect(rowsOf(seeded(home), 'dashboard', 'dashboard')).toEqual(['Home:idle'])
  })

  it('starts a row idle that is asked to, though none is active, so a scheme an app takes stays with the app until the person says otherwise', () => {
    const net: Integration = { type: 'protocol', id: 'net', name: 'Net', schemes: ['tg', 'free'], entry: 'p.html' }
    const entries = seeded(installed(net, 'tg', { idle: true }), installed(net, 'free'))
    expect(rowsOf(entries, 'protocol', 'tg')).toEqual(['Net:idle'])
    expect(activeFor(entries, 'protocol', 'tg')).toBeUndefined()
    expect(rowsOf(entries, 'protocol', 'free')).toEqual(['Net:on'])
    expect(rowsOf(accepted(replaceActive(entries, { id: installedId('net'), key: 'tg' })), 'protocol', 'tg')).toEqual(['Net:on'])
  })

  it('turns an additive row on, and makes the first address list of a code the default of that code', () => {
    const entries = seeded(
      installed(addressListDeclaration('first', ['BTC_0_1', 'ETH_0_1']), 'BTC_0_1'),
      installed(addressListDeclaration('first', ['BTC_0_1', 'ETH_0_1']), 'ETH_0_1'),
      installed(addressListDeclaration('second', ['BTC_0_1']), 'BTC_0_1')
    )
    expect(rowsOf(entries, 'address-list', 'BTC_0_1')).toEqual(['FIRST:on', 'SECOND:on'])
    expect(defaultFor(entries, 'address-list', 'BTC_0_1')?.id).toBe(installedId('first'))
    expect(defaultFor(entries, 'address-list', 'ETH_0_1')?.id).toBe(installedId('first'))
    expect(entriesOf(entries, 'address-list', 'BTC_0_1').map((entry) => entry.isDefault)).toEqual([true, undefined])
  })

  it('keeps no default for an additive type that has none', () => {
    const entries = seeded(installed({ type: 'catalogue', id: 'feed', name: 'Feed', feed: 'https://feed.example/a.json' }, 'catalogue'))
    expect(entries.every((entry) => entry.isDefault === undefined)).toBe(true)
  })

  it('builds the principal of an installed row with integrationPrincipal, and the id from the origin and the declaration id', () => {
    const [row] = seeded(installed(nodeDeclaration('drpc', [ETH]), ETH))
    expect(row?.id).toBe(`${ORIGIN}#drpc`)
    expect(row?.principal).toBe(integrationPrincipal(ORIGIN, 'drpc'))
    expect(row).toMatchObject({ builtIn: false, origin: ORIGIN, declarationHash: HASH, scope: 'browser', installedAt: 2 })
    expect(row?.declaration).toEqual(nodeDeclaration('drpc', [ETH]))
  })

  it('gives a built-in no principal and no origin, and keeps the lists it provides and uses', () => {
    const uses = [{ code: ETH }, { code: 'IPFS_0_1', optional: true }]
    const [row] = seeded(builtIn('ens', 'name-resolution', '.eth', { provides: ['NAMES_0_1'], uses }))
    expect(row).toMatchObject({ builtIn: true, id: 'builtin:ens', provides: ['NAMES_0_1'], uses })
    expect(row).not.toHaveProperty('principal')
    expect(row).not.toHaveProperty('origin')
  })

  it('refuses an installed row whose origin or declaration id cannot make a principal', () => {
    const entries: readonly IntegrationEntry[] = []
    for (const origin of ['https://site.example/path', 'https://site.example#frag', 'not an origin', 'http://Site.example:80']) {
      expect(add(entries, installed(nodeDeclaration('drpc', [ETH]), ETH, { origin })), origin).toEqual({ ok: false, reason: 'invalid-principal' })
    }
    expect(add(entries, installed(nodeDeclaration('Bad Id', [ETH]), ETH))).toEqual({ ok: false, reason: 'invalid-principal' })
  })

  it('refuses a key the declaration does not list, a hash that is not a SHA-256, a repeat of the same row and a built-in id of the wrong shape', () => {
    const one = seeded(installed(nodeDeclaration('drpc', [ETH]), ETH))
    expect(add(one, installed(nodeDeclaration('drpc', [ETH]), 'BTC_NET_0_1'))).toEqual({ ok: false, reason: 'invalid-entry' })
    expect(add([], installed(nodeDeclaration('drpc', [ETH]), ETH, { declarationHash: 'abc' }))).toEqual({ ok: false, reason: 'invalid-entry' })
    expect(add(one, installed(nodeDeclaration('drpc', [ETH]), ETH))).toEqual({ ok: false, reason: 'duplicate' })
    expect(add([], builtIn('x', 'network-node', ETH, { id: 'helios' }))).toEqual({ ok: false, reason: 'invalid-entry' })
    expect(add([], builtIn('x', 'network-node', ETH, { id: 'builtin:Helios' }))).toEqual({ ok: false, reason: 'invalid-entry' })
    // The id a packet's row has (`<origin>#<declaration id>`) is an installed row's: a row seeded as a built-in cannot carry it.
    expect(add([], builtIn('x', 'name-resolution', '.eth', { id: 'https://names.example#resolver' }))).toEqual({ ok: false, reason: 'invalid-entry' })
    expect(add([], builtIn('x', 'network-node', 'not a code'))).toEqual({ ok: false, reason: 'invalid-entry' })
    expect(add([], builtIn('x', 'crypto', 'BTC_0_1', { installedAt: Number.NaN }))).toEqual({ ok: false, reason: 'invalid-entry' })
    expect(add([], builtIn('x', 'dashboard', 'newtab'))).toEqual({ ok: false, reason: 'invalid-entry' })
  })

  it('accepts the built-in id of every official module, whose codes are upper case', () => {
    for (const module of OFFICIAL_MODULES) {
      const edit = add([], builtIn('x', 'standard', 'standard', { id: `builtin:std-${module.code}` }))
      expect(edit.ok, module.code).toBe(true)
    }
  })

  it('refuses one id under two types, or under one type twice for the same key', () => {
    const before = seeded(builtIn('btc', 'crypto', 'BTC_0_1'))
    expect(add(before, builtIn('btc', 'address-list', 'BTC_0_1'))).toEqual({ ok: false, reason: 'duplicate' })
    expect(add(before, builtIn('btc', 'address-list', 'ETH_0_1'))).toEqual({ ok: false, reason: 'duplicate' })
    const two = seeded(installed(nodeDeclaration('drpc', [ETH, 'BTC_NET_0_1']), ETH))
    expect(add(two, installed(nodeDeclaration('drpc', [ETH, 'BTC_NET_0_1']), 'BTC_NET_0_1')).ok).toBe(true)
    expect(add(two, installed(cryptoDeclaration('drpc', ['BTC_0_1']), 'BTC_0_1'))).toEqual({ ok: false, reason: 'duplicate' })
  })

  it('gives a tunnel the scope its key names', () => {
    const entries = seeded(builtIn('nym', 'tunnel', 'browser'), builtIn('nym-site', 'tunnel', 'https://bisq.example'))
    expect(entries.map((entry) => entry.scope)).toEqual(['browser', { origin: 'https://bisq.example' }])
    expect(add([], builtIn('nym', 'tunnel', 'https://bisq.example/path'))).toEqual({ ok: false, reason: 'invalid-entry' })
  })

  it('never sets Allow in private windows', () => {
    const entries = seeded(builtIn('helios', 'network-node', ETH), installed(nodeDeclaration('drpc', [ETH]), ETH))
    expect(entries.some((entry) => 'privateWindows' in entry)).toBe(false)
  })
})

describe('a declaration that lists two codes', () => {
  const both = (id: string, make: (id: string, codes: readonly string[]) => Integration): Array<ReturnType<typeof installed>> =>
    ['BTC_0_1', 'ETH_0_1'].map((key) => installed(make(id, ['BTC_0_1', 'ETH_0_1']), key))

  it('has a row for each code under one id, and a default made for one code leaves the other code\'s default alone', () => {
    const entries = seeded(
      builtIn('btc-list', 'address-list', 'BTC_0_1'),
      builtIn('eth-list', 'address-list', 'ETH_0_1'),
      ...both('vanity', addressListDeclaration)
    )
    const changed = accepted(makeDefault(entries, { id: installedId('vanity'), key: 'BTC_0_1' }))
    expect(defaultFor(changed, 'address-list', 'BTC_0_1')?.id).toBe(installedId('vanity'))
    expect(defaultFor(changed, 'address-list', 'ETH_0_1')?.id).toBe('builtin:eth-list')
    expect(entriesOf(changed, 'address-list', 'ETH_0_1')).toEqual(entriesOf(entries, 'address-list', 'ETH_0_1'))
  })

  it('goes idle for one code and stays active for the other', () => {
    const entries = seeded(
      builtIn('btc', 'crypto', 'BTC_0_1'),
      builtIn('eth', 'crypto', 'ETH_0_1'),
      ...both('both', cryptoDeclaration)
    )
    expect(rowsOf(entries, 'crypto', 'BTC_0_1')).toEqual(['BTC:on', 'BOTH:idle'])
    const replaced = accepted(replaceActive(entries, { id: installedId('both'), key: 'BTC_0_1' }))
    expect(rowsOf(replaced, 'crypto', 'BTC_0_1')).toEqual(['BTC:idle', 'BOTH:on'])
    expect(rowsOf(replaced, 'crypto', 'ETH_0_1')).toEqual(['ETH:on', 'BOTH:idle'])
    const idle = accepted(setState(replaced, { id: installedId('both'), key: 'BTC_0_1' }, 'idle'))
    expect(rowsOf(idle, 'crypto', 'ETH_0_1')).toEqual(['ETH:on', 'BOTH:idle'])
    expect(entriesOf(idle, 'crypto', 'ETH_0_1')).toEqual(entriesOf(replaced, 'crypto', 'ETH_0_1'))
  })

  it('is removed from every code by one uninstall, and from one code by removing that row', () => {
    const entries = seeded(builtIn('btc', 'crypto', 'BTC_0_1'), builtIn('eth', 'crypto', 'ETH_0_1'), ...both('both', cryptoDeclaration))
    expect(accepted(removeIntegration(entries, installedId('both'))).map((entry) => entry.id)).toEqual(['builtin:btc', 'builtin:eth'])
    const row = accepted(remove(entries, { id: installedId('both'), key: 'BTC_0_1' }))
    expect(row.filter((entry) => entry.id === installedId('both')).map((entry) => entry.key)).toEqual(['ETH_0_1'])
  })
})

describe('move', () => {
  const entries = seeded(
    builtIn('helios', 'network-node', ETH),
    installed(nodeDeclaration('a', [ETH]), ETH),
    installed(nodeDeclaration('b', [ETH]), ETH),
    builtIn('esplora', 'network-node', 'BTC_NET_0_1')
  )

  it('puts a row at the place asked, renumbers the key from 0 and leaves other keys alone', () => {
    const up = accepted(move(entries, { id: installedId('b'), key: ETH }, 0))
    expect(rowsOf(up, 'network-node', ETH)).toEqual(['B:on', 'HELIOS:on', 'A:on'])
    expect(entriesOf(up, 'network-node', ETH).map((entry) => entry.order)).toEqual([0, 1, 2])
    expect(entriesOf(up, 'network-node', 'BTC_NET_0_1')).toEqual(entriesOf(entries, 'network-node', 'BTC_NET_0_1'))
    const down = accepted(move(entries, { id: 'builtin:helios', key: ETH }, 2))
    expect(rowsOf(down, 'network-node', ETH)).toEqual(['A:on', 'B:on', 'HELIOS:on'])
  })

  it('clamps a place past the end and refuses one that is not a place', () => {
    expect(rowsOf(accepted(move(entries, { id: 'builtin:helios', key: ETH }, 99)), 'network-node', ETH)).toEqual(['A:on', 'B:on', 'HELIOS:on'])
    for (const place of [-1, 1.5, Number.NaN]) expect(move(entries, { id: 'builtin:helios', key: ETH }, place)).toEqual({ ok: false, reason: 'invalid-position' })
    expect(move(entries, { id: 'builtin:nope', key: ETH }, 0)).toEqual({ ok: false, reason: 'unknown-entry' })
  })

  it('does not change the array it was given', () => {
    const copy = structuredClone(entries)
    move(entries, { id: installedId('b'), key: ETH }, 0)
    expect(entries).toEqual(copy)
  })
})

describe('setState', () => {
  it('lets an ordered row be on, asking or off, and refuses idle', () => {
    const entries = seeded(builtIn('helios', 'network-node', ETH))
    const ref = { id: 'builtin:helios', key: ETH }
    for (const state of ['ask', 'off', 'on'] as const) expect(rowsOf(accepted(setState(entries, ref, state)), 'network-node', ETH)).toEqual([`HELIOS:${state}`])
    expect(setState(entries, ref, 'idle')).toEqual({ ok: false, reason: 'wrong-state' })
  })

  it('lets an additive row be on or off, and refuses ask and idle', () => {
    const entries = seeded(installed({ type: 'payment', id: 'swap', name: 'Swap', legs: ['atomic-swap:BTC>XMR'] }, 'payment'))
    const ref = { id: installedId('swap'), key: 'payment' }
    expect(rowsOf(accepted(setState(entries, ref, 'off')), 'payment', 'payment')).toEqual(['Swap:off'])
    expect(setState(entries, ref, 'ask')).toEqual({ ok: false, reason: 'wrong-state' })
    expect(setState(entries, ref, 'idle')).toEqual({ ok: false, reason: 'wrong-state' })
  })

  it('refuses ask in an exclusive group, and makes the row that was on idle when another goes on', () => {
    const entries = seeded(installed(cryptoDeclaration('home', ['XMR_0_1']), 'XMR_0_1'), installed(cryptoDeclaration('other', ['XMR_0_1']), 'XMR_0_1'))
    expect(rowsOf(entries, 'crypto', 'XMR_0_1')).toEqual(['HOME:on', 'OTHER:idle'])
    expect(setState(entries, { id: installedId('home'), key: 'XMR_0_1' }, 'ask')).toEqual({ ok: false, reason: 'wrong-state' })
    const next = accepted(setState(entries, { id: installedId('other'), key: 'XMR_0_1' }, 'on'))
    expect(rowsOf(next, 'crypto', 'XMR_0_1')).toEqual(['HOME:idle', 'OTHER:on'])
  })

  it('refuses a row that does not exist', () => {
    expect(setState([], { id: 'builtin:x', key: 'x' }, 'off')).toEqual({ ok: false, reason: 'unknown-entry' })
  })
})

describe('the default of a key', () => {
  const lists = seeded(
    builtIn('default-list', 'address-list', 'BTC_0_1'),
    installed(addressListDeclaration('vanity', ['BTC_0_1']), 'BTC_0_1'),
    installed(addressListDeclaration('safe', ['BTC_0_1']), 'BTC_0_1')
  )
  const key = (id: string) => ({ id, key: 'BTC_0_1' })

  it('is the first row, and makeDefault moves it to another row and turns that row on', () => {
    expect(defaultFor(lists, 'address-list', 'BTC_0_1')?.id).toBe('builtin:default-list')
    const off = accepted(setState(lists, key(installedId('vanity')), 'off'))
    const moved = accepted(makeDefault(off, key(installedId('vanity'))))
    expect(defaultFor(moved, 'address-list', 'BTC_0_1')?.id).toBe(installedId('vanity'))
    expect(entriesOf(moved, 'address-list', 'BTC_0_1').filter((entry) => entry.isDefault === true)).toHaveLength(1)
    expect(rowsOf(moved, 'address-list', 'BTC_0_1')).toEqual(['DEFAULT-LIST:on', 'VANITY:on', 'SAFE:on'])
  })

  it('is one for search as a whole', () => {
    const engines = seeded(
      installed({ type: 'search', id: 'one', name: 'One', url: 'https://one.example/?q=%s' }, 'search'),
      installed({ type: 'search', id: 'two', name: 'Two', url: 'https://two.example/?q=%s' }, 'search')
    )
    expect(defaultFor(engines, 'search', 'search')?.id).toBe(installedId('one'))
    expect(defaultFor(accepted(makeDefault(engines, { id: installedId('two'), key: 'search' })), 'search', 'search')?.id).toBe(installedId('two'))
  })

  it('is refused for a type that keeps no default', () => {
    const nodes = seeded(builtIn('helios', 'network-node', ETH))
    expect(makeDefault(nodes, { id: 'builtin:helios', key: ETH })).toEqual({ ok: false, reason: 'no-default' })
    expect(makeDefault(nodes, { id: 'builtin:nope', key: ETH })).toEqual({ ok: false, reason: 'unknown-entry' })
  })

  it('passes to the next row that is on when the default is turned off, and stays when no other row is on', () => {
    const passed = accepted(setState(lists, key('builtin:default-list'), 'off'))
    expect(defaultFor(passed, 'address-list', 'BTC_0_1')?.id).toBe(installedId('vanity'))
    const alone = accepted(setState(accepted(setState(passed, key(installedId('vanity')), 'off')), key(installedId('safe')), 'off'))
    expect(entriesOf(alone, 'address-list', 'BTC_0_1').filter((entry) => entry.isDefault === true)).toHaveLength(1)
    expect(defaultFor(alone, 'address-list', 'BTC_0_1')).toBeUndefined()
    expect(defaultFor(accepted(setState(alone, key(installedId('safe')), 'on')), 'address-list', 'BTC_0_1')?.id).toBe(installedId('safe'))
  })

  it('passes to the next row when the default is removed', () => {
    const removed = accepted(remove(accepted(makeDefault(lists, key(installedId('vanity')))), key(installedId('vanity'))))
    expect(entriesOf(removed, 'address-list', 'BTC_0_1').map((entry) => `${entry.name}:${String(entry.isDefault)}`)).toEqual(['DEFAULT-LIST:true', 'SAFE:undefined'])
  })
})

describe('replaceActive', () => {
  const entries = seeded(builtIn('btc', 'crypto', 'BTC_0_1'), installed(cryptoDeclaration('other', ['BTC_0_1']), 'BTC_0_1'))

  it('makes the row active, keeps the old one installed and idle, and names it', () => {
    const edit = replaceActive(entries, { id: installedId('other'), key: 'BTC_0_1' })
    if (!edit.ok) throw new Error(edit.reason)
    expect(rowsOf(edit.entries, 'crypto', 'BTC_0_1')).toEqual(['BTC:idle', 'OTHER:on'])
    expect(edit.replaced?.id).toBe('builtin:btc')
    expect(activeFor(edit.entries, 'crypto', 'BTC_0_1')?.id).toBe(installedId('other'))
  })

  it('names nothing when the row is already the active one', () => {
    const edit = replaceActive(entries, { id: 'builtin:btc', key: 'BTC_0_1' })
    expect(edit).toMatchObject({ ok: true, replaced: undefined })
  })

  it('is refused outside an exclusive group', () => {
    const nodes = seeded(builtIn('helios', 'network-node', ETH))
    expect(replaceActive(nodes, { id: 'builtin:helios', key: ETH })).toEqual({ ok: false, reason: 'not-switchable' })
  })
})

describe('takeKeyUnlessChosen', () => {
  const links = (name: string): NewInstalled => installed({ type: 'link-scheme', id: name, name, schemes: ['bitcoin'] }, 'bitcoin')
  const ask = builtIn('ask', 'link-scheme', 'bitcoin', { state: 'on' })
  const system = builtIn('system', 'link-scheme', 'bitcoin')

  it('makes the row active while its key still has the first built-in active, which goes idle', () => {
    const entries = seeded(ask, system, links('pay'))
    expect(rowsOf(entries, 'link-scheme', 'bitcoin')).toEqual(['ASK:on', 'SYSTEM:idle', 'pay:idle'])
    expect(rowsOf(accepted(takeKeyUnlessChosen(entries, { id: installedId('pay'), key: 'bitcoin' })), 'link-scheme', 'bitcoin')).toEqual(['ASK:idle', 'SYSTEM:idle', 'pay:on'])
  })

  it('makes the row active where nothing is', () => {
    const none = accepted(setState(seeded(ask, links('pay')), { id: 'builtin:ask', key: 'bitcoin' }, 'idle'))
    expect(rowsOf(accepted(takeKeyUnlessChosen(none, { id: installedId('pay'), key: 'bitcoin' })), 'link-scheme', 'bitcoin')).toEqual(['ASK:idle', 'pay:on'])
  })

  it.each([
    ['the system\'s app', (entries: readonly IntegrationEntry[]) => accepted(replaceActive(entries, { id: 'builtin:system', key: 'bitcoin' }))],
    ['another installed row', (entries: readonly IntegrationEntry[]) => accepted(replaceActive(entries, { id: installedId('other'), key: 'bitcoin' }))]
  ])('leaves a key the person gave to %s as it is', (_name, chosen) => {
    const entries = chosen(seeded(ask, system, links('other'), links('pay')))
    const after = takeKeyUnlessChosen(entries, { id: installedId('pay'), key: 'bitcoin' })
    expect(accepted(after)).toEqual(entries)
    expect(activeFor(entries, 'link-scheme', 'bitcoin')?.id).not.toBe(installedId('pay'))
  })

  it('is refused for a key that is not exclusive, and for a row it does not hold', () => {
    const nodes = seeded(builtIn('helios', 'network-node', ETH), installed(nodeDeclaration('a', [ETH]), ETH))
    expect(takeKeyUnlessChosen(nodes, { id: installedId('a'), key: ETH })).toEqual({ ok: false, reason: 'not-switchable' })
    expect(takeKeyUnlessChosen(nodes, { id: 'builtin:none', key: ETH })).toEqual({ ok: false, reason: 'unknown-entry' })
  })
})

describe('backToBuiltIn', () => {
  it('makes the built-in of an exclusive key active again and the row that was active idle', () => {
    const entries = seeded(builtIn('btc', 'crypto', 'BTC_0_1'), installed(cryptoDeclaration('other', ['BTC_0_1']), 'BTC_0_1'))
    const replaced = replaceActive(entries, { id: installedId('other'), key: 'BTC_0_1' })
    if (!replaced.ok) throw new Error(replaced.reason)
    expect(rowsOf(accepted(backToBuiltIn(replaced.entries, 'crypto', 'BTC_0_1')), 'crypto', 'BTC_0_1')).toEqual(['BTC:on', 'OTHER:idle'])
  })

  it('turns a built-in that was off back on', () => {
    const entries = seeded(builtIn('btc', 'crypto', 'BTC_0_1'))
    const off = accepted(setState(entries, { id: 'builtin:btc', key: 'BTC_0_1' }, 'off'))
    expect(rowsOf(accepted(backToBuiltIn(off, 'crypto', 'BTC_0_1')), 'crypto', 'BTC_0_1')).toEqual(['BTC:on'])
  })

  it('leaves a link scheme with no built-in asking each time', () => {
    const entries = seeded(installed({ type: 'link-scheme', id: 'torrent', name: 'Torrent', schemes: ['magnet'] }, 'magnet'))
    expect(activeFor(entries, 'link-scheme', 'magnet')?.id).toBe(installedId('torrent'))
    const asking = accepted(backToBuiltIn(entries, 'link-scheme', 'magnet'))
    expect(activeFor(asking, 'link-scheme', 'magnet')).toBeUndefined()
    expect(rowsOf(asking, 'link-scheme', 'magnet')).toEqual(['Torrent:idle'])
  })

  it('puts the built-ins of an ordered key back on, above every installed row, and leaves the installed rows as they were', () => {
    const entries = seeded(
      builtIn('helios', 'network-node', ETH),
      installed(nodeDeclaration('a', [ETH]), ETH),
      installed(nodeDeclaration('b', [ETH]), ETH),
      builtIn('light', 'network-node', ETH)
    )
    const arranged = accepted(setState(accepted(setState(entries, { id: 'builtin:helios', key: ETH }, 'off')), { id: installedId('b'), key: ETH }, 'ask'))
    expect(rowsOf(arranged, 'network-node', ETH)).toEqual(['HELIOS:off', 'A:on', 'B:ask', 'LIGHT:on'])
    const back = accepted(backToBuiltIn(arranged, 'network-node', ETH))
    expect(rowsOf(back, 'network-node', ETH)).toEqual(['HELIOS:on', 'LIGHT:on', 'A:on', 'B:ask'])
    expect(entriesOf(back, 'network-node', ETH).map((entry) => entry.order)).toEqual([0, 1, 2, 3])
  })

  it('is refused for an additive type', () => {
    expect(backToBuiltIn([], 'account', 'account')).toEqual({ ok: false, reason: 'not-switchable' })
  })
})

describe('remove', () => {
  it('takes an installed row out and renumbers the key', () => {
    const entries = seeded(builtIn('helios', 'network-node', ETH), installed(nodeDeclaration('a', [ETH]), ETH), installed(nodeDeclaration('b', [ETH]), ETH))
    const after = accepted(remove(entries, { id: installedId('a'), key: ETH }))
    expect(rowsOf(after, 'network-node', ETH)).toEqual(['HELIOS:on', 'B:on'])
    expect(entriesOf(after, 'network-node', ETH).map((entry) => entry.order)).toEqual([0, 1])
    expect(remove(entries, { id: installedId('nope'), key: ETH })).toEqual({ ok: false, reason: 'unknown-entry' })
  })

  it('hands an exclusive key back to the built-in that was idle beside the active row it removes', () => {
    const entries = seeded(builtIn('btc', 'crypto', 'BTC_0_1'), installed(cryptoDeclaration('other', ['BTC_0_1']), 'BTC_0_1'))
    const replaced = replaceActive(entries, { id: installedId('other'), key: 'BTC_0_1' })
    if (!replaced.ok) throw new Error(replaced.reason)
    expect(rowsOf(accepted(remove(replaced.entries, { id: installedId('other'), key: 'BTC_0_1' })), 'crypto', 'BTC_0_1')).toEqual(['BTC:on'])
  })

  it('does not revive a built-in the person turned off', () => {
    const entries = seeded(builtIn('btc', 'crypto', 'BTC_0_1'), installed(cryptoDeclaration('other', ['BTC_0_1']), 'BTC_0_1'))
    const off = accepted(setState(entries, { id: 'builtin:btc', key: 'BTC_0_1' }, 'off'))
    const replaced = accepted(setState(off, { id: installedId('other'), key: 'BTC_0_1' }, 'on'))
    expect(rowsOf(accepted(remove(replaced, { id: installedId('other'), key: 'BTC_0_1' })), 'crypto', 'BTC_0_1')).toEqual(['BTC:off'])
  })
})

describe('a built-in', () => {
  const start = seeded(
    builtIn('helios', 'network-node', ETH),
    builtIn('ens', 'name-resolution', '.eth'),
    builtIn('btc', 'crypto', 'BTC_0_1'),
    builtIn('btc-list', 'address-list', 'BTC_0_1'),
    builtIn('nym', 'tunnel', 'browser'),
    builtIn('newtab', 'dashboard', 'dashboard'),
    builtIn('search-one', 'search', 'search'),
    installed(nodeDeclaration('a', [ETH]), ETH),
    installed(cryptoDeclaration('other', ['BTC_0_1']), 'BTC_0_1'),
    installed(addressListDeclaration('vanity', ['BTC_0_1']), 'BTC_0_1')
  )
  const builtInIds = (entries: readonly IntegrationEntry[]): string[] => entries.filter((entry) => entry.builtIn).map((entry) => entry.id).sort()

  it('is never removed: the registry refuses it row by row and as a whole integration', () => {
    for (const row of start.filter((entry) => entry.builtIn)) {
      expect(remove(start, { id: row.id, key: row.key }), row.id).toEqual({ ok: false, reason: 'built-in' })
      expect(removeIntegration(start, row.id), row.id).toEqual({ ok: false, reason: 'built-in' })
    }
  })

  it('can be turned off, and is then still there to be turned on', () => {
    const off = accepted(setState(start, { id: 'builtin:helios', key: ETH }, 'off'))
    expect(rowsOf(off, 'network-node', ETH)[0]).toBe('HELIOS:off')
    expect(builtInIds(off)).toEqual(builtInIds(start))
    expect(rowsOf(accepted(setState(off, { id: 'builtin:helios', key: ETH }, 'on')), 'network-node', ETH)[0]).toBe('HELIOS:on')
  })

  it('survives every operation, however they are chained', () => {
    const refs = start.map((entry) => ({ id: entry.id, key: entry.key }))
    let entries = start
    type Step = (current: readonly IntegrationEntry[], ref: { id: string, key: string }, index: number) => readonly IntegrationEntry[]
    const steps: Step[] = [
      (current, ref) => orElse(setState(current, ref, 'off'), current),
      (current, ref) => orElse(replaceActive(current, ref), current),
      (current, ref) => orElse(remove(current, ref), current),
      (current, ref) => orElse(removeIntegration(current, ref.id), current),
      (current, ref, index) => orElse(move(current, ref, index), current),
      (current, ref) => {
        const type = current.find((entry) => entry.id === ref.id)?.type
        return type === undefined ? current : orElse(backToBuiltIn(current, type, ref.key), current)
      },
      (current, ref) => orElse(makeDefault(current, ref), current),
      (current, ref) => accepted(setPrivateWindows(current, ref.id, false))
    ]
    for (const [round, step] of steps.entries()) {
      for (const [index, ref] of refs.entries()) {
        if (!entries.some((entry) => entry.id === ref.id && entry.key === ref.key)) continue
        entries = step(entries, ref, (index + round) % 3)
        expect(builtInIds(entries), `step ${String(round)} on ${ref.id}`).toEqual(builtInIds(start))
      }
    }
  })
})

describe('setPrivateWindows', () => {
  it('records the person\'s answer on every row of one integration and on no other', () => {
    const entries = seeded(
      builtIn('helios', 'network-node', ETH),
      installed(nodeDeclaration('drpc', [ETH, 'BTC_NET_0_1']), ETH),
      installed(nodeDeclaration('drpc', [ETH, 'BTC_NET_0_1']), 'BTC_NET_0_1')
    )
    const allowed = accepted(setPrivateWindows(entries, installedId('drpc'), true))
    expect(allowed.map((entry) => entry.privateWindows)).toEqual([undefined, true, true])
    expect(setPrivateWindows(entries, installedId('nope'), true)).toEqual({ ok: false, reason: 'unknown-entry' })
  })

  it('refuses a payment, which is never available in a private window', () => {
    const entries = seeded(builtIn('direct', 'payment', 'payment'))
    expect(setPrivateWindows(entries, 'builtin:direct', true)).toEqual({ ok: false, reason: 'not-switchable' })
  })

  it('can be given to a built-in, which the person may keep out of a private window', () => {
    const entries = seeded(builtIn('orivon-mnemonic', 'account', 'account'))
    expect(accepted(setPrivateWindows(entries, 'builtin:orivon-mnemonic', true))[0]?.privateWindows).toBe(true)
  })
})

describe('a widget row', () => {
  const WIDGET = { id: 'weather', name: 'Weather', entry: 'widget.html' }
  const home = installed({ type: 'dashboard', id: 'home', name: 'Home', entry: 'home.html' }, 'dashboard')
  const withWidget = (entries: readonly IntegrationEntry[], widget = WIDGET, origin = ORIGIN): readonly IntegrationEntry[] => accepted(addWidget(entries, { origin, widget, installedAt: 3 }))

  it('is added on, under the key widget:<id>, with an id outside the declarations\' and no principal or declaration', () => {
    const entries = withWidget(seeded(builtIn('newtab', 'dashboard', 'dashboard')))
    const row = entriesOf(entries, 'dashboard', 'widget:weather')[0]
    expect(row).toMatchObject({ id: `${ORIGIN}#widget:weather`, type: 'dashboard', key: 'widget:weather', origin: ORIGIN, builtIn: false, name: 'Weather', state: 'on', order: 0, widget: WIDGET })
    expect(row?.principal).toBeUndefined()
    expect(row?.declaration).toBeUndefined()
  })

  it('never becomes the active dashboard, and never replaces it: the group of a widget is additive', () => {
    const before = seeded(builtIn('newtab', 'dashboard', 'dashboard'), home)
    const after = withWidget(before)
    expect(activeFor(after, 'dashboard', 'dashboard')?.id).toBe('builtin:newtab')
    expect(rowsOf(after, 'dashboard', 'dashboard')).toEqual(rowsOf(before, 'dashboard', 'dashboard'))
    const row = { id: `${ORIGIN}#widget:weather`, key: 'widget:weather' }
    const replaced = replaceActive(after, row)
    expect(replaced.ok ? '' : replaced.reason).toBe('not-switchable')
    expect(activeFor(accepted(setState(after, row, 'off')), 'dashboard', 'dashboard')?.id).toBe('builtin:newtab')
    expect(accepted(setState(after, row, 'off')).find((entry) => entry.key === 'widget:weather')?.state).toBe('off')
    expect(setState(after, row, 'idle')).toEqual({ ok: false, reason: 'wrong-state' })
  })

  it('removing the active widget changes nothing about the dashboard', () => {
    const after = withWidget(seeded(builtIn('newtab', 'dashboard', 'dashboard'), home))
    const gone = accepted(removeIntegration(after, `${ORIGIN}#widget:weather`))
    expect(gone.map((entry) => `${entry.id}:${entry.state}`)).toEqual(seeded(builtIn('newtab', 'dashboard', 'dashboard'), home).map((entry) => `${entry.id}:${entry.state}`))
  })

  it('refuses a repeat, an origin that is not one, a name that is empty and a key that is not a widget\'s', () => {
    const once = withWidget([])
    expect(addWidget(once, { origin: ORIGIN, widget: WIDGET, installedAt: 3 })).toEqual({ ok: false, reason: 'duplicate' })
    expect(addWidget([], { origin: 'https://site.example#x', widget: WIDGET, installedAt: 3 })).toEqual({ ok: false, reason: 'invalid-entry' })
    expect(addWidget([], { origin: ORIGIN, widget: { ...WIDGET, name: '' }, installedAt: 3 })).toEqual({ ok: false, reason: 'invalid-entry' })
    expect(addWidget([], { origin: ORIGIN, widget: { ...WIDGET, id: 'Weather:x' }, installedAt: 3 })).toEqual({ ok: false, reason: 'invalid-entry' })
    expect(add([], installed({ type: 'dashboard', id: 'home', name: 'Home', entry: 'home.html' }, 'widget:home'))).toEqual({ ok: false, reason: 'invalid-entry' })
  })

  it('keeps a widget and a dashboard declaration of the same id apart', () => {
    const entries = withWidget(seeded(home), { ...WIDGET, id: 'home' })
    expect(entries.map((entry) => entry.id).sort()).toEqual([`${ORIGIN}#home`, `${ORIGIN}#widget:home`])
    expect(accepted(removeIntegration(entries, `${ORIGIN}#home`)).map((entry) => entry.id)).toEqual([`${ORIGIN}#widget:home`])
  })
})

describe('the places of the widgets', () => {
  const widget = (id: string) => ({ id, name: id, entry: `${id}.html` })
  const SECOND = 'https://other.example'
  const widgetIds = (entries: readonly IntegrationEntry[]): string[] => entries.filter((entry) => entry.widget !== undefined).map((entry) => entry.id)
  const three = (): readonly IntegrationEntry[] => {
    let entries = seeded(builtIn('newtab', 'dashboard', 'dashboard'))
    for (const id of ['clock', 'weather', 'news']) entries = accepted(addWidget(entries, { origin: ORIGIN, widget: widget(id), installedAt: 3 }))
    return entries
  }

  it('keeps the widgets of two sites that give theirs the same id', () => {
    const first = accepted(addWidget(seeded(), { origin: ORIGIN, widget: widget('weather'), installedAt: 3 }))
    const both = accepted(addWidget(first, { origin: SECOND, widget: widget('weather'), installedAt: 4 }))
    expect(widgetIds(both)).toEqual([`${ORIGIN}#widget:weather`, `${SECOND}#widget:weather`])
    expect(accepted(removeIntegration(both, `${ORIGIN}#widget:weather`)).map((entry) => entry.id)).toEqual([`${SECOND}#widget:weather`])
  })

  it('lists them in the order they were added', () => {
    expect(widgetIds(three())).toEqual([`${ORIGIN}#widget:clock`, `${ORIGIN}#widget:weather`, `${ORIGIN}#widget:news`])
  })

  it('puts one in the place of another, whatever their keys, the ones between shifting the other way', () => {
    const [clock, weather, news] = ['clock', 'weather', 'news'].map((id) => `${ORIGIN}#widget:${id}`) as [string, string, string]
    expect(widgetIds(accepted(moveWidget(three(), clock, weather)))).toEqual([weather, clock, news])
    expect(widgetIds(accepted(moveWidget(three(), clock, news)))).toEqual([weather, news, clock])
    expect(widgetIds(accepted(moveWidget(three(), news, clock)))).toEqual([news, clock, weather])
    expect(widgetIds(accepted(moveWidget(accepted(moveWidget(three(), clock, weather)), news, weather)))).toEqual([news, weather, clock])
  })

  it('moves nothing else, and leaves a widget where the others were', () => {
    const before = three()
    const after = accepted(moveWidget(before, `${ORIGIN}#widget:weather`, `${ORIGIN}#widget:clock`))
    expect(after.map((entry) => entry.id).filter((id) => !id.includes('#widget:'))).toEqual(before.map((entry) => entry.id).filter((id) => !id.includes('#widget:')))
    expect(after.length).toBe(before.length)
    expect(after.find((entry) => entry.id === 'builtin:newtab')).toBe(before.find((entry) => entry.id === 'builtin:newtab'))
    expect(after.map((entry) => entry.id !== 'builtin:newtab' && entry.widget === undefined)).toEqual(before.map((entry) => entry.id !== 'builtin:newtab' && entry.widget === undefined))
  })

  it('refuses a row that is no widget, an unknown row, and a widget put in its own place', () => {
    const entries = three()
    expect(moveWidget(entries, 'builtin:newtab', `${ORIGIN}#widget:clock`)).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(moveWidget(entries, `${ORIGIN}#widget:clock`, 'builtin:newtab')).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(moveWidget(entries, `${ORIGIN}#widget:other`, `${ORIGIN}#widget:clock`)).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(moveWidget(entries, `${ORIGIN}#widget:clock`, `${ORIGIN}#widget:clock`)).toEqual({ ok: false, reason: 'invalid-position' })
  })
})

describe('a one-list type (data gathering)', () => {
  const source = (name: string, key: string, extra = {}) => builtIn(name, 'data-gathering', key, extra)
  /** The type's rows as 'name' in the one list. */
  const listOf = (entries: readonly IntegrationEntry[]): string[] => entriesOfType(entries, 'data-gathering').map((entry) => entry.name)
  const gathering = (id: string, records: readonly string[]): Integration => ({ type: 'data-gathering', id, name: id.toUpperCase(), records })
  const start = (): readonly IntegrationEntry[] => seeded(
    source('owner', 'contenthash', { position: 0 }),
    source('node', 'ipfs', { position: 1 }),
    source('swarm', 'bzz', { position: 2 }),
    source('gateways', 'ipfs', { position: 3, state: 'ask' }),
    source('https', 'https', { position: 4 }),
    source('http', 'http', { position: 5, state: 'off' })
  )

  it('starts a built-in in the place and the state it names, whatever its key, and numbers the whole list', () => {
    const entries = start()
    expect(listOf(entries)).toEqual(['OWNER', 'NODE', 'SWARM', 'GATEWAYS', 'HTTPS', 'HTTP'])
    expect(entriesOfType(entries, 'data-gathering').map((entry) => `${entry.order}:${entry.state}`)).toEqual(['0:on', '1:on', '2:on', '3:ask', '4:on', '5:off'])
    expect(entriesOf(entries, 'data-gathering', 'ipfs').map((entry) => entry.name)).toEqual(['NODE', 'GATEWAYS'])
  })

  it('lands a row below the last row of its key, and a row of a new key after the sources tried first and before the web servers', () => {
    const entries = accepted(add(start(), installed(gathering('second', ['ipfs', 'arw']), 'ipfs')))
    expect(listOf(entries)).toEqual(['OWNER', 'NODE', 'SWARM', 'GATEWAYS', 'SECOND', 'HTTPS', 'HTTP'])
    const withArweave = accepted(add(entries, installed(gathering('second', ['ipfs', 'arw']), 'arw')))
    expect(entriesOfType(withArweave, 'data-gathering').map((entry) => entry.key)).toEqual(['contenthash', 'ipfs', 'bzz', 'ipfs', 'ipfs', 'arw', 'https', 'http'])
    expect(listOf(withArweave).slice(-2)).toEqual(['HTTPS', 'HTTP'])
    expect(entriesOfType(withArweave, 'data-gathering').map((entry) => entry.order)).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
  })

  it('moves a row among the rows of its key without moving any row of another key', () => {
    const entries = accepted(move(start(), { id: 'builtin:gateways', key: 'ipfs' }, 0))
    expect(listOf(entries)).toEqual(['OWNER', 'GATEWAYS', 'SWARM', 'NODE', 'HTTPS', 'HTTP'])
    expect(entriesOf(entries, 'data-gathering', 'ipfs').map((entry) => entry.name)).toEqual(['GATEWAYS', 'NODE'])
  })

  it('moves a row to any place of the list, across keys', () => {
    const entries = accepted(moveInList(start(), { id: 'builtin:https', key: 'https' }, 2))
    expect(listOf(entries)).toEqual(['OWNER', 'NODE', 'HTTPS', 'SWARM', 'GATEWAYS', 'HTTP'])
    expect(listOf(accepted(moveInList(entries, { id: 'builtin:owner', key: 'contenthash' }, 99)))).toEqual(['NODE', 'HTTPS', 'SWARM', 'GATEWAYS', 'HTTP', 'OWNER'])
    expect(entriesOfType(entries, 'data-gathering').map((entry) => entry.order)).toEqual([0, 1, 2, 3, 4, 5])
  })

  it('refuses a position that is not a place, a row that is not there, and a type that is ordered key by key', () => {
    const entries = start()
    expect(moveInList(entries, { id: 'builtin:https', key: 'https' }, -1)).toEqual({ ok: false, reason: 'invalid-position' })
    expect(moveInList(entries, { id: 'builtin:nope', key: 'https' }, 0)).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(moveInList(seeded(builtIn('helios', 'network-node', ETH)), { id: 'builtin:helios', key: ETH }, 0)).toEqual({ ok: false, reason: 'not-switchable' })
  })

  it('keeps the other rows where they are when one is switched or removed', () => {
    const entries = accepted(add(start(), installed(gathering('second', ['ipfs']), 'ipfs')))
    const switched = accepted(setState(entries, { id: 'builtin:node', key: 'ipfs' }, 'off'))
    expect(listOf(switched)).toEqual(listOf(entries))
    const removed = accepted(removeIntegration(entries, installedId('second')))
    expect(listOf(removed)).toEqual(['OWNER', 'NODE', 'SWARM', 'GATEWAYS', 'HTTPS', 'HTTP'])
    expect(entriesOfType(removed, 'data-gathering').map((entry) => entry.order)).toEqual([0, 1, 2, 3, 4, 5])
  })
})

describe('addExtension', () => {
  const HASH_A = 'a'.repeat(64)
  const HASH_B = 'b'.repeat(64)
  const ID = 'abcdefghijklmnopabcdefghijklmnop'
  const OTHER = 'ponmlkjihgfedcbaponmlkjihgfedcba'
  const PRINCIPAL = `chrome-extension://${ID}`
  const input = { id: ID, name: 'Blocker', uses: [{ code: ETH }], installedAt: 5 }

  it('adds a row that stands for the extension: its principal is its id, it has no site and no declaration, and it is on', () => {
    const after = accepted(addExtension(seeded(builtIn('helios', 'network-node', ETH)), input))
    expect(findEntry(after, { id: PRINCIPAL, key: 'extension' })).toEqual({
      id: PRINCIPAL,
      principal: PRINCIPAL,
      type: 'extension',
      key: 'extension',
      builtIn: false,
      name: 'Blocker',
      scope: 'browser',
      state: 'on',
      order: 0,
      uses: [{ code: ETH }],
      installedAt: 5
    })
  })

  it('lands below the rows of the type, moving none, and keeps other types where they are', () => {
    const before = seeded(builtIn('shield', 'extension', 'extension'), builtIn('helios', 'network-node', ETH))
    const after = accepted(addExtension(accepted(addExtension(before, input)), { ...input, id: OTHER, name: 'Reader' }))
    expect(rowsOf(after, 'extension', 'extension')).toEqual(['SHIELD:on', 'Blocker:on', 'Reader:on'])
    expect(entriesOf(after, 'network-node', ETH)).toEqual(entriesOf(before, 'network-node', ETH))
  })

  it('is the same row again for the same extension: an update renames it and changes what it uses, and moves nothing', () => {
    const first = accepted(addExtension(seeded(), input))
    const second = accepted(addExtension(first, { ...input, name: 'Blocker 2', uses: [], installedAt: 99 }))
    expect(second).toHaveLength(1)
    expect(second[0]).toMatchObject({ name: 'Blocker 2', uses: [], installedAt: 5, order: 0 })
  })

  it('keeps the site and the file hash of a copy a site carries, and takes the new hash with an update', () => {
    const carrier = { origin: 'https://site.example', hash: HASH_A }
    const first = accepted(addExtension(seeded(), { ...input, carrier }))
    expect(first[0]).toMatchObject({ carrier })
    const second = accepted(addExtension(first, { ...input, carrier: { origin: carrier.origin, hash: HASH_B } }))
    expect(second[0]?.carrier).toEqual({ origin: carrier.origin, hash: HASH_B })
    expect(accepted(addExtension(seeded(), input))[0]).not.toHaveProperty('carrier')
  })

  it('can add the row switched off, which an extension Orivon turned off needs, and leaves an existing row\'s switch alone', () => {
    const off = accepted(addExtension(seeded(), { ...input, off: true }))
    expect(off[0]?.state).toBe('off')
    const on = accepted(addExtension(seeded(), input))
    expect(accepted(addExtension(on, { ...input, off: true }))[0]?.state).toBe('on')
  })

  it('refuses what is not an extension id, an empty name, and a time that is not a time', () => {
    for (const bad of [{ ...input, id: 'not an id' }, { ...input, id: ID.toUpperCase() }, { ...input, name: '' }, { ...input, installedAt: Number.NaN }]) {
      expect(addExtension(seeded(), bad)).toEqual({ ok: false, reason: 'invalid-entry' })
    }
  })

  it('is taken away by remove, and by nothing that takes a site\'s integrations', () => {
    const rows = accepted(addExtension(seeded(), input))
    expect(accepted(remove(rows, { id: PRINCIPAL, key: 'extension' }))).toEqual([])
    expect(accepted(removeIntegration(rows, PRINCIPAL))).toEqual([])
  })

  it('follows its switch like any additive row', () => {
    const rows = accepted(addExtension(seeded(), input))
    const off = accepted(setState(rows, { id: PRINCIPAL, key: 'extension' }, 'off'))
    expect(off[0]?.state).toBe('off')
    expect(setState(rows, { id: PRINCIPAL, key: 'extension' }, 'idle')).toEqual({ ok: false, reason: 'wrong-state' })
  })
})

describe('a placeholder (the place of a record type no source gathers yet)', () => {
  const place = (key: string) => builtIn(`no-source-${key}`, 'data-gathering', key, { state: 'off', placeholder: true })
  const listOf = (entries: readonly IntegrationEntry[]): string[] => entriesOfType(entries, 'data-gathering').map((entry) => entry.name)
  const gathering = (id: string, records: readonly string[]): Integration => ({ type: 'data-gathering', id, name: id.toUpperCase(), records })
  const start = (): readonly IntegrationEntry[] => seeded(
    builtIn('node', 'data-gathering', 'ipfs', { position: 0 }),
    builtIn('https', 'data-gathering', 'https', { position: 1 }),
    place('arw'),
    place('magnet')
  )

  it('is a built-in row of its key that starts Off, after the other rows, and carries its mark', () => {
    expect(listOf(start())).toEqual(['NODE', 'HTTPS', 'NO-SOURCE-ARW', 'NO-SOURCE-MAGNET'])
    expect(entriesOf(start(), 'data-gathering', 'arw')[0]).toMatchObject({ builtIn: true, state: 'off', placeholder: true })
  })

  it('moves like any row of the list, and keeps its place when other rows move', () => {
    const moved = accepted(moveInList(start(), { id: 'builtin:no-source-arw', key: 'arw' }, 1))
    expect(listOf(moved)).toEqual(['NODE', 'NO-SOURCE-ARW', 'HTTPS', 'NO-SOURCE-MAGNET'])
    expect(listOf(accepted(moveInList(moved, { id: 'builtin:node', key: 'ipfs' }, 3)))).toEqual(['NO-SOURCE-ARW', 'HTTPS', 'NO-SOURCE-MAGNET', 'NODE'])
  })

  it('cannot be switched, so nothing can make it a source', () => {
    for (const state of ['on', 'ask', 'off'] as const) {
      expect(setState(start(), { id: 'builtin:no-source-arw', key: 'arw' }, state)).toEqual({ ok: false, reason: 'not-switchable' })
    }
  })

  it('stays Off when a key goes back to its built-ins', () => {
    const entries = accepted(add(start(), installed(gathering('mine', ['arw']), 'arw')))
    const back = accepted(backToBuiltIn(entries, 'data-gathering', 'arw'))
    expect(entriesOf(back, 'data-gathering', 'arw').map((entry) => `${entry.name}:${entry.state}`)).toEqual(['NO-SOURCE-ARW:off', 'MINE:on'])
  })

  it('is followed by the first source of its type, which lands right after it and leaves the other rows alone', () => {
    const moved = accepted(moveInList(start(), { id: 'builtin:no-source-arw', key: 'arw' }, 1))
    const after = accepted(add(moved, installed(gathering('mine', ['arw']), 'arw')))
    expect(listOf(after)).toEqual(['NODE', 'NO-SOURCE-ARW', 'MINE', 'HTTPS', 'NO-SOURCE-MAGNET'])
    expect(listOf(accepted(removeIntegration(after, installedId('mine'))))).toEqual(listOf(moved))
  })
})

