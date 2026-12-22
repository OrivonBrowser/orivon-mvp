import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { createServer, connect } from 'node:net'
import type { AddressInfo, Socket } from 'node:net'
import { Duplex, PassThrough } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import { asWorkerPipe, socketReadable, socketWritable, WRITABLE_ALREADY_ENDED_CODE } from '../socket-streams.js'

// A worker process that exits with input unread: its socket pair answers a reset to the next read and `EPIPE` to a
// write. On the worker's own pipes that is the stream's end; on any other socket it stays a failure.

const children: ChildProcess[] = []
afterEach(() => { for (const child of children.splice(0)) child.kill('SIGKILL') })

/** A child that says "bye" on stderr and exits, never reading what it is sent on fd 3 or stdin. */
function unreadingChild (): ChildProcess {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => { process.stderr.write("bye"); process.exit(0) }, 300)'], { stdio: ['pipe', 'pipe', 'pipe', 'pipe'] })
  children.push(child)
  child.stdin?.on('error', () => {})
  child.stdio[3]?.on('error', () => {})
  return child
}

async function readText (readable: ReadableStream<Uint8Array>): Promise<string> {
  const reader = readable.getReader()
  let text = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return text
    text += Buffer.from(value).toString()
  }
}

const reset = (): Error => Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' })

describe.skipIf(process.platform === 'win32')('a worker pipe whose process exits with input unread', () => {
  it('ends its readable cleanly and keeps what stderr said', async () => {
    const child = unreadingChild()
    const ipc = asWorkerPipe(child.stdio[3] as Duplex)
    const stderr = socketReadable(asWorkerPipe(child.stderr!))
    const readable = socketReadable(ipc)
    await socketWritable(ipc).getWriter().write(new Uint8Array(64))

    await expect(readText(readable)).resolves.toBe('')
    await expect(readText(stderr)).resolves.toBe('bye')
  })

  it('tells a later write that the writable already ended', async () => {
    const child = unreadingChild()
    const ipc = asWorkerPipe(child.stdio[3] as Duplex)
    const writer = socketWritable(ipc).getWriter()
    await new Promise((resolve) => { child.once('exit', resolve) })

    const failure = await (async () => {
      for (let index = 0; index < 50; index += 1) await writer.write(new Uint8Array(1024))
    })().then(() => undefined, (error: unknown) => error)

    expect(failure).toMatchObject({ code: WRITABLE_ALREADY_ENDED_CODE })
  })
})

describe('which streams a reset ends', () => {
  it('ends a marked stream and errors any other', async () => {
    const marked = new PassThrough()
    const plain = new PassThrough()
    const ofMarked = socketReadable(asWorkerPipe(marked))
    const ofPlain = socketReadable(plain)
    marked.destroy(reset())
    plain.destroy(reset())

    await expect(readText(ofMarked)).resolves.toBe('')
    await expect(readText(ofPlain)).rejects.toMatchObject({ code: 'ECONNRESET' })
  })

  it('still errors a TCP socket the peer resets', async () => {
    const server = createServer()
    const accepted = new Promise<Socket>((resolve) => { server.once('connection', resolve) })
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
    const client = connect((server.address() as AddressInfo).port, '127.0.0.1')
    const peer = await accepted
    const readable = socketReadable(client)
    peer.resetAndDestroy()

    await expect(readText(readable)).rejects.toMatchObject({ code: 'ECONNRESET' })
    server.close()
  })
})
