// A read of the reader waits for each block as long as its call has time left: a call on a route slower than a direct connection is given more than a direct call is, and a block held back for longer than
// the gatherer's own 30 s then still arrives, while a call given no more time ends where it did. The node's row keeps its own waits.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import { buildDag, fakeGateways } from '../../../../protocols/ipfs/tests/dag.test-helpers.js'
import { GATEWAYS_ROW } from '../declaration.js'
import { createIpfsRow } from '../row.js'

const GATEWAY = 'https://gw.example'
// A folder holding one file: the mount reads the folder's block, which the gateway answers at once, and the 40 s it holds the file's block back is the whole of the read's wait.
const dag = await buildDag({ page: '<h1>site</h1>' })
const CID = dag.root.toString()
const HELD_MS = 40_000

/** The context of a call the browser gave `givenMs`: its signal fires at the deadline, as the router's does. */
function callOf (givenMs: number): IntegrationCallContext {
  const controller = new AbortController()
  setTimeout(() => { controller.abort() }, givenMs)
  return { depth: 1, deadlineAt: Date.now() + givenMs, signal: controller.signal, use: (async () => { throw new Error('no use') }) as never, progress: () => {}, row: { id: 'r2', own: GATEWAYS_ROW } } as never
}

function rowHolding (heldMs: number) {
  const gateway = fakeGateways(dag.blocks)
  const fetch: typeof gateway.fetch = async (url, init) => {
    if (url.includes(CID)) return await gateway.fetch(url, init)
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, heldMs)
      init.signal.addEventListener('abort', () => { clearTimeout(timer); reject(new Error('aborted')) }, { once: true })
    })
    return await gateway.fetch(url, init)
  }
  return createIpfsRow({ fetch, gateways: [GATEWAY], newMountId: () => 'm1' })
}

async function readWithin (givenMs: number): Promise<{ readonly status: number } | { readonly failed: string }> {
  const row = rowHolding(HELD_MS)
  await row.mount(callOf(60_000), 'ipfs', CID, '')
  const ended = Promise.resolve(row.read(callOf(givenMs), 'm1', '/page', '', 0, 1024)).then((answer) => answer as { status: number }, (error: Error) => ({ failed: error.message }))
  await vi.advanceTimersByTimeAsync(100_000)
  return await ended
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('the reader\'s wait for a block, over a gateway that holds it back for 40 s', () => {
  it('ends with the call given a direct connection\'s 30 s: nothing arrived in time', async () => {
    expect(await readWithin(30_000)).toMatchObject({ failed: expect.any(String) })
  })

  it('reaches the block when the call is given the 60 s of a slower route', async () => {
    expect(await readWithin(60_000)).toMatchObject({ status: 200 })
  })
})
