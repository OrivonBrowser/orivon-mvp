// What a relay does with a client that takes bytes more slowly than they arrive.
import { Duplex } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { destroyAfterFlush, drained } from '../socket-flush.js'

/** A socket whose far side takes one write every `every` milliseconds, or none at all. */
function slow (every: number | undefined, taken: string[]): Duplex {
  return new Duplex({ read () {}, write (chunk: Buffer, _encoding, done) { if (every !== undefined) setTimeout(() => { taken.push(chunk.toString()); done() }, every) } })
}

const closed = async (socket: Duplex): Promise<void> => { await new Promise<void>((resolve) => { socket.once('close', resolve) }) }

describe('closing a client once nothing more comes for it', () => {
  it('delivers what is still queued before the socket is destroyed', async () => {
    const taken: string[] = []
    const socket = slow(5, taken)
    for (const part of ['a', 'b', 'c']) expect(socket.write(part)).toBe(true)
    socket.push(null)
    socket.resume()
    destroyAfterFlush(socket, 5_000)
    await closed(socket)
    expect(taken).toEqual(['a', 'b', 'c'])
  })

  it('destroys a client that takes nothing, after the wait', async () => {
    const socket = slow(undefined, [])
    socket.write('a')
    destroyAfterFlush(socket, 20)
    await closed(socket)
    expect(socket.destroyed).toBe(true)
  })
})

describe('waiting for a client to take what was written', () => {
  it('leaves no listener behind, whichever way the wait ends', async () => {
    const socket = slow(undefined, [])
    for (let round = 0; round < 20; round++) {
      const wait = drained(socket)
      socket.emit('drain')
      await wait
    }
    expect([socket.listenerCount('drain'), socket.listenerCount('close')]).toEqual([0, 0])
    const last = drained(socket)
    socket.destroy()
    await last
    expect(socket.listenerCount('drain')).toBe(0)
  })

  it('does not wait for a socket already destroyed', async () => {
    const socket = slow(undefined, [])
    socket.destroy()
    await drained(socket)
  })
})
