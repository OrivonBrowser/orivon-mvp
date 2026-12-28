// The registry walk over the real IPFS gatherer, for a DNS name whose DNSLink lists several values. Real timers: the gatherer waits
// (hedge delay, passes) must run as they do, which registry-walk.test.ts's fake timers would hold.
import { describe, expect, it } from 'vitest'
import { setMode } from '../resolution/load-order.js'
import { shortDnslinkValue } from '../resolution/pointer-text.js'
import type { NameRecord } from '../resolution/records.js'
import type { MountedSite } from '../resolution/providers.js'
import { defineProtocol } from '../protocol.js'
import { ProtocolRegistry } from '../registry.js'
import { asReader } from './hashing-reader.test-helpers.js'
import { createIpfsGatherer } from '../../packages/ipfs/library/gatherer.js'
import { memorySequenceStore } from '../../packages/ipfs/library/ipns.js'
import { buildDag, fakeGateways } from '../../packages/ipfs/library/tests/dag.test-helpers.js'
import { DEFAULT_WITH_IPFS, GATEWAYS_ROW_ID, asHashingIpfsRow } from '../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { dnslinkName } from '../resolution/tests/content-pointers.test-helpers.js'

const GATEWAY = 'https://a.gateway'
const served = await buildDag({ 'index.html': '<h1>served</h1>' })
const unserved = await buildDag({ 'index.html': '<h1>nobody has this</h1>' })
const order = setMode(DEFAULT_WITH_IPFS, GATEWAYS_ROW_ID, 'on')

/** The records `ipns://one.example` resolves to when its DNSLink lists these `/ipfs/` values, in DNSLink's order. */
function valuesOf (...cids: string[]): NameRecord[] {
  return cids.map((cid, index): NameRecord => ({
    type: index === 0 ? 'contenthash' : 'ipfs',
    key: 'dnslink',
    pointer: dnslinkName('one.example', `/ipfs/${cid}`),
    provenance: { via: 'address' }
  }))
}

function walkOf (gw = fakeGateways(served.blocks)): { registry: ProtocolRegistry, gw: ReturnType<typeof fakeGateways> } {
  const gatherer = createIpfsGatherer({ fetch: gw.fetch, gateways: [GATEWAY], resolveTxt: async () => [], ipnsSequences: memorySequenceStore() })
  const protocol = defineProtocol({ id: 'ipfs', schemes: [], topLevelDomains: ['eth'] }, { sources: [{ row: GATEWAYS_ROW_ID, gatherer: asReader(gatherer), ...asHashingIpfsRow(GATEWAYS_ROW_ID) }] })
  return { registry: new ProtocolRegistry([protocol]), gw }
}

async function text (site: MountedSite): Promise<string> {
  let out = ''
  for await (const chunk of (await site.open('/')).body) out += new TextDecoder().decode(chunk)
  return out
}

const request = (partition?: string) => ({ order, signal: new AbortController().signal, deadlineAt: Date.now() + 20_000, ...(partition !== undefined && { partition }) })
const asked = (gw: ReturnType<typeof fakeGateways>, cid: string): number => gw.requests.filter((url) => url.includes(`/ipfs/${cid}?`)).length

describe('a DNS name whose DNSLink lists several /ipfs/ values', () => {
  it('loads from the second value when nobody serves the root of the first, and says why the first was passed over', async () => {
    const { registry, gw } = walkOf()
    const walked = await registry.walk('one.example', valuesOf(unserved.root.toString(), served.root.toString()), request())
    expect(await text(walked.site)).toContain('served')
    expect(walked.site.pointers[0]).toMatchObject({ pointer: { kind: 'dnslink', target: `/ipfs/${served.root.toString()}` } })
    expect(walked.site.servedFrom?.failed).toEqual([expect.objectContaining({
      source: GATEWAYS_ROW_ID,
      failure: 'unavailable',
      message: expect.stringContaining(`its DNSLink value ${shortDnslinkValue(`/ipfs/${unserved.root.toString()}`)}`) as string
    })])
    expect(gw.requests.findIndex((url) => url.includes(unserved.root.toString()))).toBeLessThan(gw.requests.findIndex((url) => url.includes(served.root.toString())))
  })

  it.each([undefined, 'partition-one'])('reads the root of the value it checked and took once, whether the mount keeps blocks or not (partition %s)', async (partition) => {
    const { registry, gw } = walkOf()
    const walked = await registry.walk('one.example', valuesOf(served.root.toString(), unserved.root.toString()), request(partition))
    await text(walked.site)
    await text(walked.site)
    expect(asked(gw, served.root.toString())).toBe(1)
  })

  it('does not look for a block of the last value before taking it, so a name with one value fails at its read as before', async () => {
    const { registry, gw } = walkOf()
    const walked = await registry.walk('one.example', valuesOf(unserved.root.toString()), request())
    expect(asked(gw, unserved.root.toString())).toBe(0)
    await expect(text(walked.site)).rejects.toMatchObject({ failure: 'unavailable' })
  })

  it('takes the first value when its root is served, and asks for nothing of the second', async () => {
    const { registry, gw } = walkOf()
    const walked = await registry.walk('one.example', valuesOf(served.root.toString(), unserved.root.toString()), request())
    expect(await text(walked.site)).toContain('served')
    expect(asked(gw, unserved.root.toString())).toBe(0)
  })

  it('checks the root of a value on a row the person said yes to, and goes on to the next value', async () => {
    const { registry } = walkOf()
    const ask = { ...request(), order: setMode(DEFAULT_WITH_IPFS, GATEWAYS_ROW_ID, 'ask'), consent: () => true }
    const walked = await registry.walk('one.example', valuesOf(unserved.root.toString(), served.root.toString()), ask)
    expect(await text(walked.site)).toContain('served')
    expect(walked.site.servedFrom?.failed).toEqual([expect.objectContaining({
      message: expect.stringContaining(`its DNSLink value ${shortDnslinkValue(`/ipfs/${unserved.root.toString()}`)}`) as string
    })])
  })
})
