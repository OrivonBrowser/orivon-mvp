import { describe, expect, it, vi } from 'vitest'
import type { EthProviderEntry } from '../../../protocols/verifier-host/protocol.js'
import type { CodeProvider } from '../../standards/standard-router.js'
import { createEthereumNodes, ethNodeStateFrom, rowOfProvider } from '../ethereum-nodes.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'

const provider = (id: string, name: string, change: Partial<CodeProvider> = {}): CodeProvider => ({ id, name, where: 'this computer', codes: ['ETH_NET_0_1'], call: async () => null, ...change })

/** The light client is the package's row, an installed node like any other: it is told of by a handle, and has no entry of its own. */
const HELIOS = provider('integration:orivon-helios#helios', 'Ethereum light client')
const LONG_ID = `integration:${'a'.repeat(120)}#node`

function setup (initial: CodeProvider[]) {
  let order = initial
  const sent: Array<readonly EthProviderEntry[]> = []
  const nodes = createEthereumNodes({
    standards: () => ({ providers: { providersFor: () => order }, groupsOf: () => ['read'] }),
    send: (list) => { sent.push(list) },
    log: () => {}
  })
  return { nodes, sent, move: (next: CodeProvider[]) => { order = next } }
}

describe('the Ethereum nodes the host is told of', () => {
  it('lists the nodes in the person\'s order, each by a short handle, the light client among them and with no entry of its own', () => {
    const { nodes } = setup([provider(LONG_ID, 'dRPC'), HELIOS])
    const list = nodes.entries()
    expect(list?.every((entry) => entry.kind === 'node')).toBe(true)
    expect(list?.[1]).toMatchObject({ kind: 'node', name: 'Ethereum light client' })
    expect(list?.[0]).toMatchObject({ kind: 'node', name: 'dRPC' })
    const handle = (list?.[0] as { handle: string }).handle
    expect(handle).toMatch(/^[a-z0-9]{1,32}$/)
    expect(nodes.providerOf(handle)).toBe(LONG_ID)
    expect(nodes.providerOf((list?.[1] as { handle: string }).handle)).toBe(HELIOS.id)
  })

  it('has no list before the standards exist', () => {
    const nodes = createEthereumNodes({ standards: () => undefined, send: () => {} })
    expect(nodes.entries()).toBeUndefined()
  })

  it('gives the same handle to the same node whatever its place', () => {
    const { nodes, move } = setup([provider('a', 'A'), HELIOS])
    const first = nodes.entries()?.[0]
    move([HELIOS, provider('a', 'A')])
    expect(nodes.entries()?.[1]).toEqual(first)
  })

  it('maps no handle that the last list did not give, and forgets the handles of the one before', () => {
    const { nodes, move } = setup([provider('a', 'A'), HELIOS])
    const handle = (nodes.entries()?.[0] as { handle: string }).handle
    expect(nodes.providerOf('nffffffffffff')).toBeUndefined()
    move([HELIOS])
    nodes.entries()
    expect(nodes.providerOf(handle)).toBeUndefined()
  })

  it('leaves out a node that answers only some of the groups the read-only code keeps', () => {
    const { nodes } = setup([provider('narrow', 'Narrow', { groups: { ETH_NET_0_1: ['broadcast'] } }), provider('reads', 'Reads', { groups: { ETH_NET_0_1: ['read'] } }), HELIOS])
    expect(nodes.entries()?.map((entry) => entry.kind === 'node' ? entry.name : 'helios')).toEqual(['Reads', 'Ethereum light client'])
  })

  it('names a node as the person can be shown it: no control characters, at most 64 long, and something when it has no name', () => {
    const { nodes } = setup([provider('a', 'd‮RPC'), provider('b', 'n'.repeat(100)), provider('c', '​')])
    const names = nodes.entries()?.flatMap((entry) => entry.kind === 'node' ? [entry.name] : [])
    expect(names).toEqual(['dRPC', 'n'.repeat(64), 'Ethereum node'])
  })

  it('qualifies a node whose name would read as one of Orivon\'s own sources, within the length the host carries', () => {
    const { nodes } = setup([provider('a', 'Helios'), provider('b', ' H e l i o s '), provider('c', `Helios${'!'.repeat(58)}`), provider('d', 'ENS')])
    const names = nodes.entries()?.flatMap((entry) => entry.kind === 'node' ? [entry.name] : []) ?? []
    expect(names).toEqual(['Helios (installed node)', 'H e l i o s (installed node)', `Helios${'!'.repeat(41)} (installed node)`, 'ENS (installed node)'])
    for (const name of names) expect(name.length).toBeLessThanOrEqual(64)
  })

  it('is not told of a node twice, and holds at most sixteen', () => {
    const many = Array.from({ length: 20 }, (_, i) => provider(`node-${String(i)}`, `Node ${String(i)}`))
    const { nodes } = setup([many[0]!, many[0]!, ...many.slice(1), HELIOS])
    expect(nodes.entries()?.length).toBe(16)
  })

  it('sends the host a list when the registry changed it, and only then', () => {
    const { nodes, sent, move } = setup([HELIOS])
    nodes.entries()
    nodes.changed()
    expect(sent).toEqual([])
    move([provider('a', 'A'), HELIOS])
    nodes.changed()
    nodes.changed()
    expect(sent.length).toBe(1)
    expect(sent[0]?.[1]).toMatchObject({ kind: 'node', name: 'Ethereum light client' })
    move([HELIOS])
    nodes.changed()
    expect(sent.length).toBe(2)
  })

  it('does not send before it knows what the host holds', () => {
    const send = vi.fn()
    const nodes = createEthereumNodes({ standards: () => undefined, send })
    nodes.changed()
    expect(send).not.toHaveBeenCalled()
  })

  it('tells the host a node is catching up, and sends the list again when that changes', () => {
    let state: 'syncing' | undefined = 'syncing'
    const sent: Array<readonly EthProviderEntry[]> = []
    const nodes = createEthereumNodes({ standards: () => ({ providers: { providersFor: () => [provider('a', 'A'), HELIOS] }, groupsOf: () => ['read'] }), send: (list) => { sent.push(list) }, stateOf: () => state, log: () => {} })
    expect(nodes.entries()?.[0]).toMatchObject({ kind: 'node', name: 'A', state: 'syncing' })
    nodes.changed()
    expect(sent).toEqual([])
    state = undefined
    nodes.changed()
    expect(sent.length).toBe(1)
    expect(sent[0]?.[0]).not.toHaveProperty('state')
  })

  it('reads a node\'s state from its row\'s health: starting is starting, needing setup is syncing, working and failing are neither', () => {
    const row = { id: 'a#node' } as IntegrationEntry
    const health = (status: string) => ({ healthOf: () => ({ status }) as never })
    expect(ethNodeStateFrom(row, health('starting'))).toBe('starting')
    expect(ethNodeStateFrom(row, health('needs-setup'))).toBe('syncing')
    expect(ethNodeStateFrom(row, health('working'))).toBeUndefined()
    expect(ethNodeStateFrom(row, health('failing'))).toBeUndefined()
    expect(ethNodeStateFrom(undefined, health('starting'))).toBeUndefined()
    expect(ethNodeStateFrom(row, undefined)).toBeUndefined()
  })
})

describe('the registry row behind a handle', () => {
  it('is an installed node\'s origin and declaration, the row its rating is filed under', () => {
    const { nodes } = setup([provider('integration:https://node.example#node', 'Added node'), HELIOS])
    const handle = (nodes.entries()?.[0] as { handle: string }).handle
    expect(nodes.rowOf(handle)).toEqual({ row: 'https://node.example#node', name: 'Added node' })
    expect(rowOfProvider('builtin:eth-net')).toBe('builtin:eth-net')
  })

  it('is none for a handle the last list did not give', () => {
    const { nodes } = setup([provider('integration:https://node.example#node', 'Added node')])
    nodes.entries()
    expect(nodes.rowOf('nffffffffffff')).toBeUndefined()
  })
})

describe('the handle of a provider', () => {
  it('is the one the list gave it, and one no list gave when the provider is in none', () => {
    const { nodes } = setup([provider('integration:https://node.example#node', 'Added node')])
    const handle = (nodes.entries()?.[0] as { handle: string }).handle
    expect(nodes.handleOf('integration:https://node.example#node')).toBe(handle)
    const other = nodes.handleOf('integration:https://gone.example#node')
    expect(other).toMatch(/^[a-z0-9]{1,32}$/)
    expect(nodes.providerOf(other)).toBeUndefined()
    expect(nodes.rowOf(other)).toBeUndefined()
  })
})
