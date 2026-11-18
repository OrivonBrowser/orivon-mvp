// The Web3 row: a name's `web3` record becomes a call to the integration that serves web3:// addresses, with the record's own authority and no second look-up of the name.
import { describe, expect, it } from 'vitest'
import { ResolutionError } from '../../resolution/records.js'
import type { NameRecord } from '../../resolution/records.js'
import type { MountedSite } from '../../resolution/providers.js'
import type { SchemeClaim } from '../../scheme-claims.js'
import { NoIntegrationNow, createSchemeAnswerer } from '../scheme-answerer.js'
import type { ProtocolAsk, ProtocolAsker } from '../protocol-asker.js'
import { NO_WEB3_READS, createWeb3Gatherer, web3Row } from '../web3-row.js'
import type { Web3Reads } from '../web3-row.js'

const ADDRESS = `0x${'ab'.repeat(20)}`
const CLAIM: SchemeClaim = { scheme: 'web3', followsNames: true, by: { row: 'p0123456789ab', name: 'web3:// on Ethereum' } }
const CHAIN = { via: 'integration', provider: 'Fixture names', proven: false } as const

const record = (chain = 'eth', address = ADDRESS): NameRecord => ({ type: 'web3', key: 'contentcontract', pointer: { kind: 'web3', address, chain }, provenance: CHAIN })

const site = (identity: string | undefined = `eip155:1:0x${'ab'.repeat(20)}@19000000`): MountedSite => ({
  gatherer: CLAIM.by.row,
  root: identity === undefined ? undefined : { identity },
  pointers: [],
  open: async () => { throw new Error('not used') },
  ddoc: () => ({ status: 'unchecked', refusals: [] })
})

interface Seen {
  readonly canonical: string[]
  readonly mounted: string[]
}

function reads (overrides: Partial<Web3Reads> = {}): { readonly reads: Web3Reads, readonly seen: Seen } {
  const seen: Seen = { canonical: [], mounted: [] }
  return {
    seen,
    reads: {
      claimOf: (scheme) => scheme === 'web3' ? CLAIM : undefined,
      canonical: async (_scheme, written) => { seen.canonical.push(written); return written.split(':')[0] as string },
      mount: async (_scheme, name) => { seen.mounted.push(name); return site(`eip155:1:${name.split(':')[0] as string}@19000000`) },
      ...overrides
    }
  }
}

const mountOf = async (made: Web3Reads, records: readonly NameRecord[] = [record()]): Promise<MountedSite> =>
  await createWeb3Gatherer(() => made).mount('x.example', records, undefined, 'https://x.example')

describe('the Web3 row', () => {
  it('supports a name with a record that names a contract, and no other', () => {
    const row = createWeb3Gatherer(() => NO_WEB3_READS)
    expect(row.supports([record()])).toBe(true)
    expect(row.supports([{ type: 'ipfs', key: 'content.ipfs', pointer: { kind: 'ipfs', cid: 'bafy' }, provenance: CHAIN }])).toBe(false)
  })

  it('asks the integration about the contract the record names, with the chain as the record wrote it, and mounts the spelling it gives', async () => {
    const { reads: made, seen } = reads()
    await mountOf(made, [record('eth')])
    expect(seen.canonical).toEqual([`${ADDRESS}:eth`])
    expect(seen.mounted).toEqual([ADDRESS])
  })

  it('serves the contract as the name\'s own site: the name is the first pointer, and the integration is named as the one the bytes came through', async () => {
    const { reads: made } = reads()
    const mounted = await mountOf(made)
    expect(mounted.pointers).toMatchObject([{ step: 'contenthash', name: 'x.example', record: 'web3', pointer: { kind: 'web3', address: ADDRESS, chain: 'eth' } }])
    expect(mounted.servedFrom).toEqual({ via: { id: 'p0123456789ab', name: 'web3:// on Ethereum', spelling: ADDRESS } })
    expect(mounted.root).toEqual({ identity: `eip155:1:0x${'ab'.repeat(20)}@19000000` })
  })

  it('never looks the name up: only the record\'s authority reaches the integration', async () => {
    const { reads: made, seen } = reads()
    await mountOf(made)
    expect([...seen.canonical, ...seen.mounted].some((asked) => asked.includes('x.example'))).toBe(false)
  })

  it('takes the first record that names a contract, whatever comes before it', async () => {
    const { reads: made, seen } = reads()
    await mountOf(made, [{ type: 'ipfs', key: 'content.ipfs', pointer: { kind: 'ipfs', cid: 'bafy' }, provenance: CHAIN }, record('eth', `0x${'cd'.repeat(20)}`)])
    expect(seen.canonical).toEqual([`0x${'cd'.repeat(20)}:eth`])
  })

  it('refuses a record that names no contract, as one it cannot load', async () => {
    const { reads: made } = reads()
    await expect(mountOf(made, [])).rejects.toMatchObject({ failure: 'unsupported' })
  })

  describe('with no integration to ask', () => {
    it('is unavailable, in the words of a scheme nobody serves, and asks nothing', async () => {
      const { reads: made, seen } = reads({ claimOf: () => undefined })
      const error = await mountOf(made).catch((caught: unknown) => caught)
      expect(error).toBeInstanceOf(NoIntegrationNow)
      expect(error).toMatchObject({ failure: 'unavailable', message: 'no integration is on for web3:// addresses' })
      expect([...seen.canonical, ...seen.mounted]).toEqual([])
    })

    it('says so for a host that has not been given an integration to ask', async () => {
      await expect(mountOf(NO_WEB3_READS)).rejects.toBeInstanceOf(NoIntegrationNow)
    })

    it('is unavailable when the integration stops answering between the claim and the call', async () => {
      const { reads: made } = reads({ canonical: async () => { throw new NoIntegrationNow('web3') } })
      await expect(mountOf(made)).rejects.toMatchObject({ failure: 'unavailable' })
    })
  })

  describe('for a chain the integration does not serve', () => {
    const REFUSAL = 'web3:// on EthStorage is not supported here. Only Ethereum mainnet is read.'

    it('is refused in the integration\'s own words, said under its name and not the browser\'s, as a record this build cannot load, and mounts nothing', async () => {
      const { reads: made, seen } = reads({ canonical: async () => { throw new ResolutionError('invalid-name', 'web3:// on Ethereum refused it', false, REFUSAL) } })
      const error = await mountOf(made, [record('es-m')]).catch((caught: unknown) => caught)
      expect(error).toMatchObject({ failure: 'unsupported', message: `web3:// on Ethereum says: ${REFUSAL}` })
      expect((error as ResolutionError).said).toBeUndefined()
      expect(seen.mounted).toEqual([])
    })

    it('names the integration with the site it came from, when it came from one', async () => {
      const claim: SchemeClaim = { ...CLAIM, by: { ...CLAIM.by, site: 'web3.example' } }
      const { reads: made } = reads({ claimOf: () => claim, canonical: async () => { throw new ResolutionError('invalid-name', 'refused', false, REFUSAL) } })
      await expect(mountOf(made, [record('es-m')])).rejects.toMatchObject({ message: `web3:// on Ethereum from web3.example says: ${REFUSAL}` })
    })

    it('sends the chain label as written, so the integration is the one that says which chains it reads', async () => {
      const { reads: made, seen } = reads()
      await mountOf(made, [record('es-m')]).catch(() => {})
      expect(seen.canonical).toEqual([`${ADDRESS}:es-m`])
    })

    it('is refused in this build\'s own words for a chain only Ethereum mainnet is verified on, even when the integration reads it, and mounts nothing', async () => {
      const { reads: made, seen } = reads({ canonical: async (_scheme, written) => written })
      const error = await mountOf(made, [record('es-m')]).catch((caught: unknown) => caught)
      expect(error).toMatchObject({ failure: 'unsupported' })
      expect((error as Error).message).toMatch(/^this build opens only contracts on Ethereum mainnet, and x\.example names one on es-m$/)
      expect(seen.mounted).toEqual([])
    })
  })

  describe('for the spelling the integration gives the contract', () => {
    it('is refused when it names another contract, and mounts nothing', async () => {
      const { reads: made, seen } = reads({ canonical: async () => `0x${'cd'.repeat(20)}` })
      await expect(mountOf(made)).rejects.toMatchObject({ failure: 'unverifiable', sourceFault: true })
      expect(seen.mounted).toEqual([])
    })

    it.each([[`${ADDRESS}:es-m`, 'the contract on another chain'], [`${ADDRESS}/index.html`, 'a path'], ['x.example', 'a name'], ['', 'nothing']])('is refused when it is %s (%s)', async (spelling) => {
      const { reads: made, seen } = reads({ canonical: async () => spelling })
      await expect(mountOf(made)).rejects.toMatchObject({ failure: 'unverifiable', sourceFault: true })
      expect(seen.mounted).toEqual([])
    })

    it('is refused when it leaves out the chain a record of another chain wrote', async () => {
      const { reads: made } = reads({ canonical: async () => ADDRESS })
      await expect(mountOf(made, [record('es-m')])).rejects.toMatchObject({ failure: 'unverifiable', sourceFault: true })
    })

    it.each([ADDRESS, `${ADDRESS}:1`, `${ADDRESS}:eth`])('is kept as the integration gave it when it is %s, and is what is mounted', async (spelling) => {
      const { reads: made, seen } = reads({ canonical: async () => spelling })
      const mounted = await mountOf(made)
      expect(seen.mounted).toEqual([spelling])
      expect(mounted.servedFrom?.via?.spelling).toBe(spelling)
    })
  })

  describe('through the real answerer, with a row that answers the two calls', () => {
    function asked (script: (ask: ProtocolAsk) => unknown): { readonly answered: Web3Reads, readonly calls: ProtocolAsk[] } {
      const calls: ProtocolAsk[] = []
      const asker: ProtocolAsker = {
        ask: async (ask) => { calls.push(ask); return script(ask) },
        reply: () => {},
        progress: () => {}
      }
      const answerer = createSchemeAnswerer({ asker, claimOf: (scheme) => scheme === 'web3' ? CLAIM : undefined, salt: 'ab'.repeat(32), served: () => undefined })
      return { answered: { claimOf: (scheme) => scheme === 'web3' ? CLAIM : undefined, canonical: answerer.canonical, mount: answerer.mount }, calls }
    }

    it('calls the row for the spelling of the contract, then for its mount, and serves what it mounted at the name', async () => {
      const { answered, calls } = asked((ask) => ask.call.fn === 'canonical' ? { name: ask.call.name.split(':')[0], refusal: null } : { mountId: 'm1', identity: `eip155:1:0x${'ab'.repeat(20)}@19000000`, problem: null, detail: null })
      const mounted = await mountOf(answered)
      expect(calls.map((call) => call.call)).toEqual([
        { fn: 'canonical', name: `${ADDRESS}:eth` },
        { fn: 'canonical', name: ADDRESS },
        { fn: 'mount', name: ADDRESS, partition: expect.any(String) as string }
      ])
      expect(calls.every((call) => call.row === CLAIM.by.row && call.scheme === 'web3')).toBe(true)
      expect(mounted.servedFrom?.via?.id).toBe(CLAIM.by.row)
    })

    it('refuses a mount whose identity names another contract, as bytes that are not the record\'s', async () => {
      const { answered } = asked((ask) => ask.call.fn === 'canonical' ? { name: ask.call.name.split(':')[0], refusal: null } : { mountId: 'm1', identity: `eip155:1:0x${'cd'.repeat(20)}@19000000`, problem: null, detail: null })
      const error = await mountOf(answered).catch((caught: unknown) => caught)
      expect(error).toMatchObject({ failure: 'unverifiable', sourceFault: true })
    })

    it('refuses a mount whose identity is of another chain, since this build verifies Ethereum mainnet only', async () => {
      const { answered } = asked((ask) => ask.call.fn === 'canonical' ? { name: ask.call.name.split(':')[0], refusal: null } : { mountId: 'm1', identity: `eip155:5:0x${'ab'.repeat(20)}@19000000`, problem: null, detail: null })
      await expect(mountOf(answered)).rejects.toMatchObject({ failure: 'unverifiable', sourceFault: true })
    })

    it('refuses a mount that reports no identity: nothing is served and nothing is scored', async () => {
      const { answered } = asked((ask) => ask.call.fn === 'canonical' ? { name: ask.call.name.split(':')[0], refusal: null } : { mountId: 'm1', identity: null, problem: null, detail: null })
      await expect(mountOf(answered)).rejects.toMatchObject({ failure: 'unverifiable', sourceFault: true })
    })
  })
})

describe('the scheme the Web3 row names', () => {
  it('is web3, the scheme of the claim it asks, so a name it loads is shown under whatever integration serves web3://', () => {
    expect(web3Row(() => NO_WEB3_READS).scheme).toBe('web3')
  })
})
