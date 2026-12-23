// `orivon.bare.run`'s `BareWorker` (provisional) over a worker's four ports. SERIALISED into the main world: it takes what it
// needs from the shared slot (./main-world-errors.ts makes it).

import type { MainWorldBareWorkerBridge, MainWorldSocketBridge, OrivonLimits, SurfaceBuilders } from './main-world-bridges.js'

export function installSurfaceBare (
  _limits: OrivonLimits,
  target: object = typeof window === 'undefined' ? {} : window
): void {
  const builders = (target as Record<symbol, SurfaceBuilders>)[Symbol.for('orivon.surface-builders')] as SurfaceBuilders
  const { callRevived, pageClosed, buildSocket } = builders

  /** Each of the worker's four ports is `buildSocket`'s own stream building, the half of each that is never used simply idle; `closed`, `kill` and `exit` are the isolated world's own. */
  function buildBareWorker (w: MainWorldBareWorkerBridge): unknown {
    const streams = (s: MainWorldSocketBridge): { readable: ReadableStream<Uint8Array>, writable: WritableStream<Uint8Array> } => buildSocket(s) as { readable: ReadableStream<Uint8Array>, writable: WritableStream<Uint8Array> }
    const ipc = streams(w.ipc)
    return Object.freeze({
      id: w.id,
      readable: ipc.readable,
      writable: ipc.writable,
      stdin: streams(w.stdin).writable,
      stdout: streams(w.stdout).readable,
      stderr: streams(w.stderr).readable,
      closed: pageClosed(w.closed),
      close: async () => { await callRevived(w.close()) },
      kill: async (signal?: string) => await callRevived(w.kill(signal)),
      exit: async () => await callRevived(w.exit())
    })
  }

  builders.buildBareWorker = buildBareWorker
}
