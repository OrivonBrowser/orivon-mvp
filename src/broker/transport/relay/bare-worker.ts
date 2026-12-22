import type { BareExit, OrivonErrorCode } from '../../../contracts/index.js'
import type { FailableBareWorker } from '../../bare-contracts.js'
import type { PortLike } from './port-transport.js'
import type { PortRegistry } from './port-registry.js'
import { createPortPump } from './port-pump.js'
import type { PortPump } from './port-pump.js'
import { createPortSink } from './port-sink.js'
import type { PortSink } from './port-sink.js'
import { parseRendererToBrokerMessage } from './port-messages.js'
import { mapSocketError } from './socket.js'
import { errnoOf, isOrivonErrorLike } from '../../errors.js'

// Relays one worker's five byte streams over four ports of the port-per-handle relay: the IPC connection is one duplex
// port, as a TCP socket's is, and stdin, stdout and stderr each have a port of their own. Every port is its own credit
// window (`handle-contracts.md` section BareWorker, Backpressure), so a stdout the page stops reading stops being read from
// the pipe and the worker blocks on its own write, and a page that never reads stderr never holds up its IPC. Each stream
// is told apart by the tag its messages carry, which the descriptor names for the page.

/** The tag each stream's port is delivered under and each of its messages carries. */
export interface BareWorkerTags {
  readonly ipc: string
  readonly stdin: string
  readonly stdout: string
  readonly stderr: string
}

/** The four ports of one worker, in the order `tagsOf` names them. */
export type BareWorkerPorts = { readonly [Stream in keyof BareWorkerTags]: PortLike }

/** What `bare.close`, `bare.kill` and `bare.awaitExit` find by id: the worker and nothing else. */
export interface RegisteredBareWorker {
  readonly close: () => Promise<void>
  readonly kill: (signal?: 'SIGTERM' | 'SIGKILL' | 'SIGINT' | 'SIGHUP') => Promise<boolean>
  /** The exit once it is known, or undefined after `waitMs` with the process still running. */
  readonly awaitExit: (waitMs: number) => Promise<BareExit | undefined>
}

export function tagsOf (id: string): BareWorkerTags {
  return { ipc: id, stdin: `${id}:stdin`, stdout: `${id}:stdout`, stderr: `${id}:stderr` }
}

export interface BareWorkerRelayOptions {
  readonly origin: string
  readonly worker: FailableBareWorker
  readonly ports: BareWorkerPorts
  readonly registry: PortRegistry<RegisteredBareWorker>
  readonly readWindowBytes: number
  readonly writeWindowBytes: number
}

export interface BareWorkerRelay {
  /** Stops every pump and sink, tells the page why when `code` is given, and releases the registry slot and the ports. Idempotent. */
  readonly stop: (code?: OrivonErrorCode) => void
}

export function createBareWorkerRelay (options: BareWorkerRelayOptions): BareWorkerRelay {
  const { origin, worker, ports, registry, readWindowBytes, writeWindowBytes } = options
  const tags = tagsOf(worker.id)

  const sendOn = (port: PortLike) => (message: Parameters<PortLike['postMessage']>[0]): void => {
    try {
      port.postMessage(message)
    } catch (caught) {
      console.error('[broker] posting to a worker\'s port failed', caught)
    }
  }

  let exited = false
  const reads = { ipc: false, stdout: false, stderr: false }
  /** The process has gone and the page has been handed every byte it left: nothing remains to carry, so release the handle. */
  function releaseWhenDone (): void {
    if (!exited || !reads.ipc || !reads.stdout || !reads.stderr) return
    worker.close().catch((error: unknown) => { console.error('[broker] releasing a finished worker failed', error) })
  }

  function pumpOf (stream: 'ipc' | 'stdout' | 'stderr', readable: ReadableStream<Uint8Array>): PortPump {
    return createPortPump({
      handleId: tags[stream],
      readable,
      send: sendOn(ports[stream]),
      initialCredit: readWindowBytes,
      mapError: mapSocketError,
      // A pipe that dies under the worker releases nothing on its own, as a socket's does not.
      onStreamFailed: (code, error) => { failWorker(code, error) },
      onStreamEnded: () => { reads[stream] = true; releaseWhenDone() }
    })
  }

  function sinkOf (stream: 'ipc' | 'stdin', writable: WritableStream<Uint8Array>): PortSink {
    // No `onSinkFailed`: a write that fails because the worker closed its end is that direction's own end, which the page
    // is told on the port, and the worker's exit is what releases the handle. `onAbort` is the page discarding the IPC
    // connection (and only that: `stdin` has no `abort` of its own to reach the handle with).
    return createPortSink({
      handleId: tags[stream],
      writable,
      send: sendOn(ports[stream]),
      windowBytes: writeWindowBytes,
      mapError: mapSocketError,
      onAbort: () => { if (stream === 'ipc') worker.abort() }
    })
  }

  function failWorker (code: OrivonErrorCode, error: unknown): void {
    try {
      worker.fail(code, errnoOf(error))
    } catch (caught) {
      console.error('[broker] failing a worker handle threw', caught)
    }
  }

  const pumps = { ipc: pumpOf('ipc', worker.readable), stdout: pumpOf('stdout', worker.stdout), stderr: pumpOf('stderr', worker.stderr) }
  const sinks = { ipc: sinkOf('ipc', worker.writable), stdin: sinkOf('stdin', worker.stdin) }

  registry.register(origin, worker.id, {
    close: async () => { await worker.close() },
    kill: async (signal) => await worker.kill(signal),
    awaitExit: async (waitMs) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      const none = new Promise<undefined>((resolve) => { timer = setTimeout(() => { resolve(undefined) }, waitMs) })
      try {
        return await Promise.race([worker.exited, none])
      } finally {
        clearTimeout(timer)
      }
    }
  })

  /** A write that arrives after the process has gone is answered `closed`, which is what the page's table promises. */
  function routeFrom (stream: 'ipc' | 'stdin' | 'stdout' | 'stderr', raw: unknown): void {
    const message = parseRendererToBrokerMessage(raw)
    if (message === undefined) return
    const sink = stream === 'ipc' || stream === 'stdin' ? sinks[stream] : undefined
    const pump = stream === 'ipc' || stream === 'stdout' || stream === 'stderr' ? pumps[stream] : undefined
    switch (message.kind) {
      case 'credit': pump?.handleCredit(message); break
      case 'write':
        if (exited && sink !== undefined) sendOn(ports[stream])({ kind: 'write-failed', handleId: tags[stream], code: 'closed' })
        else sink?.handleWrite(message)
        break
      case 'write-end': sink?.handleEnd(message); break
      case 'write-abort': sink?.handleAbort(message); break
    }
  }
  for (const stream of ['ipc', 'stdin', 'stdout', 'stderr'] as const) ports[stream].onMessage((raw) => { routeFrom(stream, raw) })

  let released = false
  function stop (code?: OrivonErrorCode): void {
    if (released) return
    released = true
    for (const pump of Object.values(pumps)) pump.stop(code)
    for (const sink of Object.values(sinks)) sink.stop(code)
    // `stdin` has no read side to end with a code, so the page is told on its own port why the writes stop.
    if (code !== undefined) sendOn(ports.stdin)({ kind: 'end', handleId: tags.stdin, code })
    registry.remove(origin, worker.id)
    for (const port of Object.values(ports)) port.close()
  }

  // The page closing or navigating away closes its ports: the handle is released, which is the stop sequence, so no worker
  // outlives the page that holds it.
  for (const port of Object.values(ports)) {
    port.onClose(() => {
      stop()
      worker.close().catch((error: unknown) => { console.error('[broker] releasing a worker after its page left failed', error) })
    })
  }

  // Teardown ahead of `closed`, but only for a reason that does not flush: a stop that is a close leaves the streams to
  // end through the process's own exit, so nothing the worker wrote last is dropped.
  worker.onUnlink((reason, code) => {
    if (reason === 'closed' || reason === 'sessionEnded') return
    stop(code)
  })

  worker.exited.then(() => {
    exited = true
    releaseWhenDone()
  }).catch((error: unknown) => { console.error('[broker] noticing a worker\'s exit failed', error) })

  worker.closed.then(
    () => { stop() },
    (error: unknown) => { stop(isOrivonErrorLike(error) ? error.code : 'internal') }
  ).catch((error: unknown) => {
    console.error('[broker] releasing a worker failed after it closed', error)
  })

  return { stop }
}
