// When the node runs. The page holds the node's API port as a listener of its own and starts the component at the first connection it accepts, so a browser that
// never reads IPFS holds no node in memory; the node then listens on that port itself and is handed the connections the page took, the first one included. Past
// `idleMs` with no connection open the component is stopped and every socket it opened closed, and the page goes on holding the port, so the next connection starts
// it again. The port stays the page's while the node is away, which is what keeps another program from taking it between two starts.

import type { SocketNet } from 'orivon-shim/wasi-p2/addresses.js'
import type { Handle, TcpServer, TcpSocket } from '../../../contracts/index.js'
import { limitNet } from '../../../protocols/local-node/node-net-policy.js'
import type { NetLimits } from '../../../protocols/local-node/node-net-policy.js'

/** Connections taken from the port and not yet handed to the node: past it the page stops accepting until the node has taken some. */
const QUEUE_MAX = 16
/** After the node ends on its own, the next start waits this long, so a node that cannot run does not restart at every connection. */
const RESTART_BACKOFF_MS = 5_000
/** The longest pause between tries to run a node that is to stay up; each one that fails or ends early doubles the pause up to here. */
const RESTART_PAUSE_MAX_MS = 10 * 60 * 1000
/** A stopped component is given this long to end before what it still holds is taken from it. */
const END_WAIT_MS = 10_000

/** What the person reads when the node cannot have its API port: the port is named, and whether the browser refused it or another program or integration holds it. */
const portRefusal = (port: number, denied: boolean): string => denied ? `the browser did not give it its API port ${String(port)}` : `its API port ${String(port)} is taken by another program or integration`

export interface NodeRun {
  readonly finished: Promise<number>
  readonly stop: () => void
}

export interface LifecycleDeps {
  /** The page's network before any limit: `socketNetOf(orivonIntegration.net)`. */
  readonly net: SocketNet
  readonly apiPort: number
  /** Starts the component on `net`, the network it is to use. Resolves once it runs; rejects when it cannot start. */
  readonly start: (net: SocketNet) => Promise<NodeRun>
  readonly idleMs: number
  readonly limits?: NetLimits
  /** What the person reads of how the node stands: `words` to report under `id`, none to clear it. */
  readonly condition: (id: string, words?: string) => void
  readonly now?: () => number
  /** Called once a stopped component has ended, or has not within `END_WAIT_MS`, to let go of what it left behind (the files it opened: WASI closes none at exit). A start waits for it, so it never lets go of what the next node opened. */
  readonly released?: () => Promise<void>
  /** True while the node holds something it announces or names: the idle stop waits, so the node stays up to be reached. */
  readonly keepAwake?: () => boolean
  /** Called when the node takes its own listener on the API port; a connection that waited for the node is handed to it at once. */
  readonly listening?: () => void
}

export interface NodeLifecycle {
  /** Takes the API port. False, with the reason reported, when the port cannot be listened on. */
  readonly hold: () => Promise<boolean>
  /** Whether the port is this page's: taken by `hold` and not lost since. */
  readonly holds: () => boolean
  /** Whether the component runs now. */
  readonly running: () => boolean
  /** Whether the port was refused or lost, so that whatever answers on it is another program. False until `hold` was asked. */
  readonly portTaken: () => boolean
  /** Starts the component without a connection, as a connection would; resolves once it runs, or once the attempt has failed. */
  readonly start: () => Promise<void>
  /**
   * Stops the component, runs `work` while nothing starts it (a connection that arrives waits), and lets it start again, as it does for any connection, once `work` ends or fails: a node that was running is
   * run again at once, one that was not waits for its next connection. The port stays held, and a failure of `work` is passed on.
   */
  readonly whileStopped: (work: () => Promise<void>) => Promise<void>
  /** The idle clock is looked at again: what held the node awake may have let go. */
  readonly rearm: () => void
  /** Ends the component and gives the port back. */
  readonly close: () => Promise<void>
}

export function createNodeLifecycle (deps: LifecycleDeps): NodeLifecycle {
  const now = deps.now ?? Date.now
  let server: TcpServer | undefined
  let reader: ReadableStreamDefaultReader<TcpSocket> | undefined
  const queue: TcpSocket[] = []
  const waiters: Array<(connection: TcpSocket | undefined) => void> = []
  let pumping = false
  let ended = false
  let taken = false
  let run: NodeRun | undefined
  let starting: Promise<void> | undefined
  let active = 0
  let idle: ReturnType<typeof setTimeout> | undefined
  let blockedUntil = 0
  /** The wait before a node that is to stay up is run again, and the timer of the wait under way. */
  let pause = RESTART_BACKOFF_MS
  let restart: ReturnType<typeof setTimeout> | undefined
  /** Settles when the work a stop was made for ends; no start begins before it. */
  let holdOff: Promise<void> | undefined
  /** Counts the stops: a listener the node was given before a stop hands out nothing after it. */
  let generation = 0
  /** Settles when the component of the latest stop has ended and what it left is let go of; no start begins before it. */
  let letting: Promise<void> = Promise.resolve()
  const opened = new Set<Handle>()

  const forget = (handle: Handle): void => { opened.delete(handle) }
  function track<T extends Handle> (handle: T): T {
    opened.add(handle)
    handle.closed.then(() => { forget(handle) }, () => { forget(handle) })
    return handle
  }

  function armIdle (): void {
    clearTimeout(idle)
    idle = undefined
    if (run === undefined || active > 0 || deps.keepAwake?.() === true) return
    idle = setTimeout(() => { void stopNode() }, deps.idleMs)
  }

  /** A connection the node takes: the port's idle clock stops while it is open. */
  function accepted (connection: TcpSocket): TcpSocket {
    active += 1
    clearTimeout(idle)
    const done = (): void => { active -= 1; armIdle() }
    connection.closed.then(done, done)
    return track(connection)
  }

  /** The next connection of the port for the node, or undefined when the node is stopped or the port is gone. */
  async function take (): Promise<TcpSocket | undefined> {
    const waiting = queue.shift()
    if (waiting !== undefined) {
      void pump()
      return waiting
    }
    if (ended) return undefined
    return await new Promise((resolve) => { waiters.push(resolve) })
  }

  /** Reads connections from the port one at a time, and starts the node for the first that arrives. */
  async function pump (): Promise<void> {
    if (pumping || reader === undefined || ended || queue.length >= QUEUE_MAX) return
    pumping = true
    try {
      for (;;) {
        const next = await reader.read()
        if (next.done) { lost(); break }
        const waiter = waiters.shift()
        if (waiter !== undefined) waiter(next.value)
        else queue.push(next.value)
        void ensureStarted()
        if (queue.length >= QUEUE_MAX) break
      }
    } catch {
      lost()
    } finally {
      pumping = false
    }
    if (ended) for (const waiter of waiters.splice(0)) waiter(undefined)
  }

  /** The port's listener ended while the page was open (the browser ends a page's listener when another integration's declaration names its port): nothing more arrives, and the person reads why the node is without its port. */
  function lost (): void {
    if (!ended) {
      deps.condition('port', portRefusal(deps.apiPort, false))
      taken = true
    }
    ended = true
  }

  /** The port as the node's own listener: it hands out what the page took, and closing it leaves the port held. */
  function heldListener (): TcpServer {
    const held = server
    if (held === undefined) throw new Error('the node is started before its port is held')
    const mine = generation
    return {
      id: held.id,
      closed: held.closed,
      close: async () => {},
      localAddress: held.localAddress,
      localPort: held.localPort,
      connections: new ReadableStream<TcpSocket>({
        async pull (controller) {
          const connection = mine === generation ? await take() : undefined
          if (connection === undefined || mine !== generation) {
            controller.close()
            if (connection !== undefined) await connection.close().catch(() => {})
          } else controller.enqueue(accepted(connection))
        }
      }, { highWaterMark: 0 })
    }
  }

  /** What the node reaches: the page's network, held to its limits, with the API port its own listener and every other socket noted for the stop. */
  function nodeNet (): SocketNet {
    const tracked: SocketNet = {
      ...(deps.net.bindSource === undefined ? {} : { bindSource: deps.net.bindSource }),
      connect: async (options) => track(await deps.net.connect(options)),
      udpBind: async (options) => track(await deps.net.udpBind(options)),
      lookup: async (options) => await deps.net.lookup(options),
      listen: async (options) => {
        if (options.port !== deps.apiPort) return track(await deps.net.listen(options))
        deps.listening?.()
        return heldListener()
      }
    }
    return limitNet(tracked, deps.limits)
  }

  async function stopNode (): Promise<void> {
    clearTimeout(idle)
    idle = undefined
    const stopping = run
    run = undefined
    if (stopping === undefined) { await letting; return }
    generation += 1
    stopping.stop()
    for (const waiter of waiters.splice(0)) waiter(undefined)
    await Promise.allSettled([...opened].map(async (handle) => { await handle.close() }))
    opened.clear()
    active = 0
    const ended = endedAndReleased(stopping)
    letting = ended
    await ended
  }

  /** Waits for the component a stop made to end (within `END_WAIT_MS`), then lets go of what it left open. Nothing is waited for when the page holds nothing to let go of. */
  async function endedAndReleased (stopped: NodeRun): Promise<void> {
    if (deps.released === undefined) return
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([stopped.finished.then(() => undefined, () => undefined), new Promise<void>((resolve) => { timer = setTimeout(resolve, END_WAIT_MS) })])
    clearTimeout(timer)
    await deps.released().catch(() => {})
  }

  /** Whether the node is to run with no new connection to ask for it: it holds something it announces or names, or connections wait for it. */
  const wanted = (): boolean => !ended && run === undefined && (queue.length > 0 || deps.keepAwake?.() === true)

  /** Runs a node that ended by itself again while it is wanted, each try a longer pause after the one before. */
  function runAgain (): void {
    if (restart !== undefined || !wanted()) return
    const wait = pause
    pause = Math.min(pause * 2, RESTART_PAUSE_MAX_MS)
    restart = setTimeout(() => {
      restart = undefined
      if (wanted()) void ensureStarted().then(runAgain)
    }, wait)
  }

  function ensureStarted (): Promise<void> {
    if (run !== undefined) return Promise.resolve()
    starting ??= (async () => {
      await letting
      while (holdOff !== undefined) await holdOff
      const wait = blockedUntil - now()
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
      if (ended) return
      try {
        const started = await deps.start(nodeNet())
        run = started
        deps.condition('node')
        armIdle()
        const since = now()
        started.finished.then(() => {
          if (run !== started) return
          blockedUntil = now() + RESTART_BACKOFF_MS
          // A node that ran for long enough is not one that cannot run.
          if (now() - since >= RESTART_PAUSE_MAX_MS) pause = RESTART_BACKOFF_MS
          void stopNode()
          runAgain()
        }, () => {})
      } catch (error) {
        console.error('[ipfs-node] the node did not start:', error)
        blockedUntil = now() + RESTART_BACKOFF_MS
        for (const connection of queue.splice(0)) await connection.close().catch(() => {})
      }
    })().finally(() => {
      starting = undefined
      // The port is read again: a queue that was full stopped the reading, and only a running node takes from it.
      void pump()
    })
    return starting
  }

  return {
    hold: async () => {
      try {
        server = await deps.net.listen({ port: deps.apiPort, scope: 'local' })
      } catch (error) {
        const denied = (error as { code?: unknown } | null)?.code === 'denied'
        deps.condition('port', portRefusal(deps.apiPort, denied))
        taken = true
        return false
      }
      deps.condition('port')
      reader = server.connections.getReader()
      void pump()
      return true
    },
    holds: () => server !== undefined && !ended,
    running: () => run !== undefined,
    portTaken: () => taken,
    start: ensureStarted,
    rearm: armIdle,
    whileStopped: async (work) => {
      // A start under way finishes first; the line after the loop runs before any other can begin.
      while (starting !== undefined) await starting
      const before = holdOff
      let resume: () => void = () => {}
      const mine = new Promise<void>((resolve) => { resume = resolve })
      holdOff = mine
      let wasRunning = false
      try {
        await before
        wasRunning = run !== undefined
        await stopNode()
        await work()
      } finally {
        if (holdOff === mine) holdOff = undefined
        resume()
        if (wasRunning && !ended) void ensureStarted()
      }
    },
    close: async () => {
      ended = true
      clearTimeout(restart)
      await stopNode()
      for (const connection of queue.splice(0)) await connection.close().catch(() => {})
      for (const waiter of waiters.splice(0)) waiter(undefined)
      await reader?.cancel().catch(() => {})
      await server?.close().catch(() => {})
    }
  }
}
