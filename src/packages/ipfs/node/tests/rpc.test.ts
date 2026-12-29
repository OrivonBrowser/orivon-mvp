import { describe, expect, it } from 'vitest'
import { remoteBackend, serveBackend } from '../storage/rpc.js'
import type { PortLike } from '../storage/rpc.js'
import { memoryBackend } from './memory-backend.test-helpers.js'

/** Two ends of a message channel, as the page and the Worker see it. */
function pair (): { page: PortLike, worker: PortLike } {
  const { port1, port2 } = new MessageChannel()
  const wrap = (port: MessagePort): PortLike => ({
    postMessage: (message) => { port.postMessage(message) },
    set onmessage (listener: PortLike['onmessage']) { port.onmessage = listener === null ? null : (event) => { listener(event) } },
    get onmessage () { return port.onmessage as PortLike['onmessage'] }
  })
  return { page: wrap(port1), worker: wrap(port2) }
}

describe('the file backend across a port', () => {
  it('opens, writes and reads a file, and lists and removes what the Worker holds', async () => {
    const held = memoryBackend()
    const ports = pair()
    serveBackend(held, ports.worker)
    const backend = remoteBackend(ports.page)
    await backend.mkdir('d', false)
    const file = await backend.open('d/a', { create: true, exclusive: false, truncate: false })
    expect(await file.write(0, new Uint8Array([1, 2, 3]))).toBe(3)
    expect(await file.size()).toBe(3)
    expect([...await file.read(1, 5)]).toEqual([2, 3])
    await file.truncate(1)
    await file.flush()
    await file.close()
    expect([...held.files.get('d/a') ?? []]).toEqual([1])
    expect(await backend.readdir('d')).toEqual(['a'])
    expect((await backend.stat('d/a')).size).toBe(1)
    await backend.rename('d/a', 'b')
    await backend.remove('b', false)
    expect(held.files.size).toBe(0)
  })

  it('carries a refusal with its code and words, and answers a closed file as closed', async () => {
    const ports = pair()
    serveBackend(memoryBackend(), ports.worker)
    const backend = remoteBackend(ports.page)
    await expect(backend.open('missing', { create: false, exclusive: false, truncate: false })).rejects.toMatchObject({ code: 'notFound', message: 'missing does not exist' })
    const file = await backend.open('x', { create: true, exclusive: false, truncate: false })
    await file.close()
    await expect(file.read(0, 1)).rejects.toMatchObject({ code: 'closed' })
  })

  it('keeps many requests in flight apart', async () => {
    const ports = pair()
    serveBackend(memoryBackend(), ports.worker)
    const backend = remoteBackend(ports.page)
    const file = await backend.open('x', { create: true, exclusive: false, truncate: false })
    await Promise.all(Array.from({ length: 20 }, async (_, index) => await file.write(index, new Uint8Array([index]))))
    expect([...await file.read(0, 20)]).toEqual(Array.from({ length: 20 }, (_, index) => index))
  })
})
