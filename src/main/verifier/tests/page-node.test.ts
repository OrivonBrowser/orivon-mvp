import { describe, expect, it, vi } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { createPageNode, declaredListens, declaredLoopbackPort, declaredNodeOf } from '../page-node.js'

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
    expect(await node.restart()).toEqual({ state: 'ready', peers: 0 })
    expect(node.processInfo()).toBeUndefined()
    expect(node.held()).toBe(false)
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
