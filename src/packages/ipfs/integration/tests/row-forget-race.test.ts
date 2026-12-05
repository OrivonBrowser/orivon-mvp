// A mount still awaiting its first block when the browser retires its space: it is answered `unavailable`, and nothing it fetched is kept under the stamp, so a later load under the same stamp asks the node again.
import { describe, expect, it } from 'vitest'
import { base36 } from 'multiformats/bases/base36'
import { CID as Cid } from 'multiformats/cid'
import { generateKeyPair } from '@libp2p/crypto/keys'
import { createIPNSRecord, marshalIPNSRecord } from 'ipns'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import { buildDag, fakeGateways } from '../../../../protocols/ipfs/tests/dag.test-helpers.js'
import { NODE_ROW } from '../declaration.js'
import { createIpfsRow } from '../row.js'

const NODE = 'http://localhost:24451'
const dag = await buildDag({ 'index.html': '<h1>site</h1>', 'app.js': 'run()' })
const CID = dag.root.toString()
const key = await generateKeyPair('Ed25519')
/** An IPNS name that points at the site, and its signed record: a mount of a name asks the server for the record first, which is where it can be made to wait. */
const NAME = Cid.createV1(0x72, key.publicKey.toMultihash()).toString(base36)
const RECORD = marshalIPNSRecord(await createIPNSRecord(key, `/ipfs/${CID}`, 5n, 60 * 60 * 1000))

const context = (own?: string): IntegrationCallContext => ({ depth: 1, deadlineAt: Infinity, signal: new AbortController().signal, use: (async () => { throw new Error('no use') }) as never, progress: () => {}, ...(own === undefined ? {} : { row: { id: 'r1', own } }) }) as never

/** A row over gateways whose first request waits until `release` is called. */
function gatedRow () {
  const gw = fakeGateways(dag.blocks)
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  let entered = false
  const fetch: typeof gw.fetch = async (url, init) => {
    if (!entered) { entered = true; await gate }
    return await gw.fetch(url, init)
  }
  const row = createIpfsRow({ fetch, node: NODE, limits: { blockRetry: { waitMs: 1, maxRetries: 0, startByMs: 1 }, blockTimeoutMs: 5000 }, newMountId: (() => { let n = 0; return () => `m${String(++n)}` })() })
  const waitForRequest = async (): Promise<void> => { while (!entered) await new Promise<void>((resolve) => { setTimeout(resolve, 2) }) }
  return { gw, row, release, waitForRequest }
}

/** The requests a load under `space` makes when nothing is kept for it. */
async function coldRequests (space: string): Promise<number> {
  const gw = fakeGateways(dag.blocks)
  const row = createIpfsRow({ fetch: gw.fetch, node: NODE, limits: { blockRetry: { waitMs: 1, maxRetries: 0, startByMs: 1 }, blockTimeoutMs: 5000 }, newMountId: () => 'cold' })
  await row.mount(context(NODE_ROW), 'ipfs', CID, space)
  await row.read(context(), 'cold', '/', '', 0, 1000)
  return gw.requests.length
}

describe('the IPFS row told that a space is retired while a load of it is still being made', () => {
  for (const [name, retire] of [['one space is retired', (row: ReturnType<typeof gatedRow>['row']) => { row.forget(['space-a'], false) }], ['every space is retired', (row: ReturnType<typeof gatedRow>['row']) => { row.forget([], true) }]] as const) {
    it(`answers unavailable and keeps no block under the stamp when ${name}`, async () => {
      const { gw, row, release, waitForRequest } = gatedRow()
      const mounting = row.mount(context(NODE_ROW), 'ipfs', CID, 'space-a')
      await waitForRequest()
      retire(row)
      release()
      expect(await mounting).toMatchObject({ mountId: null, problem: 'unavailable' })
      const before = gw.requests.length
      const fresh = await row.mount(context(NODE_ROW), 'ipfs', CID, 'space-a') as { mountId: string }
      await row.read(context(), fresh.mountId, '/', '', 0, 1000)
      expect(gw.requests.length - before).toBe(await coldRequests('space-a'))
    })
  }

  it('lets a load of another space finish, and the same space load again after the forget', async () => {
    const { row, release, waitForRequest } = gatedRow()
    const mounting = row.mount(context(NODE_ROW), 'ipfs', CID, 'space-b')
    await waitForRequest()
    row.forget(['space-a'], false)
    release()
    expect(await mounting).toMatchObject({ problem: null })
    row.forget(['space-b'], false)
    expect(await row.mount(context(NODE_ROW), 'ipfs', CID, 'space-b')).toMatchObject({ problem: null })
  })
})

describe('the IPFS row of a row another integration brought, told that a space is retired while a load of it is still being made', () => {
  const ORIGIN = 'https://endpoint.example'

  /** A context whose row has a server, reached through a fetch whose first request waits until `release` is called: a mount of the IPNS name waits there for its record. */
  function gatedEndpoint () {
    const gw = fakeGateways(dag.blocks)
    gw.ipns(NAME, RECORD)
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    let entered = false
    const reach = async (path: string, init?: { readonly headers?: Readonly<Record<string, string>> }): Promise<Response> => {
      if (!entered) { entered = true; await gate }
      return await gw.fetch(`${ORIGIN}${path}`, { headers: init?.headers ?? {}, signal: new AbortController().signal })
    }
    const waitForRequest = async (): Promise<void> => { while (!entered) await new Promise<void>((resolve) => { setTimeout(resolve, 2) }) }
    const context = { depth: 1, deadlineAt: Infinity, signal: new AbortController().signal, use: (async () => { throw new Error('no use') }) as never, progress: () => {}, row: { id: 'https://x.example#gw@ipfs', endpoint: { name: 'Gateway Co', origin: ORIGIN, fetch: reach } } } as unknown as IntegrationCallContext
    const row = createIpfsRow({ fetch: fakeGateways(new Map()).fetch, node: NODE, limits: { blockRetry: { waitMs: 1, maxRetries: 0, startByMs: 1 }, blockTimeoutMs: 5000 }, newMountId: (() => { let n = 0; return () => `m${String(++n)}` })() })
    return { row, release, waitForRequest, context }
  }

  for (const [name, retire] of [['one space is retired', (row: ReturnType<typeof createIpfsRow>) => { void row.forget(['space-a'], false) }], ['every space is retired', (row: ReturnType<typeof createIpfsRow>) => { void row.forget([], true) }]] as const) {
    it(`answers unavailable and registers no mount under the stamp when ${name}`, async () => {
      const { row, release, waitForRequest, context } = gatedEndpoint()
      const mounting = row.mount(context, 'ipns', NAME, 'space-a')
      await waitForRequest()
      retire(row)
      release()
      expect(await mounting).toMatchObject({ mountId: null, problem: 'unavailable' })
      await expect(row.read(context, 'm1', '/', '', 0, 1000)).rejects.toMatchObject({ code: 'invalid' })
    })
  }

  it('lets a load of another space finish, and registers its mount', async () => {
    const { row, release, waitForRequest, context } = gatedEndpoint()
    const mounting = row.mount(context, 'ipns', NAME, 'space-b')
    await waitForRequest()
    void row.forget(['space-a'], false)
    release()
    expect(await mounting).toMatchObject({ mountId: 'm1', problem: null })
    expect(await row.read(context, 'm1', '/', '', 0, 1000)).toMatchObject({ status: 200 })
  })
})
