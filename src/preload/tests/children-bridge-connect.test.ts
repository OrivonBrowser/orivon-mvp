// The bridge's one handshake with main: a refusal or no answer at all fails the child's start, and the next start
// asks again, so one bad connect never strands every later child of the page.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { ipc } = vi.hoisted(() => ({
  ipc: { sent: 0, asked: 0, answers: true, listeners: [] as Array<(event: { ports: unknown[] }) => void> }
}))

vi.mock('electron', () => ({
  ipcRenderer: {
    send: () => { ipc.sent += 1 },
    invoke: async () => { ipc.asked += 1; return ipc.answers },
    once: (_channel: string, listener: (event: { ports: unknown[] }) => void) => { ipc.listeners.push(listener) },
    removeListener: (_channel: string, listener: (event: { ports: unknown[] }) => void) => { ipc.listeners = ipc.listeners.filter((each) => each !== listener) }
  }
}))

const { buildChildrenBridge } = await import('../expose-child-host-connect.js')

afterEach(() => {
  vi.useRealTimers()
  ipc.sent = 0
  ipc.asked = 0
  ipc.answers = true
  ipc.listeners = []
})

describe('the children bridge handshake', () => {
  it('fails a start main refused, and asks again on the next start', async () => {
    const bridge = buildChildrenBridge()
    const started = bridge.start({}, () => {})
    ipc.listeners.shift()?.({ ports: [] })
    await expect(started).rejects.toThrow('carried no port')
    void bridge.start({}, () => {}).catch(() => {})
    expect(ipc.sent).toBe(2)
  })

  it('waits for a host however long it takes to start, while main says that its answer is to come', async () => {
    vi.useFakeTimers()
    const bridge = buildChildrenBridge()
    const heard = vi.fn()
    const started = bridge.start({}, () => {})
    started.then(heard, heard)
    await vi.advanceTimersByTimeAsync(120_000)
    expect([ipc.asked >= 7, heard.mock.calls.length, ipc.listeners.length]).toEqual([true, 0, 1])
    ipc.listeners.shift()?.({ ports: [] })
    await expect(started).rejects.toThrow('carried no port')
    const before = ipc.asked
    await vi.advanceTimersByTimeAsync(60_000)
    expect(ipc.asked).toBe(before)
  })

  it('fails a start whose answer was lost, and stops listening for that answer', async () => {
    vi.useFakeTimers()
    const bridge = buildChildrenBridge()
    const started = bridge.start({}, () => {})
    const failed = expect(started).rejects.toThrow('did not answer')
    ipc.answers = false
    await vi.advanceTimersByTimeAsync(30_000)
    await failed
    expect(ipc.listeners).toHaveLength(0)
  })
})

/** A port as Chromium's: it hears the other end closing only once it has been started. */
class FakePort {
  peer: FakePort | undefined
  onmessage: ((event: { data: unknown }) => void) | null = null
  private started = false
  private readonly closers: Array<() => void> = []
  readonly transferred: unknown[][] = []
  addEventListener (_type: string, listener: () => void): void { this.closers.push(listener) }
  start (): void { this.started = true }
  postMessage (_message: unknown, transfer: unknown[] = []): void { this.transferred.push(transfer) }
  close (): void { this.peer?.dropped() }
  dropped (): void { if (this.started || this.onmessage !== null) for (const closer of this.closers) closer() }
}

describe('a child host that goes away', () => {
  let ends: FakePort[] = []
  const linked = (): { port1: FakePort, port2: FakePort } => {
    const port1 = new FakePort()
    const port2 = new FakePort()
    port1.peer = port2
    port2.peer = port1
    return { port1, port2 }
  }

  /** Starts one child on `host`, answering the handshake when one is asked; returns what the page heard and the host's end. */
  async function startOn (bridge: ReturnType<typeof buildChildrenBridge>, host: FakePort): Promise<{ heard: unknown[], end: FakePort, id: string }> {
    const heard: unknown[] = []
    const starting = bridge.start({}, (message) => { heard.push(message) })
    ipc.listeners.shift()?.({ ports: [host] })
    const id = await starting
    const end = ends.at(-1) as FakePort
    return { heard, end, id }
  }

  beforeEach(() => {
    ends = []
    vi.stubGlobal('MessageChannel', class {
      readonly port1: FakePort
      readonly port2: FakePort
      constructor () {
        const pair = linked()
        this.port1 = pair.port1
        this.port2 = pair.port2
        ends.push(pair.port2)
      }
    })
  })
  afterEach(() => { vi.unstubAllGlobals() })

  it('is asked for again by the next start', async () => {
    const bridge = buildChildrenBridge()
    const host = linked()
    await startOn(bridge, host.port1)
    host.port2.close()
    const next = linked()
    await startOn(bridge, next.port1)
    expect(ipc.sent).toBe(2)
    expect(next.port1.transferred).toHaveLength(1)
  })

  it('ends a running child as killed, and one that never ran as failed', async () => {
    const bridge = buildChildrenBridge()
    const host = linked()
    const running = await startOn(bridge, host.port1)
    const starting = await startOn(bridge, host.port1)
    running.end.peer?.onmessage?.({ data: { type: 'started' } })
    running.end.close()
    starting.end.close()
    expect(running.heard.at(-1)).toEqual({ type: 'exit', code: null, signal: 'SIGKILL' })
    expect(starting.heard).toEqual([expect.objectContaining({ type: 'failed' })])
  })

  it('says nothing more of a child that reported its end, or that the page killed', async () => {
    const bridge = buildChildrenBridge()
    const host = linked()
    const exited = await startOn(bridge, host.port1)
    const killed = await startOn(bridge, host.port1)
    exited.end.peer?.onmessage?.({ data: { type: 'exit', code: 0, signal: null } })
    exited.end.close()
    bridge.kill(killed.id)
    killed.end.close()
    expect(exited.heard).toHaveLength(1)
    expect(killed.heard).toHaveLength(0)
  })
})
