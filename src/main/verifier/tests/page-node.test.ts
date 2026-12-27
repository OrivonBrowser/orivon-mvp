import { describe, expect, it, vi } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { API_PORT_WORDS, HELD_RANGE_PORTS, apiPortWordOf, createPageNode, declaredListens, declaredListensOf, declaredLoopbackPort, declaredNodeOf, portHolderOf } from '../page-node.js'
import type { PortHolder } from '../page-node.js'

const CODE = 'SOME_NET_0_1'

function row (overrides: Partial<IntegrationEntry> & { listen?: readonly string[] } = {}): IntegrationEntry {
  const { listen = ['24451'], ...rest } = overrides
  return {
    id: 'https://nodes.example#node',
    type: 'network-node',
    key: CODE,
    builtIn: false,
    name: 'A node',
    scope: 'global',
    state: 'on',
    order: 0,
    installedAt: 0,
    declaration: { type: 'network-node', id: 'node', name: 'A node', hosting: 'page', entry: 'node.html', codes: [CODE], local: true, capabilities: { net: { tcp: { listen: { local: listen } } } } },
    ...rest
  } as IntegrationEntry
}

describe('the loopback port a node declares', () => {
  it('is the first port of its tcp.listen.local, whatever range it is written as', () => {
    expect(declaredLoopbackPort(row({ listen: ['24451'] }))).toBe(24_451)
    expect(declaredLoopbackPort(row({ listen: ['30000-30010', '24451'] }))).toBe(30_000)
  })

  it('is none for a declaration that lists no loopback listener, a privileged port, or another type', () => {
    expect(declaredLoopbackPort(row({ listen: [] }))).toBeUndefined()
    expect(declaredLoopbackPort(row({ listen: ['80'] }))).toBeUndefined()
    expect(declaredLoopbackPort({})).toBeUndefined()
  })
})

describe('the loopback ports every installed integration\'s declaration says its page listens on', () => {
  const principal = (id: string): string => `integration:https://nodes.example#${id}`
  const declares = (id: string, listen: { readonly local?: readonly string[], readonly network?: readonly string[] }, extra: Partial<IntegrationEntry> = {}, ownerless = false): IntegrationEntry => ({
    ...row({ id, listen: [] }),
    ...(ownerless ? {} : { principal: principal(id) }),
    declaration: { type: 'network-node', id, name: id, hosting: 'page', entry: 'node.html', codes: [CODE], local: true, capabilities: { net: { tcp: { listen } } } },
    ...extra
  } as IntegrationEntry)

  it('are every range of both scopes, held for the principal of the row, whatever its state', () => {
    const found = declaredListens([
      declares('a', { local: ['24451'], network: ['30000-30010'] }),
      declares('b', { local: ['1633-1634'] }, { state: 'off' })
    ])
    expect(found).toEqual([
      { principal: principal('a'), lo: 24_451, hi: 24_451 },
      { principal: principal('a'), lo: 30_000, hi: 30_010 },
      { principal: principal('b'), lo: 1_633, hi: 1_634 }
    ])
  })

  it('hold nothing for a pattern a listen grant could not carry, a row with no principal, or a declaration with no listener', () => {
    expect(declaredListens([
      declares('a', { local: ['*', '80', '1000-2000', 'not a port', '0443', '24451-1'] }),
      declares('b', { local: ['24451'] }, {}, true),
      declares('c', {}),
      { principal: principal('d'), declaration: { type: 'crypto', id: 'd', name: 'd', codes: ['X_0_1'] } } as unknown as IntegrationEntry
    ])).toEqual([])
  })
})

describe('what a declared range holds', () => {
  const principal = (id: string): string => `integration:https://nodes.example#${id}`
  const declares = (id: string, ...local: string[]): IntegrationEntry => ({
    ...row({ id, listen: [] }),
    principal: principal(id),
    declaration: { type: 'network-node', id, name: id, hosting: 'page', entry: 'node.html', codes: [CODE], local: true, capabilities: { net: { tcp: { listen: { local } } } } }
  } as IntegrationEntry)
  const listening = (...held: Array<readonly [string, number[]]>) => (who: string): ReadonlySet<number> => new Set(held.find(([id]) => principal(id) === who)?.[1] ?? [])

  it('is the whole declaration for a port and for a range of at most HELD_RANGE_PORTS ports, listening or not', () => {
    expect(HELD_RANGE_PORTS).toBe(16)
    expect(declaredListens([declares('a', '24451', '30000-30015')])).toEqual([
      { principal: principal('a'), lo: 24_451, hi: 24_451 },
      { principal: principal('a'), lo: 30_000, hi: 30_015 }
    ])
  })

  it('is only the ports it listens on now for a wider range, so a declaration of every port keeps no other principal off a port it does not use', () => {
    const wide = [declares('a', '1024-65535')]
    expect(declaredListens(wide)).toEqual([])
    expect(declaredListens(wide, listening(['a', [11_434, 11_435, 70_000]]))).toEqual([{ principal: principal('a'), lo: 11_434, hi: 11_435 }])
    expect(declaredListens([declares('a', '30000-30016')], listening(['a', [29_999, 30_016]]))).toEqual([{ principal: principal('a'), lo: 30_016, hi: 30_016 }])
  })

  it('is held for those who listen on a port that several declare, and for all of them while none does', () => {
    const both = [declares('a', '40000'), declares('b', '40000')]
    expect(declaredListens(both)).toEqual([{ principal: principal('a'), lo: 40_000, hi: 40_000 }, { principal: principal('b'), lo: 40_000, hi: 40_000 }])
    expect(declaredListens(both, listening(['b', [40_000]]))).toEqual([{ principal: principal('b'), lo: 40_000, hi: 40_000 }])
    expect(declaredListens(both, listening(['a', [40_000]], ['b', [40_000]]))).toHaveLength(2)
  })

  it('keeps the rest of a range when one port of it goes to another principal', () => {
    const found = declaredListens([declares('a', '40000-40003'), declares('b', '40001')], listening(['b', [40_001]]))
    expect(found).toEqual([
      { principal: principal('a'), lo: 40_000, hi: 40_000 },
      { principal: principal('a'), lo: 40_002, hi: 40_003 },
      { principal: principal('b'), lo: 40_001, hi: 40_001 }
    ])
  })

  it('leaves a wide range of one principal out of a port another declares by name, which that one holds', () => {
    const found = declaredListens([declares('a', '1024-65535'), declares('b', '1633')])
    expect(found).toEqual([{ principal: principal('b'), lo: 1_633, hi: 1_633 }])
  })

  it('are read from the registry\'s rows and the broker\'s listeners as they are now, and nothing is held while either is not up', () => {
    let entries = [declares('a', '24451', '30000-30031')]
    const listeners = new Set([30_001])
    const sources = { integrations: { entries: () => entries }, broker: { app: { listenPortsSync: () => listeners } } }
    expect(declaredListensOf({})).toEqual([])
    expect(declaredListensOf({ integrations: { entries: () => entries } })).toEqual([{ principal: principal('a'), lo: 24_451, hi: 24_451 }])
    expect(declaredListensOf({ broker: sources.broker })).toEqual([])
    expect(declaredListensOf(sources)).toEqual([{ principal: principal('a'), lo: 24_451, hi: 24_451 }, { principal: principal('a'), lo: 30_001, hi: 30_001 }])
    entries = [...entries, declares('b', '25000')]
    listeners.add(30_002)
    expect(declaredListensOf(sources)).toEqual(declaredListens(entries, () => listeners))
    expect(declaredListensOf(sources)).toContainEqual({ principal: principal('b'), lo: 25_000, hi: 25_000 })
  })
})

describe('the installed node that answers a code', () => {
  it('is the first row that is on, in the person\'s order, and carries a declared port', () => {
    const rows = [row({ id: 'a', name: 'First', state: 'off', order: 0 }), row({ id: 'b', name: 'Second', order: 1, listen: ['25000'] })]
    expect(declaredNodeOf(rows, CODE)).toEqual({ name: 'Second', port: 25_000, on: true })
  })

  it('is the first row when every one is off, so the person can be told which node is off', () => {
    expect(declaredNodeOf([row({ state: 'off' })], CODE)).toEqual({ name: 'A node', port: 24_451, on: false })
  })

  it('ignores a built-in row, a row of another code, and one that declares no port', () => {
    expect(declaredNodeOf([row({ builtIn: true }), row({ key: 'OTHER_0_1' }), row({ listen: [] })], CODE)).toBeUndefined()
  })
})

describe('a node that runs as an integration\'s page', () => {
  const MISSING = 'No node is installed'

  it('is ready at the declared loopback port, with nothing for the browser to start', async () => {
    const node = createPageNode({ node: () => ({ name: 'A node', port: 24_451, on: true }), missing: MISSING })
    expect(node.endpoint()).toBe('http://127.0.0.1:24451')
    expect(await node.ensure()).toEqual({ state: 'ready', peers: 0 })
  })

  it('says why it is off: none installed, turned off in Integrations, or the build\'s own reason', () => {
    let declared: ReturnType<Parameters<typeof createPageNode>[0]['node']> = undefined
    let disabled: string | undefined
    const node = createPageNode({ node: () => declared, disabled: () => disabled, missing: MISSING })
    expect(node.state()).toEqual({ state: 'off', reason: MISSING })
    declared = { name: 'A node', port: 24_451, on: false }
    expect(node.state()).toEqual({ state: 'off', reason: 'A node is turned off in Integrations' })
    declared = { name: 'A node', port: 24_451, on: true }
    disabled = 'The person reads from gateways'
    expect(node.state()).toEqual({ state: 'off', reason: 'The person reads from gateways' })
  })

  it('is the stand-in a test build names, whatever is installed', () => {
    const node = createPageNode({ node: () => undefined, missing: MISSING, standIn: () => ({ endpoint: 'http://127.0.0.1:5555' }) })
    expect(node.endpoint()).toBe('http://127.0.0.1:5555')
    expect(node.state()).toEqual({ state: 'ready', peers: 0 })
  })

  it('says whether a stand-in is named now, and never has one unless the build names it', () => {
    let named: { endpoint: string } | undefined
    const node = createPageNode({ node: () => undefined, missing: MISSING, standIn: () => named })
    expect(node.standsIn()).toBe(false)
    named = { endpoint: 'http://127.0.0.1:5555' }
    expect(node.standsIn()).toBe(true)
    expect(createPageNode({ node: () => ({ name: 'A node', port: 24_451, on: true }), missing: MISSING }).standsIn()).toBe(false)
  })

  it('tells its listeners once when a refresh finds the state or the endpoint changed, and the endpoint\'s listeners only for the endpoint', () => {
    let declared: { name: string, port: number, on: boolean } | undefined
    const node = createPageNode({ node: () => declared, missing: MISSING })
    const changed = vi.fn()
    const moved = vi.fn()
    node.onChange(changed)
    node.onEndpointChange(moved)
    expect(node.refresh()).toBe(false)
    declared = { name: 'A node', port: 24_451, on: true }
    expect(node.refresh()).toBe(true)
    expect(changed).toHaveBeenCalledTimes(1)
    expect(moved).toHaveBeenCalledTimes(1)
    declared = { name: 'A node', port: 24_451, on: false }
    expect(node.refresh()).toBe(true)
    expect(changed).toHaveBeenCalledTimes(2)
    expect(moved).toHaveBeenCalledTimes(1)
    expect(node.refresh()).toBe(false)
  })
})

describe('a node that runs as an integration\'s page is ready only on a port its page holds', () => {
  const MISSING = 'No node is installed'
  const NODE = { name: 'A node', port: 24_451, on: true, principal: 'integration:https://nodes.example#node' }

  it('says it is starting while nobody listens on its port, and failed, with the port, while another principal does', () => {
    let holder: PortHolder | undefined = 'nobody'
    const asked: Array<[string, number]> = []
    const node = createPageNode({ node: () => NODE, missing: MISSING, holder: (principal, port) => { asked.push([principal, port]); return holder } })

    expect(node.state()).toEqual({ state: 'starting' })
    holder = 'other'
    expect(node.state()).toEqual({ state: 'failed', reason: 'port 24451 is held by another program or integration, so A node cannot take it' })
    holder = 'page'
    expect(node.state()).toEqual({ state: 'ready', peers: 0 })
    expect(asked[0]).toEqual([NODE.principal, 24_451])
  })

  it('answers what its state says through ensure, which starts nothing', async () => {
    const node = createPageNode({ node: () => NODE, missing: MISSING, holder: () => 'other' })
    expect((await node.ensure()).state).toBe('failed')
  })

  it('stays as ready as it is on when nothing says who listens: no holder, a holder that does not know, or a row with no principal', () => {
    expect(createPageNode({ node: () => NODE, missing: MISSING }).state()).toEqual({ state: 'ready', peers: 0 })
    expect(createPageNode({ node: () => NODE, missing: MISSING, holder: () => undefined }).state()).toEqual({ state: 'ready', peers: 0 })
    const { principal: _none, ...ownerless } = NODE
    expect(createPageNode({ node: () => ownerless, missing: MISSING, holder: () => 'other' }).state()).toEqual({ state: 'ready', peers: 0 })
  })

  it('is off whatever the port says while the person has it off, and never asks who listens', () => {
    const holder = vi.fn(() => 'page' as const)
    expect(createPageNode({ node: () => ({ ...NODE, on: false }), missing: MISSING, holder }).state()).toEqual({ state: 'off', reason: 'A node is turned off in Integrations' })
    expect(holder).not.toHaveBeenCalled()
  })

  it('tells its listeners once when its page takes the port or another principal does', () => {
    let holder: PortHolder = 'nobody'
    const node = createPageNode({ node: () => NODE, missing: MISSING, holder: () => holder })
    const changed = vi.fn()
    node.onChange(changed)
    expect(node.refresh()).toBe(false)
    holder = 'page'
    expect(node.refresh()).toBe(true)
    expect(node.refresh()).toBe(false)
    holder = 'other'
    expect(node.refresh()).toBe(true)
    expect(changed).toHaveBeenCalledTimes(2)
  })

  it('reads who listens from the broker: the page itself, any other principal, or nobody, and nothing while the broker is not up', () => {
    const broker = { listenPortsSync: (principal: string) => new Set(principal === NODE.principal ? [24_451] : [24_452]), listenedPortsSync: () => new Set([24_451, 24_452, 24_453]) }
    expect(portHolderOf(broker, NODE.principal, 24_451)).toBe('page')
    expect(portHolderOf(broker, NODE.principal, 24_452)).toBe('other')
    expect(portHolderOf(broker, NODE.principal, 24_454)).toBe('nobody')
    expect(portHolderOf(undefined, NODE.principal, 24_451)).toBeUndefined()
  })

  it('reads a moved listener as the page\'s own, and names where it really listens', () => {
    const broker = { listenPortsSync: (principal: string) => new Set(principal === NODE.principal ? [50_000] : []), listenedPortsSync: () => new Set([50_000]), movedPortSync: (_principal: string, port: number) => port === 24_451 ? 50_000 : undefined }
    expect(portHolderOf(broker, NODE.principal, 24_451)).toEqual({ movedTo: 50_000 })

    let holder: PortHolder = 'nobody'
    const node = createPageNode({ node: () => NODE, missing: MISSING, holder: () => holder })
    const moved = vi.fn()
    node.onEndpointChange(moved)
    expect(node.endpoint()).toBe('http://127.0.0.1:24451')
    holder = { movedTo: 50_000 }
    expect(node.refresh()).toBe(true)
    expect(node.state()).toEqual({ state: 'ready', peers: 0 })
    expect(node.endpoint()).toBe('http://127.0.0.1:50000')
    expect(moved).toHaveBeenCalledTimes(1)
  })

  it('carries the principal of the row it found', () => {
    const rows = [{ ...row({ id: 'a' }), principal: 'integration:https://nodes.example#a' }]
    expect(declaredNodeOf(rows, CODE)).toEqual({ name: 'A node', port: 24_451, on: true, principal: 'integration:https://nodes.example#a' })
  })
})

describe('where a node\'s API port stands, in the words the bug report states', () => {
  it('says held while the node\'s own page holds the port, taken while another integration does, and not-held while no integration does (a program outside the browser may)', () => {
    expect(apiPortWordOf('page')).toBe('held')
    expect(apiPortWordOf('other')).toBe('taken')
    expect(apiPortWordOf('nobody')).toBe('not-held')
  })

  it('says moved while the node\'s page listens on another port than the declared one', () => {
    expect(apiPortWordOf({ movedTo: 50_000 })).toBe('moved')
  })

  it('says nothing while the broker is not up, and has no word beyond those four', () => {
    expect(apiPortWordOf(undefined)).toBeUndefined()
    expect([...API_PORT_WORDS]).toEqual(['held', 'taken', 'not-held', 'moved'])
  })

  it('names the port a node cannot take, in the words its state fails with, while another principal holds it', () => {
    const node = createPageNode({ node: () => ({ name: 'A node', port: 24_451, on: true, principal: 'p' }), missing: 'none', holder: () => 'other' })
    expect(node.state()).toEqual({ state: 'failed', reason: 'port 24451 is held by another program or integration, so A node cannot take it' })
  })
})
