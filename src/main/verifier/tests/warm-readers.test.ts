// What typing an address starts ahead of Enter (`../warm-readers.ts`), case by case, over a real address table with a stand-in name router.
import { describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { ProtocolAddresses } from '../../../protocols/address.js'
import type { LoadRow } from '../../../protocols/resolution/load-order.js'
import { createWarmReaders } from '../warm-readers.js'
import type { WarmDeps } from '../warm-readers.js'

const IPFS = integrationPrincipal('https://ipfs.example', 'ipfs') as string
const SWARM = integrationPrincipal('https://swarm.example', 'swarm') as string
const ENS = integrationPrincipal('https://ens.example', 'ens') as string
const HELIOS = integrationPrincipal('https://helios.example', 'helios') as string
const OTHER = integrationPrincipal('https://other.example', 'chain') as string

function world (changes: Partial<WarmDeps> = {}) {
  const addresses = new ProtocolAddresses([], { pathOf: (host) => host.endsWith('.eth') || host.endsWith('.orivon') ? 'integration' : 'engine', decisionOf: () => undefined, answeredByAThirdParty: () => false, decidedAsContent: () => false })
  addresses.claimSchemes([
    { scheme: 'ipfs', followsNames: true, by: { row: 'h1', name: 'IPFS' } },
    { scheme: 'bzz', followsNames: true, by: { row: 'h2', name: 'Swarm' } }
  ], () => {})
  const started: string[] = []
  const knocked: string[] = []
  const clock = { at: 1000 }
  const order: LoadRow[] = [{ id: 'owner', mode: 'on' }, { id: 'ipfs-node', mode: 'on' }, { id: 'swarm-node', mode: 'on' }, { id: 'ipfs-gateways', mode: 'ask' }]
  const deps: WarmDeps = {
    addresses,
    onTunnel: () => false,
    resolver: () => ({ provider: ENS, uses: ['chain_0_1'] }),
    providers: () => [HELIOS],
    schemeClaimant: (scheme) => scheme === 'ipfs' ? IPFS : scheme === 'bzz' ? SWARM : undefined,
    nameScheme: () => undefined,
    loadOrder: () => order,
    contentRows: () => [{ id: 'ipfs-node', reader: IPFS }, { id: 'swarm-node', reader: SWARM }, { id: 'ipfs-gateways', reader: IPFS }],
    failing: () => false,
    start: async (principal) => { started.push(principal) },
    startNode: (row) => { knocked.push(row) },
    now: () => clock.at,
    ...changes
  }
  return { warm: createWarmReaders(deps), started, knocked, clock, order }
}

describe('createWarmReaders', () => {
  const ADDRESS = 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'

  it('starts nothing for a typed scheme whose every row is on Ask or Off', () => {
    const { warm, started, knocked } = world({ loadOrder: () => [{ id: 'ipfs-node', mode: 'ask' }, { id: 'ipfs-gateways', mode: 'off' }] })
    warm(ADDRESS)
    expect([started, knocked]).toEqual([[], []])
  })

  it('names the row it starts the reader for, so that only that row’s node is asked for', () => {
    const on = world()
    on.warm(ADDRESS)
    expect(on.knocked).toEqual(['ipfs-node'])
    const gateways = world({ loadOrder: () => [{ id: 'ipfs-node', mode: 'ask' }, { id: 'ipfs-gateways', mode: 'on' }] })
    gateways.warm(ADDRESS)
    gateways.warm('vitalik.eth')
    expect(gateways.started).toEqual([IPFS, ENS, HELIOS])
    expect(gateways.knocked).toEqual(['ipfs-gateways'])
  })

  it('starts nothing for a Web2 address that only a resolver of every name takes', () => {
    const addresses = new ProtocolAddresses([], { pathOf: () => 'integration', decisionOf: () => undefined, answeredByAThirdParty: () => false, decidedAsContent: () => false })
    const { warm, started } = world({ addresses, resolver: () => ({ provider: OTHER, uses: [], every: true }) })
    warm('example.com')
    expect(started).toEqual([])
    warm('name.notadomainanywhere')
    expect(started).toContain(OTHER)
  })

  it('starts the integration that claims the scheme of a typed address', () => {
    const { warm, started } = world()
    warm('ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi/x')
    expect(started).toEqual([IPFS])
  })

  it('starts the name resolver, what it reads through, and the reader of the scheme the name was last shown under', () => {
    const { warm, started } = world({ nameScheme: () => 'bzz' })
    warm('vitalik.eth')
    expect(started).toEqual([ENS, HELIOS, SWARM])
  })

  it('takes the reader of the first On row for a name with no remembered scheme', () => {
    const { warm, started } = world()
    warm('vitalik.eth/page')
    expect(started).toEqual([ENS, HELIOS, IPFS])
  })

  it('starts no reader when the name was last shown from a server', () => {
    const { warm, started } = world({ nameScheme: () => 'https' })
    warm('vitalik.eth')
    expect(started).toEqual([ENS, HELIOS])
  })

  it('never starts the reader of a row on Ask or Off', () => {
    const { warm, started } = world({ loadOrder: () => [{ id: 'ipfs-node', mode: 'off' }, { id: 'ipfs-gateways', mode: 'ask' }] })
    warm('vitalik.eth')
    expect(started).toEqual([ENS, HELIOS])
  })

  it('starts nothing on a tunnel, asking about the site the address is served at', () => {
    const onTunnel = vi.fn(() => true)
    const { warm, started } = world({ onTunnel })
    warm('vitalik.eth', 'socks5')
    warm('ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi')
    expect(started).toEqual([])
    expect(onTunnel).toHaveBeenNthCalledWith(1, 'https://vitalik.eth', 'socks5')
    expect(onTunnel).toHaveBeenNthCalledWith(2, 'https://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi.ipfs.orivon', undefined)
  })

  it('starts nothing for a Web2 address, a search or a half-typed name', () => {
    const { warm, started } = world()
    for (const typed of ['example.com', 'https://example.com/a', 'weather in rome', 'vita', 'foo://bar', '']) warm(typed)
    expect(started).toEqual([])
  })

  it('leaves a failing integration alone and takes the next provider of a code', () => {
    const { warm, started } = world({ failing: (principal) => principal === HELIOS || principal === IPFS, providers: () => [HELIOS, OTHER] })
    warm('vitalik.eth')
    expect(started).toEqual([ENS, OTHER])
  })

  it('starts each integration once in ten seconds, however many keys are typed', () => {
    const { warm, started, clock } = world()
    for (let key = 0; key < 10; key++) { warm(`vitalik.eth/${'a'.repeat(key)}`); clock.at += 100 }
    expect(started).toEqual([ENS, HELIOS, IPFS])
    clock.at += 10_000
    warm('vitalik.eth')
    expect(started).toHaveLength(6)
  })

  it('keeps a failed start quiet', async () => {
    const { warm } = world({ start: async () => { throw new Error('no host') } })
    expect(() => { warm('vitalik.eth') }).not.toThrow()
    await new Promise((resolve) => setImmediate(resolve))
  })
})
