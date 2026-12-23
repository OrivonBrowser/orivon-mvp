import { describe, expect, it } from 'vitest'
import { installOrivon } from '../main-world-socket.js'
import { LIMITS, asPage, fakeBridge, fakeSocketBridgeResult, tick } from './main-world-socket.test-helpers.js'

// test:changed reads src/preload/ src/contracts/

interface PageSocket {
  readonly readable: ReadableStream<Uint8Array>
  readonly writable: WritableStream<Uint8Array>
  reset: () => Promise<void>
}

/** A connected socket whose write never finishes: the other side has stopped reading. */
async function stalledSocket (): Promise<{ socket: PageSocket, fake: ReturnType<typeof fakeSocketBridgeResult>, write: Promise<void> }> {
  const fake = fakeSocketBridgeResult()
  const target: Record<string, unknown> = {}
  installOrivon(fakeBridge(fake), LIMITS, target)
  const orivon = asPage(target.orivon) as { net: { connect: (opts: { host: string, port: number }) => Promise<PageSocket> } }
  const socket = await orivon.net.connect({ host: 'example.com', port: 443 })
  const writer = socket.writable.getWriter()
  const write = writer.write(new Uint8Array(8))
  write.catch(() => {})
  writer.releaseLock()
  await tick()
  return { socket, fake, write }
}

describe('socket.reset while a write is under way', () => {
  it('writable.abort() waits for that write, so the other side hears nothing', async () => {
    const { socket, fake } = await stalledSocket()
    let aborted = false
    void socket.writable.abort().then(() => { aborted = true }, () => { aborted = true })
    await tick()
    expect(fake.abortWriteCalls).toBe(0)
    expect(aborted).toBe(false)
  })

  it('reset() cuts at once and errors both streams', async () => {
    const { socket, fake } = await stalledSocket()
    const read = socket.readable.getReader().read()
    await socket.reset()
    expect(fake.abortWriteCalls).toBe(1)
    await expect(read).rejects.toMatchObject({ code: 'reset' })
    await expect(socket.writable.getWriter().ready).rejects.toMatchObject({ code: 'reset' })
  })
})
