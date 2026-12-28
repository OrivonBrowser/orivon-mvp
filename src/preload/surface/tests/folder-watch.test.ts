// The isolated world's folder watch: a wait that outlives the page's own time limit is asked again.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { watchFolder } from '../folder-watch.js'

const call = vi.hoisted(() => vi.fn())
vi.mock('../control-call.js', () => ({ call }))

const timedOut = (): Error => Object.assign(new Error('control call exceeded its budget'), { code: 'timeout' })
const forever = async (): Promise<never> => await new Promise<never>(() => {})

/** `ends` and `changes` answer the two waits in turn; past their last one, a wait never answers. */
function broker (ends: Array<() => Promise<unknown>>, changes: Array<() => Promise<unknown>>): void {
  call.mockImplementation(async (method: string, payload: { end?: boolean }) => {
    if (method === 'fs.dirWatch') return { id: 'w1' }
    return await ((payload.end === true ? ends : changes).shift() ?? forever)()
  })
}

beforeEach(() => { call.mockReset() })

describe('watchFolder -- a wait past the page\'s own time limit', () => {
  it('keeps waiting for the end, and settles closed on the broker\'s answer', async () => {
    broker([async () => { throw timedOut() }, async () => ({ changes: [], done: true })], [])
    await expect((await watchFolder('d1')).closed).resolves.toBeUndefined()
  })

  it('answers a read with "missed", since changes may have gone with the late answer', async () => {
    broker([], [async () => { throw timedOut() }])
    await expect((await watchFolder('d1')).next()).resolves.toEqual({ changes: [{ kind: 'missed', path: '.' }], done: false })
  })

  it('still ends the watch on any other failure', async () => {
    broker([async () => { throw Object.assign(new Error('gone'), { code: 'internal' }) }], [async () => { throw Object.assign(new Error('gone'), { code: 'internal' }) }])
    const watch = await watchFolder('d1')
    await expect(watch.closed).rejects.toMatchObject({ code: 'internal' })
    await expect(watch.next()).rejects.toMatchObject({ code: 'internal' })
  })
})
