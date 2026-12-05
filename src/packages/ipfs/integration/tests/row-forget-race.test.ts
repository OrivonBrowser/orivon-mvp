// A mount still awaiting its first block when the browser retires its space: it is answered `unavailable`, and nothing it fetched is kept under the stamp, so a later load under the same stamp asks the node again.
import { describe, expect, it } from 'vitest'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import { buildDag, fakeGateways } from '../../../../protocols/ipfs/tests/dag.test-helpers.js'
import { NODE_ROW } from '../declaration.js'
import { createIpfsRow } from '../row.js'

const NODE = 'http://localhost:24451'
const dag = await buildDag({ 'index.html': '<h1>site</h1>', 'app.js': 'run()' })
const CID = dag.root.toString()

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
