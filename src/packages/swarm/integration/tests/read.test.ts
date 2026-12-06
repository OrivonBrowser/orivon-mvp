import { describe, expect, it, vi } from 'vitest'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import { SWARM_WAKE_REFERENCE } from '../declaration.js'
import { createGet, pathRefusal } from '../read.js'

const context = { signal: new AbortController().signal, partition: 'space-1', progress: () => {} } as unknown as IntegrationCallContext
const refusal = (reason: string): Error => Object.assign(new Error(reason), { kind: 'refusal' })
const unavailable = (words: string): Error => Object.assign(new Error(words), { kind: 'unavailable' })

function getWith (mount: ReturnType<typeof vi.fn>) {
  const ensure = vi.fn(async () => undefined)
  const touch = vi.fn()
  const get = createGet({ ensure, touch, reader: { gatherer: { id: 'swarm', supports: () => true, mount } as never }, refusal, unavailable })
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

  it('answers the bytes of a file within the limit', async () => {
    const body = (async function * () { yield new Uint8Array([1, 2]); yield new Uint8Array([3]) })()
    const mount = vi.fn(async () => ({ open: async () => ({ servedPath: '/a', size: 3, body }) }))
    const { get } = getWith(mount)
    expect(await get(context, 'ab'.repeat(32), 'a')).toEqual(new Uint8Array([1, 2, 3]))
  })
})
