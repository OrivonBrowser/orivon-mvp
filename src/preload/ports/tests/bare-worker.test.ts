import { describe, expect, it, vi } from 'vitest'
import { createBareWorkerBridge } from '../bare-worker.js'
import type { BareWorkerDescriptor } from '../bare-worker.js'

// The isolated-world half of one `orivon.bare` worker: four SocketPorts, the exit as a long poll, and the one `closed`.

const DESCRIPTOR: BareWorkerDescriptor = { id: 'w1', streams: { ipc: 'w1', stdin: 'w1:stdin', stdout: 'w1:stdout', stderr: 'w1:stderr' } }
const TIMEOUTS = { awaitExit: 30_000, close: 15_000, kill: 5_000 }

function fakePort (): { postMessage: (m: unknown) => void, onMessage: (l: (m: unknown) => void) => void, close: () => void, sent: unknown[], emit: (m: unknown) => void, isClosed: () => boolean } {
  let listener: ((message: unknown) => void) | undefined
  let closed = false
  const sent: unknown[] = []
  return {
    postMessage: (message) => { sent.push(message) },
    onMessage: (l) => { listener = l },
    close: () => { closed = true },
    sent,
    emit: (message) => { listener?.(message) },
    isClosed: () => closed
  }
}

type Call = (method: string, payload: unknown, timeoutMs: number) => Promise<unknown>

/** The broker holds an exit poll open until the process ends or its own wait is over: never answer at once with "not yet", or the page's loop never yields. */
const waiting = async (): Promise<unknown> => { await new Promise((resolve) => setTimeout(resolve, 20)); return { exited: false } }

function build (call: Call = waiting): { bridge: ReturnType<typeof createBareWorkerBridge>, ports: { ipc: ReturnType<typeof fakePort>, stdin: ReturnType<typeof fakePort>, stdout: ReturnType<typeof fakePort>, stderr: ReturnType<typeof fakePort> }, call: ReturnType<typeof vi.fn> } {
  const ports = { ipc: fakePort(), stdin: fakePort(), stdout: fakePort(), stderr: fakePort() }
  const spy = vi.fn(call)
  const bridge = createBareWorkerBridge({ descriptor: DESCRIPTOR, ports, call: spy as never, timeouts: TIMEOUTS })
  return { bridge, ports, call: spy }
}

const tick = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 0)) }
const END = (stream: keyof BareWorkerDescriptor['streams'], code?: string): unknown => ({ kind: 'end', handleId: DESCRIPTOR.streams[stream], ...(code === undefined ? {} : { code }) })

describe('the four stream bridges', () => {
  it('answers each as a socket bridge under its own tag', () => {
    const { bridge } = build()

    expect(bridge.ipc.id).toBe('w1')
    expect(bridge.stdin.id).toBe('w1:stdin')
    expect(bridge.stdout.id).toBe('w1:stdout')
    expect(bridge.stderr.id).toBe('w1:stderr')
  })

  it('delivers bytes to the main world, and the bytes that arrived before it asked for them first, in order', () => {
    const { bridge, ports } = build()
    ports.stdout.emit({ kind: 'data', handleId: 'w1:stdout', chunk: new Uint8Array([1]) })
    ports.stdout.emit({ kind: 'data', handleId: 'w1:stdout', chunk: new Uint8Array([2]) })
    const received: number[] = []

    bridge.stdout.onData((chunk) => { received.push(...chunk) })
    ports.stdout.emit({ kind: 'data', handleId: 'w1:stdout', chunk: new Uint8Array([3]) })

    expect(received).toEqual([1, 2, 3])
  })

  it('replays an end that arrived before the main world asked for it', () => {
    const { bridge, ports } = build()
    ports.stdout.emit(END('stdout'))
    const ends: Array<string | undefined> = []

    bridge.stdout.onReadEnd((code) => { ends.push(code) })

    expect(ends).toEqual([undefined])
  })

  it('writes to the IPC and stdin ports with each its own tag', async () => {
    const { bridge, ports } = build()

    void bridge.ipc.write(new Uint8Array([9]))
    void bridge.stdin.write(new Uint8Array([8]))

    expect(ports.ipc.sent).toEqual([{ kind: 'write', handleId: 'w1', chunk: new Uint8Array([9]) }])
    expect(ports.stdin.sent).toEqual([{ kind: 'write', handleId: 'w1:stdin', chunk: new Uint8Array([8]) }])
  })
})

describe('closed', () => {
  it('settles once the process has exited and the three readable streams have ended', async () => {
    let answer: unknown = { exited: false }
    const { bridge, ports } = build(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); return answer })
    let settled = false
    bridge.closed.then(() => { settled = true }, () => { settled = true })

    ports.ipc.emit(END('ipc'))
    ports.stdout.emit(END('stdout'))
    await tick()
    expect(settled).toBe(false)
    ports.stderr.emit(END('stderr'))
    await tick()
    expect(settled).toBe(false)
    answer = { exited: true, exit: { code: 0, signal: null } }
    await vi.waitFor(() => { expect(settled).toBe(true) })

    await expect(bridge.closed).resolves.toBeUndefined()
  })

  it('stays pending while a stream the page never reads has not ended, however the process ended', async () => {
    const { bridge, ports } = build(async () => ({ exited: true, exit: { code: 1, signal: null } }))
    let settled = false
    bridge.closed.then(() => { settled = true }, () => { settled = true })

    ports.ipc.emit(END('ipc'))
    ports.stdout.emit(END('stdout'))
    await tick()
    await tick()

    expect(settled).toBe(false)
  })

  it('rejects at once, with the code, when a readable stream ends \'revoked\', before any exit', async () => {
    const { bridge, ports } = build()

    ports.ipc.emit(END('ipc', 'revoked'))

    await expect(bridge.closed).rejects.toMatchObject({ code: 'revoked' })
  })

  it('rejects \'revoked\' when the stdin port is told so, which has no readable of its own to end', async () => {
    const { bridge, ports } = build()

    ports.stdin.emit(END('stdin', 'revoked'))

    await expect(bridge.closed).rejects.toMatchObject({ code: 'revoked' })
  })

  it('closes every port once the three readable streams have each ended or failed, and not before', async () => {
    const { ports } = build()

    ports.ipc.emit(END('ipc', 'revoked'))
    await tick()
    expect(ports.stdout.isClosed()).toBe(false)
    ports.stdout.emit(END('stdout', 'revoked'))
    ports.stderr.emit(END('stderr', 'revoked'))
    await tick()

    for (const port of Object.values(ports)) expect(port.isClosed()).toBe(true)
  })
})

describe('exit()', () => {
  it('asks the broker as soon as the worker exists, and asks again after each "not yet"', async () => {
    const answers: unknown[] = [{ exited: false }, { exited: false }, { exited: true, exit: { code: 5, signal: null } }]
    const { bridge, call } = build(async () => answers.shift())

    await expect(bridge.exit()).resolves.toEqual({ code: 5, signal: null })

    expect(call).toHaveBeenCalledTimes(3)
    expect(call).toHaveBeenCalledWith('bare.awaitExit', { id: 'w1' }, TIMEOUTS.awaitExit)
  })

  it('asks again after the call\'s own timeout, since the process may simply still be running', async () => {
    const answers: unknown[] = [Object.assign(new Error('late'), { code: 'timeout' }), { exited: true, exit: { code: 0, signal: 'SIGTERM' } }]
    const { bridge } = build(async () => { const next = answers.shift(); if (next instanceof Error) throw next; return next })

    await expect(bridge.exit()).resolves.toEqual({ code: 0, signal: 'SIGTERM' })
  })

  it.each(['limit', 'denied', 'internal'])('keeps asking after a "%s" answer, which says nothing of the process, pausing longer each time', async (code) => {
    vi.useFakeTimers()
    const at: number[] = []
    const { bridge } = build(async () => {
      at.push(Date.now())
      if (at.length <= 9) throw Object.assign(new Error('refused'), { code })
      return { exited: true, exit: { code: 3, signal: null } }
    })

    await vi.advanceTimersByTimeAsync(60_000)

    await expect(bridge.exit()).resolves.toEqual({ code: 3, signal: null })
    expect(at.slice(1).map((time, index) => time - at[index]!)).toEqual([100, 200, 400, 800, 1600, 3200, 5000, 5000, 5000])
    vi.useRealTimers()
  })

  it('never rejects: a worker the broker no longer holds ended some way the page did not see', async () => {
    const { bridge } = build(async () => { throw Object.assign(new Error('released'), { code: 'closed' }) })

    await expect(bridge.exit()).resolves.toEqual({ code: null, signal: null })
  })
})

describe('close() and kill()', () => {
  it('close() is the broker\'s bare.close', async () => {
    const { bridge, call } = build()

    await bridge.close()

    expect(call).toHaveBeenCalledWith('bare.close', { id: 'w1' }, TIMEOUTS.close)
  })

  it('kill() sends the signal when there is one, and leaves the key out when there is none', async () => {
    const { bridge, call } = build(async (method) => method === 'bare.kill' ? true : await waiting())

    await expect(bridge.kill('SIGINT')).resolves.toBe(true)
    await bridge.kill(undefined)

    expect(call).toHaveBeenCalledWith('bare.kill', { id: 'w1', signal: 'SIGINT' }, TIMEOUTS.kill)
    expect(call).toHaveBeenCalledWith('bare.kill', { id: 'w1' }, TIMEOUTS.kill)
  })
})
