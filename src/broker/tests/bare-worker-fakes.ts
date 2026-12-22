// Fakes for `orivon.bare`'s broker tests: a worker process whose five streams a test drives by hand, and a host that
// hands it out or refuses. Not a test file, so vitest does not collect it.

import { Duplex, Readable, Writable } from 'node:stream'
import type { BareExit } from '../../contracts/index.js'
import type { BareCaller, BareHost, BareProcessPort, BareRefusal, BareStopReason } from '../bare-contracts.js'

export const APP = 'https://app.ipns.orivon'

export interface FakeBareProcess extends BareProcessPort {
  /** Bytes the page wrote to the worker, by stream. */
  readonly received: { readonly ipc: Buffer[], readonly stdin: Buffer[] }
  readonly stopCalls: number
  readonly kills: string[]
  /** What the worker sends the page. */
  sendIpc (bytes: string): void
  sendStdout (bytes: string): void
  sendStderr (bytes: string): void
  /** The worker closing its end of the IPC connection. */
  closeIpc (): void
  /** The process ending by itself: every readable ends, and `exited` resolves. */
  exit (exit?: BareExit): void
  /** The host beginning a stop for `reason`. */
  beginStop (reason: BareStopReason): void
}

export function fakeBareProcess (): FakeBareProcess {
  const received = { ipc: [] as Buffer[], stdin: [] as Buffer[] }
  const listeners: Array<(reason: BareStopReason) => void> = []
  let begun: BareStopReason | undefined
  let resolveExit: (exit: BareExit) => void = () => {}
  const exited = new Promise<BareExit>((resolve) => { resolveExit = resolve })
  const kills: string[] = []
  let stopCalls = 0
  let alive = true

  const ipc = new Duplex({
    read () {},
    write (chunk: Buffer, _encoding, callback) { received.ipc.push(Buffer.from(chunk)); callback() },
    final (callback) { callback() }
  })
  const stdin = new Writable({ write (chunk: Buffer, _encoding, callback) { received.stdin.push(Buffer.from(chunk)); callback() } })
  const stdout = new Readable({ read () {} })
  const stderr = new Readable({ read () {} })

  function end (exit: BareExit): void {
    if (!alive) return
    alive = false
    ipc.push(null)
    stdout.push(null)
    stderr.push(null)
    resolveExit(exit)
  }

  return {
    ipc, stdin, stdout, stderr, exited, received,
    get stopCalls () { return stopCalls },
    kills,
    kill (signal) {
      if (!alive) return false
      kills.push(signal ?? 'SIGTERM')
      return true
    },
    async stop () {
      stopCalls += 1
      end({ code: 0, signal: null })
      await exited
    },
    onStopping (listener) {
      listeners.push(listener)
      if (begun !== undefined) listener(begun)
    },
    sendIpc: (bytes) => { ipc.push(Buffer.from(bytes)) },
    sendStdout: (bytes) => { stdout.push(Buffer.from(bytes)) },
    sendStderr: (bytes) => { stderr.push(Buffer.from(bytes)) },
    closeIpc: () => { ipc.push(null) },
    exit: (exit = { code: 0, signal: null }) => { end(exit) },
    beginStop (reason) {
      begun = reason
      for (const listener of listeners) listener(reason)
    }
  }
}

export interface FakeBareHost extends BareHost {
  readonly processes: FakeBareProcess[]
  readonly starts: Array<{ origin: string, entry: string, args: readonly string[], caller: BareCaller | undefined }>
  readonly stops: Array<{ origin: string, reason: BareStopReason }>
  /** The refusal the next `start` and `paths` answer, or undefined to start. */
  refuse: BareRefusal | undefined
}

export function fakeBareHost (): FakeBareHost {
  const host: FakeBareHost = {
    processes: [],
    starts: [],
    stops: [],
    refuse: undefined,
    async start (origin, entry, args, caller) {
      host.starts.push({ origin, entry, args, caller })
      if (host.refuse !== undefined) return host.refuse
      const process = fakeBareProcess()
      host.processes.push(process)
      return process
    },
    async paths () {
      return host.refuse ?? { root: '/data/files', separator: '/' }
    },
    async stop (origin, reason) {
      host.stops.push({ origin, reason })
      await Promise.all(host.processes.map(async (process) => { await process.stop() }))
    }
  }
  return host
}
