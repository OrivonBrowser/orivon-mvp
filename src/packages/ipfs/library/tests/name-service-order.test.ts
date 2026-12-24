// When an IPNS record is asked of a name service: by a local node only once it has given none, by the gateways beside them.
import { describe, expect, it } from 'vitest'
import { generateKeyPair } from '@libp2p/crypto/keys'
import { createIPNSRecord, marshalIPNSRecord } from 'ipns'
import { base36 } from 'multiformats/bases/base36'
import type { NameRecord } from '../../../../protocols/resolution/records.js'
import { ipnsKey } from '../../../../protocols/resolution/tests/content-pointers.test-helpers.js'
import { createIpfsGatherer } from '../gatherer.js'
import { memorySequenceStore } from '../ipns.js'
import { buildDag, fakeGateways } from './dag.test-helpers.js'

const NODE = 'http://127.0.0.1:20123'
const NAMES = 'https://names.example'
const dag = await buildDag({ 'index.html': '<h1>site</h1>' })
const pair = await generateKeyPair('Ed25519')
const key = pair.publicKey.toCID().toString(base36)
const record = marshalIPNSRecord(await createIPNSRecord(pair, `/ipfs/${dag.root.toString()}`, 5n, 60 * 60 * 1000))
const records: NameRecord[] = [{ type: 'contenthash', pointer: ipnsKey(key), provenance: { via: 'chain', block: 7, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } }]

/** A node or gateway that holds the site's blocks, and the record only when `holds`, with a name service that always has it. The answers to the record take `recordMs`. */
function rig (holds: boolean, recordMs = 0) {
  const gw = fakeGateways(dag.blocks)
  const asked: string[] = []
  const fetch: typeof gw.fetch = async (url, init) => {
    asked.push(url)
    if (url.startsWith(`${NAMES}/name/`)) return new Response(JSON.stringify({ record: Buffer.from(record).toString('base64') }))
    if (url.includes('/ipns/')) {
      await new Promise((resolve) => setTimeout(resolve, recordMs))
      return holds ? new Response(new Uint8Array(record)) : new Response('not found', { status: 404 })
    }
    return await gw.fetch(url, init)
  }
  const serviceAsked = (): boolean => asked.some((url) => url.startsWith(NAMES))
  return { fetch, serviceAsked, asked }
}
const make = (fetch: ReturnType<typeof fakeGateways>['fetch'], localNode: boolean) =>
  createIpfsGatherer({ fetch, gateways: [NODE], ipnsNameServices: [NAMES], resolveTxt: async () => [], ipnsSequences: memorySequenceStore(), localNode, limits: { hedgeDelayMs: 20, blockRetry: undefined } })

describe('the name services of an IPNS lookup', () => {
  it('are not asked by a local node that has the record, however long it takes', async () => {
    const { fetch, serviceAsked } = rig(true, 120)
    await make(fetch, true).mount('a.eth', records)
    expect(serviceAsked()).toBe(false)
  })

  it('are asked once a local node has answered that it has no record', async () => {
    const { fetch, asked } = rig(false, 60)
    await make(fetch, true).mount('a.eth', records)
    expect(asked.findIndex((url) => url.startsWith(NAMES))).toBeGreaterThan(asked.findIndex((url) => url.includes('/ipns/')))
  })

  it('are asked beside a slow gateway by the gateways\' reader', async () => {
    const { fetch, serviceAsked } = rig(true, 120)
    await make(fetch, false).mount('a.eth', records)
    expect(serviceAsked()).toBe(true)
  })
})
