// An IPNS lookup through the node row asks a name service only while the person's lookup-service switch is on: with it off, the key of the address reaches nothing but the node.
import { describe, expect, it } from 'vitest'
import { base36 } from 'multiformats/bases/base36'
import { CID as Cid } from 'multiformats/cid'
import { generateKeyPair } from '@libp2p/crypto/keys'
import { createIPNSRecord, marshalIPNSRecord } from 'ipns'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import { buildDag, fakeGateways } from '../../../../protocols/ipfs/tests/dag.test-helpers.js'
import { GATEWAYS_ROW, NAME_SERVICES, NODE_ROW } from '../declaration.js'
import { createIpfsRow } from '../row.js'

const NODE = 'http://localhost:24451'
const GATEWAY = 'https://gw.example'
const SERVICE = NAME_SERVICES[0] as string
const dag = await buildDag({ 'index.html': '<h1>site</h1>', 'app.js': 'run()' })
const key = await generateKeyPair('Ed25519')
const NAME = Cid.createV1(0x72, key.publicKey.toMultihash()).toString(base36)
const RECORD = marshalIPNSRecord(await createIPNSRecord(key, `/ipfs/${dag.root.toString()}`, 5n, 60 * 60 * 1000))

const context = (own: string): IntegrationCallContext => ({ depth: 1, deadlineAt: Infinity, signal: new AbortController().signal, use: (async () => { throw new Error('no use') }) as never, progress: () => {}, row: { id: 'r1', own } }) as never

/** A row whose only holder of the name's record is the name service, which answers as the real one does: the node and the gateway have the blocks and no record. */
function rowOver (options: { readonly lookupService?: () => boolean } = {}) {
  const gw = fakeGateways(dag.blocks)
  const asked: string[] = []
  const fetch: typeof gw.fetch = async (url, init) => {
    asked.push(url)
    return url.startsWith(`${SERVICE}/name/`) ? new Response(JSON.stringify({ record: Buffer.from(RECORD).toString('base64') })) : await gw.fetch(url, init)
  }
  const row = createIpfsRow({ fetch, node: NODE, gateways: [GATEWAY], limits: { blockRetry: { waitMs: 1, maxRetries: 0, startByMs: 1 }, blockTimeoutMs: 500 }, newMountId: (() => { let n = 0; return () => `m${String(++n)}` })(), ...options })
  const askedService = (): number => asked.filter((url) => url.startsWith(SERVICE)).length
  return { asked, row, askedService }
}

describe('the IPFS row\'s IPNS lookup and the lookup-service switch', () => {
  it('asks no name service while the switch is off, and the node alone is asked for the record', async () => {
    const { asked, row, askedService } = rowOver({ lookupService: () => false })
    expect(await row.mount(context(NODE_ROW), 'ipns', NAME, 'space-a')).toMatchObject({ mountId: null, problem: expect.any(String) })
    expect(askedService()).toBe(0)
    expect(asked.some((url) => url.startsWith(NODE))).toBe(true)
  })

  it('asks the name service while the switch is on, which is where the record is found', async () => {
    const { row, askedService } = rowOver({ lookupService: () => true })
    expect(await row.mount(context(NODE_ROW), 'ipns', NAME, 'space-a')).toMatchObject({ mountId: 'm1', problem: null })
    expect(askedService()).toBeGreaterThan(0)
  })

  it('follows the switch at each lookup, so a switch turned off between two loads is off for the second', async () => {
    let allowed = true
    const { row, askedService } = rowOver({ lookupService: () => allowed })
    expect(await row.mount(context(NODE_ROW), 'ipns', NAME, 'space-a')).toMatchObject({ problem: null })
    const asked = askedService()
    expect(asked).toBeGreaterThan(0)
    allowed = false
    expect(await row.mount(context(NODE_ROW), 'ipns', NAME, 'space-b')).toMatchObject({ mountId: null, problem: expect.any(String) })
    expect(askedService()).toBe(asked)
  })

  it('asks no name service when it was told nothing of the switch', async () => {
    const { row, askedService } = rowOver()
    expect(await row.mount(context(NODE_ROW), 'ipns', NAME, 'space-a')).toMatchObject({ mountId: null })
    expect(askedService()).toBe(0)
  })

  it('leaves the gateways row as it was: the person said yes to the public servers for that load, whatever the switch says', async () => {
    const { row, askedService } = rowOver({ lookupService: () => false })
    expect(await row.mount(context(GATEWAYS_ROW), 'ipns', NAME, 'space-a')).toMatchObject({ problem: null })
    expect(askedService()).toBeGreaterThan(0)
  })
})
