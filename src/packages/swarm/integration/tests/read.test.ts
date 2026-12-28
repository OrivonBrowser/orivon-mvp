import { describe, expect, it, vi } from 'vitest'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import { ResolutionError } from '../../../../protocols/resolution/records.js'
import { SWARM_WAKE_REFERENCE } from '../declaration.js'
import { MAX_READ_BYTES, createFeedGet, createGet, pathRefusal } from '../read.js'

const context = { signal: new AbortController().signal, partition: 'space-1', progress: () => {} } as unknown as IntegrationCallContext
const refusal = (reason: string): Error => Object.assign(new Error(reason), { kind: 'refusal' })
const limit = (reason: string): Error => Object.assign(new Error(reason), { kind: 'limit' })
const unavailable = (words: string): Error => Object.assign(new Error(words), { kind: 'unavailable' })

function getWith (mount: ReturnType<typeof vi.fn>) {
  const ensure = vi.fn(async () => undefined)
  const touch = vi.fn()
  const get = createGet({ ensure, touch, reader: { gatherer: { id: 'swarm', supports: () => true, mount } as never }, refusal, limit, unavailable })
  return { get, ensure, touch }
}

describe('the path of a read', () => {
  it('names a file inside the content or is refused', () => {
    for (const path of [undefined, 'note.txt', '/deep/inner.txt']) expect(pathRefusal(path)).toBeUndefined()
    for (const path of ['../note.txt', 'a/./b', 'a//b', 'a?x', 'a#x', 'a\\b', 'a\u0000b', 'x'.repeat(2000)]) expect(pathRefusal(path), path).toBeDefined()
  })
})

describe('get of the node page', () => {
  it('starts the node for the reference that names no content, and answers nothing', async () => {
    const mount = vi.fn()
    const { get, ensure, touch } = getWith(mount)
    expect(await get(context, SWARM_WAKE_REFERENCE)).toEqual(new Uint8Array())
    expect(ensure).toHaveBeenCalledTimes(1)
    expect(touch).toHaveBeenCalledTimes(1)
    expect(mount).not.toHaveBeenCalled()
  })

  it('refuses a path that leaves the content, and text that is no reference, without waking the node', async () => {
    const mount = vi.fn()
    const { get, ensure } = getWith(mount)
    await expect(get(context, 'ab'.repeat(32), '../x')).rejects.toMatchObject({ kind: 'refusal' })
    await expect(get(context, 'not a reference')).rejects.toMatchObject({ kind: 'refusal' })
    expect(ensure).not.toHaveBeenCalled()
    expect(mount).not.toHaveBeenCalled()
  })

  it.each(['', '0x' + 'a'.repeat(64), 'a'.repeat(63), 'a'.repeat(65), 'a'.repeat(129), 'g'.repeat(64), 7, undefined])('refuses the reference %j as a refusal, before anything starts', async (reference) => {
    const mount = vi.fn()
    const { get, ensure } = getWith(mount)
    await expect(get(context, reference)).rejects.toMatchObject({ kind: 'refusal' })
    expect(ensure).not.toHaveBeenCalled()
    expect(mount).not.toHaveBeenCalled()
  })

  it('reads in the partition of the call, and refuses a folder', async () => {
    const mount = vi.fn(async (_name: string, _records: unknown, _signal: AbortSignal | undefined, _partition: string | undefined) => ({ open: async () => ({ servedPath: '/', size: 0, listing: true as const, body: (async function * () {})() }) }))
    const { get } = getWith(mount)
    await expect(get(context, 'ab'.repeat(32), 'docs')).rejects.toMatchObject({ kind: 'refusal' })
    expect(mount.mock.calls[0]?.[3]).toBe('space-1')
  })

  it('mounts each call in the space of its own call, never the one an earlier call had', async () => {
    const mount = vi.fn(async (_name: string, _records: unknown, _signal: AbortSignal | undefined, _partition: string | undefined) => ({ open: async () => ({ servedPath: '/a', size: 1, body: (async function * () { yield new Uint8Array([1]) })() }) }))
    const { get } = getWith(mount)
    for (const partition of ['space-1', 'space-2', undefined]) await get({ ...context, partition } as IntegrationCallContext, 'ab'.repeat(32), 'a')
    expect(mount.mock.calls.map((call) => call[3])).toEqual(['space-1', 'space-2', undefined])
  })

  it('answers the bytes of a file within the limit', async () => {
    const body = (async function * () { yield new Uint8Array([1, 2]); yield new Uint8Array([3]) })()
    const mount = vi.fn(async () => ({ open: async () => ({ servedPath: '/a', size: 3, body }) }))
    const { get } = getWith(mount)
    expect(await get(context, 'ab'.repeat(32), 'a')).toEqual(new Uint8Array([1, 2, 3]))
  })

  it('answers `limit` for a file whose declared size is over the bound, before one chunk of it is read', async () => {
    let pulled = false
    const body = (async function * () { pulled = true; yield new Uint8Array([1]) })()
    const mount = vi.fn(async () => ({ open: async () => ({ servedPath: '/big', size: MAX_READ_BYTES + 1, body }) }))
    const { get } = getWith(mount)
    await expect(get(context, 'ab'.repeat(32), 'big')).rejects.toMatchObject({ kind: 'limit' })
    expect(pulled).toBe(false)
  })

  it('answers `limit` for a file that holds more bytes than it declared, once the bound is passed', async () => {
    const body = (async function * () { yield new Uint8Array(MAX_READ_BYTES); yield new Uint8Array(1) })()
    const mount = vi.fn(async () => ({ open: async () => ({ servedPath: '/lying', size: 10, body }) }))
    const { get } = getWith(mount)
    await expect(get(context, 'ab'.repeat(32), 'lying')).rejects.toMatchObject({ kind: 'limit' })
  })
})

describe('feedGet of the node page', () => {
  const feed = (followed: number) => vi.fn(async () => ({ pointers: [{ step: 'contenthash' }], feeds: Array.from({ length: followed }, () => ({ step: 'swarm-feed' })), open: async () => ({ size: 3, body: (async function * () { yield new Uint8Array([1, 2, 3]) })() }) }))
  const feedGetWith = (mount: ReturnType<typeof vi.fn>) => createFeedGet({ ensure: async () => undefined, touch: () => {}, reader: { gatherer: { id: 'swarm', supports: () => true, mount } as never }, refusal, limit, unavailable })

  it('reads the file of the newest update of a feed through a mount that has no space, so nothing is kept for the read', async () => {
    const mount = feed(1)
    expect(await feedGetWith(mount)(context, 'ab'.repeat(32), 'note.txt')).toEqual(new Uint8Array([1, 2, 3]))
    expect((mount.mock.calls[0] as unknown[])[3]).toBeUndefined()
  })

  it('follows the feed by the floors of the site that asks, never by ones another site\'s reads left', async () => {
    const mount = feed(1)
    await feedGetWith(mount)(context, 'ab'.repeat(32), 'note.txt')
    expect((mount.mock.calls[0] as unknown[])[5]).toBe('space-1')
  })

  it('refuses a reference that is not the manifest of a feed, and a path that leaves the content', async () => {
    await expect(feedGetWith(feed(0))(context, 'ab'.repeat(32))).rejects.toMatchObject({ kind: 'refusal' })
    const mount = feed(1)
    await expect(feedGetWith(mount)(context, 'ab'.repeat(32), '../x')).rejects.toMatchObject({ kind: 'refusal' })
    expect(mount).not.toHaveBeenCalled()
  })
})

describe('a read while the node reaches none of its peers', () => {
  const WHY = 'None of its peers answered, as on a network that lets out only web traffic.'
  const failing = (error: Error, standstill?: string) => createGet({ ensure: async () => undefined, touch: () => {}, reader: { gatherer: { id: 'swarm', supports: () => true, mount: async () => { throw error } } as never }, refusal, limit, unavailable, standstill: () => standstill })

  it('is told that, in place of the chunk nobody answered for', async () => {
    const nobody = new ResolutionError('unavailable', 'no source answered for a chunk')
    await expect(failing(nobody, WHY)(context, 'ab'.repeat(32))).rejects.toMatchObject({ kind: 'unavailable', message: WHY })
    await expect(failing(nobody)(context, 'ab'.repeat(32))).rejects.toMatchObject({ kind: 'unavailable', message: 'no source answered for a chunk' })
  })

  it('keeps its own word for content that failed its check, whatever the peers do', async () => {
    await expect(failing(new ResolutionError('unverifiable', 'a chunk does not match its address'), WHY)(context, 'ab'.repeat(32))).rejects.toMatchObject({ kind: 'unavailable', message: 'a chunk does not match its address' })
  })
})
