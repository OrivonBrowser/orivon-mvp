// What the IPFS row's page lets go of when the browser retires a space (`onForget`): the mounts made under it and the blocks it kept for it. The row keeps nothing else per space (the node's own page keeps the
// store a space's keep asks for), so the page answers at once and the browser stops owing the stamps to it.
import { describe, expect, it } from 'vitest'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import { buildDag, fakeGateways } from '../../../../protocols/ipfs/tests/dag.test-helpers.js'
import { NODE_ROW } from '../declaration.js'
import { createIpfsRow } from '../row.js'

const NODE = 'http://localhost:24451'
const dag = await buildDag({ 'index.html': '<h1>site</h1>', 'app.js': 'run()' })
const CID = dag.root.toString()

const context = (own?: string): IntegrationCallContext => ({ depth: 1, deadlineAt: Infinity, signal: new AbortController().signal, use: (async () => { throw new Error('no use') }) as never, progress: () => {}, ...(own === undefined ? {} : { row: { id: 'r1', own } }) }) as never

function rowOver () {
  const gw = fakeGateways(dag.blocks)
  const row = createIpfsRow({ fetch: gw.fetch, node: NODE, limits: { blockRetry: { waitMs: 1, maxRetries: 0, startByMs: 1 }, blockTimeoutMs: 500 }, newMountId: (() => { let n = 0; return () => `m${String(++n)}` })() })
  const mount = async (partition: string): Promise<string> => ((await row.mount(context(NODE_ROW), 'ipfs', CID, partition)) as { mountId: string }).mountId
  const read = async (mountId: string): Promise<unknown> => await row.read(context(), mountId, '/', '', 0, 1000)
  return { gw, row, mount, read }
}

describe('the IPFS row told that spaces are retired', () => {
  it('ends the mounts made under them and keeps the mounts of every other space', async () => {
    const { row, mount, read } = rowOver()
    const gone = await mount('space-a')
    const kept = await mount('space-b')
    expect(await read(gone)).toMatchObject({ status: 200 })
    await row.forget(['space-a'], false)
    await expect(read(gone)).rejects.toMatchObject({ code: 'invalid' })
    expect(await read(kept)).toMatchObject({ status: 200 })
  })

  it('drops the blocks it kept for them, so the next read under the space asks the node again', async () => {
    const { gw, row, mount, read } = rowOver()
    await read(await mount('space-a'))
    const first = gw.requests.length
    await read(await mount('space-a'))
    expect(gw.requests.length).toBe(first)
    await row.forget(['space-a'], false)
    await read(await mount('space-a'))
    expect(gw.requests.length).toBeGreaterThan(first)
  })

  it('ends every mount a space was made for, and every block kept, when the browser clears cached data, and a mount that had no space keeps working', async () => {
    const { gw, row, mount, read } = rowOver()
    const a = await mount('space-a')
    const b = await mount('space-b')
    const own = await mount('')
    await read(a)
    await read(own)
    const asked = gw.requests.length
    await row.forget([], true)
    await expect(read(a)).rejects.toMatchObject({ code: 'invalid' })
    await expect(read(b)).rejects.toMatchObject({ code: 'invalid' })
    expect(await read(own)).toMatchObject({ status: 200 })
    await read(await mount('space-a'))
    expect(gw.requests.length).toBeGreaterThan(asked)
  })
})
