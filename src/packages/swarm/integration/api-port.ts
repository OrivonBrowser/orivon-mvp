// The node's API port, held by the page from its own start. A connection to it wakes the node, which then listens on the port itself: the listener it is handed gives out what the page
// took, the first connection included, so asking for the node is connecting to the port (`src/main/verifier/page-node.ts` reads it so). While the node is away the port stays the page's,
// which is what keeps another program from taking it between two starts. A node that cannot start closes what waits for it, and connections made in the next five seconds are closed at once.
import type { Handle, TcpServer, TcpSocket } from '../../../contracts/index.js'
import type { PageNet } from './page-net.js'

/** Connections taken from the port and not yet handed to the node: past it a new one is closed. */
export const QUEUE_MAX = 16
/** After a start that failed, a connection is closed without waking the node for this long, so a node that cannot run does not restart at every connection. */
export const RESTART_BACKOFF_MS = 5_000

export interface ApiPortDeps {
  readonly listen: PageNet['listen']
  readonly port: number
  /** Starts the node unless it runs, and counts as activity; rejects when it cannot start. */
  readonly wake: () => Promise<unknown>
  /** What the person reads of how the port stands: `words` to report under `id`, none to clear it. */
  readonly condition: (id: string, words?: string) => void
  readonly now?: () => number
}

export interface ApiPort {
  /** Takes the port. False, with the reason reported, when it cannot be listened on. */
  readonly hold: () => Promise<boolean>
  /** Holds the port unless the page does already: a node started after the program that held the port let go takes it. Rejects, with the words the condition carries, while it cannot be taken. */
  readonly ensure: () => Promise<void>
  /** The port as the node's own listener: it hands out what the page took, and closing it leaves the port held. */
  readonly listener: () => TcpServer
  /** The node that was handed a listener has ended: that listener gives out nothing more, and the connections that waited for it are closed. */
  readonly release: () => void
  /** Gives the port back. */
  readonly close: () => Promise<void>
}

/** What the person reads when the node cannot have its API port: the port is named, and whether the browser refused it or another program or integration holds it. */
export const portRefusal = (port: number, denied: boolean): string => denied ? `the browser did not give it its API port ${String(port)}` : `its API port ${String(port)} is taken by another program or integration`

const quietly = async (handle: Handle): Promise<void> => { await handle.close().catch(() => {}) }

export function createApiPort (deps: ApiPortDeps): ApiPort {
  const now = deps.now ?? Date.now
  let server: TcpServer | undefined
  const queue: TcpSocket[] = []
  const waiters: Array<(connection: TcpSocket | undefined) => void> = []
  let generation = 0
  let blockedUntil = 0
  let ended = false
  /** The words of the last refusal, which a start that finds the port not held fails with. */
  let refusal = ''

  const closeWaiting = (): void => { for (const connection of queue.splice(0)) void quietly(connection) }

  /** Wakes the node for a connection that waits. */
  function wake (): void {
    deps.wake().catch(() => {
      blockedUntil = now() + RESTART_BACKOFF_MS
      closeWaiting()
    })
  }

  function accepted (connection: TcpSocket): void {
    if (ended || queue.length >= QUEUE_MAX || now() < blockedUntil) { void quietly(connection); return }
    const waiter = waiters.shift()
    if (waiter === undefined) queue.push(connection)
    else waiter(connection)
    wake()
  }

  async function pump (held: TcpServer): Promise<void> {
    const reader = held.connections.getReader()
    try {
      for (;;) {
        const next = await reader.read()
        if (next.done) break
        accepted(next.value)
      }
    } catch {
      // The port is gone: nothing more arrives, and the connections that waited are closed by `close`.
    }
    // The listener ended while the page was open (the browser ends a page's listener when another integration's declaration names its port): the next start asks for the port again, and says why when it cannot have it.
    if (!ended && server === held) {
      server = undefined
      refusal = portRefusal(deps.port, false)
      deps.condition('port', refusal)
    }
  }

  /** The attempt under way: a start that comes while the page's first one is not settled waits for it, so the page never asks for a port it holds itself. */
  let holding: Promise<boolean> | undefined
  async function attempt (): Promise<boolean> {
    let held: TcpServer
    try {
      held = await deps.listen({ port: deps.port, scope: 'local' })
    } catch (error) {
      const denied = (error as { code?: unknown } | null)?.code === 'denied'
      refusal = portRefusal(deps.port, denied)
      deps.condition('port', refusal)
      return false
    }
    server = held
    deps.condition('port')
    void pump(held)
    return true
  }
  const hold = async (): Promise<boolean> => await (holding ??= attempt().finally(() => { holding = undefined }))

  return {
    hold,
    ensure: async () => {
      if (server === undefined && !await hold()) throw new Error(refusal)
    },
    listener: () => {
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
            const waiting = mine === generation ? queue.shift() : undefined
            const connection = waiting ?? (mine === generation && !ended ? await new Promise<TcpSocket | undefined>((resolve) => { waiters.push(resolve) }) : undefined)
            if (connection === undefined || mine !== generation) {
              controller.close()
              if (connection !== undefined) await quietly(connection)
            } else controller.enqueue(connection)
          }
        }, { highWaterMark: 0 })
      }
    },
    release: () => {
      generation += 1
      for (const waiter of waiters.splice(0)) waiter(undefined)
    },
    close: async () => {
      ended = true
      generation += 1
      for (const waiter of waiters.splice(0)) waiter(undefined)
      closeWaiting()
      await server?.close().catch(() => {})
    }
  }
}
