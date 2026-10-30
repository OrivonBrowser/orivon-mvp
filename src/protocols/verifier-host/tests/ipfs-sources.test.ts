import { describe, expect, it } from 'vitest'
import type { DataGatherer, MountedSite } from '../../resolution/providers.js'
import { ResolutionError } from '../../resolution/records.js'
import type { NameRecord } from '../../resolution/records.js'
import { defineProtocol } from '../../protocol.js'
import { ProtocolRegistry } from '../../registry.js'
import { DEFAULT_LOAD_ORDER } from '../../resolution/load-order.js'
import { GatewaysOffered } from '../../resolution/records.js'
import { nodeSource } from '../ipfs-sources.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const RECORDS: NameRecord[] = [{ type: 'contenthash', pointer: { kind: 'ipfs', cid: CID }, provenance: { via: 'address' } }]
const SITE = 'https://a.eth'

const site: MountedSite = { gatherer: 'ipfs', root: { kind: 'ipfs', cid: CID }, pointers: [], open: async () => { throw new Error('not used') }, ddoc: () => ({ status: 'met', refusals: [] }) }

function gatherer (mount: DataGatherer['mount'], calls: string[] = []): DataGatherer {
  return { id: 'ipfs', supports: () => true, mount: async (...args) => { calls.push('mount'); return await mount(...args) } }
}

const reasonOf = async (promise: Promise<unknown>): Promise<ResolutionError> => (await promise.catch((error: unknown) => error)) as ResolutionError

describe('the IPFS node source', () => {
  it('mounts from the node once it is ready', async () => {
    const calls: string[] = []
    const source = nodeSource({ gatherer: gatherer(async () => site, calls), ready: async () => {} })
    expect(await source.mount('a.eth', RECORDS, undefined, SITE)).toBe(site)
    expect(calls).toEqual(['mount'])
  })

  it('hands the node\'s gatherer what the walk told it about the load', async () => {
    const hints: unknown[] = []
    const source = nodeSource({ gatherer: gatherer(async (_name, _records, _signal, _partition, given) => { hints.push(given); return site }), ready: async () => {} })
    await source.mount('a.eth', RECORDS, undefined, SITE, { fallback: true })
    expect(hints).toEqual([{ fallback: true }])
  })

  it('says the node cannot serve, in its own words and with the reason, and never reads from it, when it is not ready', async () => {
    const calls: string[] = []
    const source = nodeSource({ gatherer: gatherer(async () => site, calls), ready: async () => { throw new Error('a proxy is configured') } })
    const failure = await reasonOf(source.mount('a.eth', RECORDS, undefined, SITE))
    expect(failure).toBeInstanceOf(ResolutionError)
    expect(failure.failure).toBe('unavailable')
    expect(failure.message).toBe("Orivon's IPFS node cannot load this site: a proxy is configured")
    expect(calls).toEqual([])
  })

  it('says the node was not ready in time when the time ran out while it was starting', async () => {
    const controller = new AbortController()
    const source = nodeSource({ gatherer: gatherer(async () => site), ready: async () => { controller.abort(); throw new Error('stopped') } })
    const failure = await reasonOf(source.mount('a.eth', RECORDS, controller.signal, SITE))
    expect(failure).toMatchObject({ failure: 'unavailable', message: "Orivon's IPFS node was not ready in time to load this site" })
  })

  it('says the node could not load the site, with the reason, when it is ready but found nothing', async () => {
    const source = nodeSource({ gatherer: gatherer(async () => { throw new ResolutionError('unavailable', 'no peer has it') }), ready: async () => {} })
    const failure = await reasonOf(source.mount('a.eth', RECORDS, undefined, SITE))
    expect(failure).toMatchObject({ failure: 'unavailable', message: "Orivon's IPFS node could not load this site: no peer has it" })
  })

  it("says the node did not find the site in time when the mount's time runs out while it is looking", async () => {
    const controller = new AbortController()
    const searching = gatherer(async (_name, _records, signal) => await new Promise<never>((_resolve, reject) => { signal?.addEventListener('abort', () => { reject(new Error('aborted')) }) }))
    const pending = reasonOf(nodeSource({ gatherer: searching, ready: async () => {} }).mount('a.eth', RECORDS, controller.signal, SITE))
    await new Promise((resolve) => setTimeout(resolve, 10))
    controller.abort()
    expect(await pending).toMatchObject({ failure: 'unavailable', message: "Orivon's IPFS node did not find this site in time" })
  })

  it('does not hide a lie or a missing file behind the node being unavailable', async () => {
    for (const [failure, sourceFault] of [['unverifiable', false], ['unverifiable', true], ['not-found', false]] as const) {
      const source = nodeSource({ gatherer: gatherer(async () => { throw new ResolutionError(failure, 'bad', sourceFault) }), ready: async () => {} })
      expect(await reasonOf(source.mount('a.eth', RECORDS, undefined, SITE))).toMatchObject({ failure, sourceFault })
    }
  })

  it('supports what the node gatherer supports', () => {
    const source = nodeSource({ gatherer: { ...gatherer(async () => site), supports: () => false }, ready: async () => {} })
    expect(source.supports(RECORDS)).toBe(false)
  })

  describe('on the walk, with the gateways set to Ask', () => {
    const walk = async (mount: DataGatherer['mount'], consent = false): Promise<unknown> => {
      const gateways: DataGatherer = { id: 'ipfs', supports: () => true, mount: async () => site }
      const registry = new ProtocolRegistry([defineProtocol({ id: 'p', schemes: [], topLevelDomains: ['eth'] }, { sources: [{ row: 'ipfs-node', gatherer: nodeSource({ gatherer: gatherer(mount), ready: async () => {} }) }, { row: 'ipfs-gateways', gatherer: gateways }] })])
      return await registry.walk('a.eth', RECORDS, { order: DEFAULT_LOAD_ORDER, signal: new AbortController().signal, deadlineAt: Date.now() + 5_000, partition: SITE, consent: () => consent }).catch((error: unknown) => error)
    }

    it('offers the gateways, with the node\'s words, when the node could not get the content', async () => {
      const offered = await walk(async () => { throw new ResolutionError('unavailable', 'no peer has it') })
      expect(offered).toBeInstanceOf(GatewaysOffered)
      expect((offered as GatewaysOffered).message).toContain("Orivon's IPFS node could not load this site: no peer has it")
    })

    it('offers the gateways too when the node sent bytes that failed their check', async () => {
      expect(await walk(async () => { throw new ResolutionError('unverifiable', 'the node sent a bad block', true) })).toBeInstanceOf(GatewaysOffered)
    })

    it('does not offer them for a missing name, or for content that failed its hash with no source to blame', async () => {
      for (const failure of ['not-found', 'unverifiable'] as const) {
        const error = await walk(async () => { throw new ResolutionError(failure, 'bad') })
        expect(error).not.toBeInstanceOf(GatewaysOffered)
        expect(error).toMatchObject({ failure })
      }
    })

    it('loads from the gateways, saying the person chose them, once they said yes', async () => {
      const walked = await walk(async () => { throw new ResolutionError('unavailable', 'no peer has it') }, true) as { site: MountedSite }
      expect(walked.site.servedFrom).toMatchObject({ source: 'ipfs-gateways' })
      expect(walked.site.servedFrom?.reason).toBeDefined()
    })
  })
})
