import type { OrivonErrorCode } from '../../contracts/errors.js'
import type { BareExit } from '../../contracts/index.js'
import { toOrivonError } from '../orivon-error.js'
import { createSocketPort } from './socket.js'
import type { PortLike } from './socket.js'

// The isolated-world half of one `orivon.bare` worker (provisional): four ports, each its own `SocketPort` (./socket.ts),
// the exit as a long poll, and the one `closed` the handle has. Pure and Electron-free, like ./socket.ts: the control
// calls and the ports come in through `deps`, and ../surface/bare.ts supplies the real ones. The main world builds the
// worker's five web streams over what this returns (../surface/main-world-socket.ts's `buildBareWorker`), reusing the
// stream building a socket has.
//
// `closed` settles once the process has exited and the three readable streams have each reached an end, as
// `handle-contracts.md` section BareWorker says, and rejects as soon as any end carries an error code: a revoked grant
// ends every stream `revoked` at once, a failed pipe ends its stream `reset`.

/** What `bare.run` resolves to, repeated at this trust boundary (this directory may not import src/broker/). */
export interface BareWorkerDescriptor {
  readonly id: string
  readonly streams: { readonly ipc: string, readonly stdin: string, readonly stdout: string, readonly stderr: string }
}

export type BareStream = keyof BareWorkerDescriptor['streams']

/** What `bare.awaitExit` answers, repeated for the same reason. */
type ExitAnswer = { readonly exited: true, readonly exit: BareExit } | { readonly exited: false }

/**
 * One stream's bridge, shaped as `../surface/main-world-bridges.ts`'s `MainWorldSocketBridge`, which the main world builds
 * a stream over and which is declared there: this directory may not import `../surface/`. The members a stream has no use
 * for (an address, `setNoDelay`) are the empty answer.
 */
export interface BareStreamBridge {
  readonly id: string
  readonly remoteAddress: string
  readonly remotePort: number
  readonly localAddress: string
  readonly localPort: number
  readonly onData: (cb: (chunk: Uint8Array) => void) => void
  readonly onReadEnd: (cb: (code: OrivonErrorCode | undefined, platformCode?: string) => void) => void
  readonly reportConsumed: (bytesConsumed: number) => void
  readonly write: (chunk: Uint8Array) => Promise<void>
  readonly endWrite: () => Promise<void>
  readonly abortWrite: () => void
  readonly onFatal: (cb: (code: OrivonErrorCode) => void) => void
  readonly closed: Promise<void>
  readonly close: () => Promise<void>
  readonly setNoDelay: (on: boolean) => Promise<void>
  readonly setKeepAlive: (on: boolean, initialDelayMs?: number) => Promise<void>
}

/** What `orivon.bare.run` hands the main world: the four stream bridges, the worker's own `closed`, and three round trips. */
export interface BareWorkerBridge {
  readonly id: string
  /** The IPC connection, both directions. */
  readonly ipc: BareStreamBridge
  /** Written to, never read from. */
  readonly stdin: BareStreamBridge
  /** Read from, never written to. */
  readonly stdout: BareStreamBridge
  readonly stderr: BareStreamBridge
  readonly closed: Promise<void>
  readonly close: () => Promise<void>
  readonly kill: (signal?: string) => Promise<boolean>
  readonly exit: () => Promise<BareExit>
}

export interface BareWorkerBridgeDeps {
  readonly descriptor: BareWorkerDescriptor
  readonly ports: { readonly [Stream in BareStream]: PortLike }
  /** One CONTROL_CHANNEL round trip, as `../surface/control-call.ts`'s `call`. */
  readonly call: <T>(method: string, payload: unknown, timeoutMs: number) => Promise<T>
  /** The budgets of the three calls a worker makes after it starts. */
  readonly timeouts: { readonly awaitExit: number, readonly close: number, readonly kill: number }
  readonly silenceTimeoutMs?: number
}

const NO_EXIT: BareExit = { code: null, signal: null }
/** The pause before an exit poll that failed is asked again: it doubles up to the cap, so a refusing broker is not hammered. */
const POLL_RETRY_FIRST_MS = 100
const POLL_RETRY_CAP_MS = 5_000

export function createBareWorkerBridge (deps: BareWorkerBridgeDeps): BareWorkerBridge {
  const { descriptor, ports, call, timeouts } = deps
  const { id } = descriptor

  // Each readable stream's end, observed here whether or not the main world has asked to hear it yet.
  const ends = {} as { [Stream in 'ipc' | 'stdout' | 'stderr']: Promise<void> }
  const settleEnd = {} as { [Stream in 'ipc' | 'stdout' | 'stderr']: { resolve: () => void, reject: (error: unknown) => void } }
  for (const stream of ['ipc', 'stdout', 'stderr'] as const) {
    ends[stream] = new Promise<void>((resolve, reject) => { settleEnd[stream] = { resolve, reject } })
    ends[stream].catch(() => {})
  }
  // The stdin port has no read side: an end that carries a code is the broker saying why its writes stop.
  let stdinFault: (error: unknown) => void = () => {}
  const stdinFaulted = new Promise<never>((_resolve, reject) => { stdinFault = reject })
  stdinFaulted.catch(() => {})

  function streamBridge (stream: BareStream): BareStreamBridge {
    const port = createSocketPort({ handleId: descriptor.streams[stream], port: ports[stream], ...(deps.silenceTimeoutMs === undefined ? {} : { silenceTimeoutMs: deps.silenceTimeoutMs }) })

    // Bytes and the end that arrive before the main world has asked for them are kept and replayed, so a worker that
    // writes and exits at once loses nothing to the moment between the port and the page's streams.
    let onData: ((chunk: Uint8Array) => void) | undefined
    const early: Uint8Array[] = []
    port.onData((chunk) => { if (onData === undefined) early.push(chunk); else onData(chunk) })
    let onEnd: ((code: OrivonErrorCode | undefined, platformCode?: string) => void) | undefined
    let ended: [OrivonErrorCode | undefined, string | undefined] | undefined
    port.onReadEnd((code, platformCode) => {
      ended = [code, platformCode]
      const error = code === undefined ? undefined : toOrivonError(code, platformCode === undefined ? {} : { platformCode })
      if (stream === 'stdin') { if (error !== undefined) stdinFault(error) } else if (error === undefined) settleEnd[stream].resolve(); else settleEnd[stream].reject(error)
      onEnd?.(code, platformCode)
    })

    return {
      id: descriptor.streams[stream],
      remoteAddress: '',
      remotePort: 0,
      localAddress: '',
      localPort: 0,
      onData: (cb) => { onData = cb; for (const chunk of early.splice(0)) cb(chunk) },
      onReadEnd: (cb) => { onEnd = cb; if (ended !== undefined) cb(...ended) },
      reportConsumed: port.reportConsumed,
      write: port.write,
      endWrite: port.endWrite,
      abortWrite: port.abortWrite,
      onFatal: port.onFatal,
      closed: port.closed,
      close: async () => {},
      setNoDelay: async () => {},
      setKeepAlive: async () => {}
    }
  }

  const bridges = { ipc: streamBridge('ipc'), stdin: streamBridge('stdin'), stdout: streamBridge('stdout'), stderr: streamBridge('stderr') }

  // The process's end, asked for as soon as the worker exists: a poll that the broker answers when the process exits, or
  // after its own wait with "not yet", and which is asked again. A release the page never saw the exit of answers
  // `closed`, and the exit is then unknown, which is `{ code: null, signal: null }`.
  async function pollExit (): Promise<BareExit> {
    let pause = POLL_RETRY_FIRST_MS
    for (;;) {
      try {
        const answer = await call<ExitAnswer>('bare.awaitExit', { id }, timeouts.awaitExit)
        if (answer.exited) return answer.exit
        pause = POLL_RETRY_FIRST_MS
      } catch (error) {
        // Only `closed` says the broker no longer holds the worker. Anything else (the call budget, a late answer) says
        // nothing of the process, which may still be running.
        if ((error as { code?: unknown }).code === 'closed') return NO_EXIT
        await new Promise((resolve) => setTimeout(resolve, pause))
        pause = Math.min(pause * 2, POLL_RETRY_CAP_MS)
      }
    }
  }
  const exit = pollExit()

  const closed: Promise<void> = Promise.race([Promise.all([exit, ends.ipc, ends.stdout, ends.stderr]).then(() => {}), stdinFaulted])
  closed.catch(() => {})
  // Local cleanup once every readable stream has ended or failed: the ports stay open until then, so a stream's own
  // error reaches the page even when another stream's came first.
  void Promise.allSettled([ends.ipc, ends.stdout, ends.stderr]).then(() => {
    for (const stream of ['ipc', 'stdin', 'stdout', 'stderr'] as const) ports[stream].close()
  })

  return {
    id,
    ...bridges,
    closed,
    close: async () => { await call('bare.close', { id }, timeouts.close) },
    kill: async (signal) => await call<boolean>('bare.kill', signal === undefined ? { id } : { id, signal }, timeouts.kill),
    exit: async () => await exit
  }
}
