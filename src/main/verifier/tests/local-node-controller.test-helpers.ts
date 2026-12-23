// The controller of a local node over fakes: the process, its files, the system's proxy, the timers and the clock. Not
// *.test.ts, so vitest does not collect it as a suite.

import { EventEmitter } from 'node:events'
import type { SystemWay } from '../../../protocols/local-node/protocol.js'
import { SWARM_NODE_IDENTITY } from '../../../protocols/swarm-node/protocol.js'
import type { HostProcess } from '../process-supervisor.js'
import type { ArtifactStatus } from '../local-node-artifact.js'
import { LocalNodeController } from '../local-node-controller.js'
import type { ControllerDeps } from '../local-node-controller.js'

export class FakeNode extends EventEmitter implements HostProcess {
  readonly sent: unknown[] = []
  killed = false
  postMessage (message: unknown): void { this.sent.push(message) }
  kill (): boolean { this.killed = true; return true }
  say (message: unknown): void { this.emit('message', message) }
  exit (code = 0): void { this.emit('exit', code) }
}

export interface Harness {
  readonly controller: LocalNodeController
  readonly nodes: FakeNode[]
  readonly sleeps: Array<{ ms: number, wake: () => void }>
  readonly timers: Array<{ ms: number, run: () => void }>
  artifact: ArtifactStatus
  proxy: boolean | 'throws'
  disabled: string | undefined
  readonly calls: { artifact: number, proxy: number, ways: Array<[string, number]> }
  /** What the system answers about one connection. */
  way: SystemWay
  /** The system's proxy came, went or moved. */
  readonly proxyMoves: () => void
  readonly portsTaken: number[]
  readonly clock: { now: number }
}

export function harness (options?: () => Readonly<Record<string, string>>, removed?: string[], extra: Partial<ControllerDeps> = {}): Harness {
  const nodes: FakeNode[] = []
  const sleeps: Harness['sleeps'] = []
  const timers: Harness['timers'] = []
  const state = { artifact: { ok: true, directory: '/artifact' } as ArtifactStatus, proxy: false as boolean | 'throws', disabled: undefined as string | undefined, way: { kind: 'direct' } as SystemWay }
  const calls: Harness['calls'] = { artifact: 0, proxy: 0, ways: [] }
  let proxyMoved: (() => void) | undefined
  const portsTaken: number[] = []
  const clock = { now: 1_000_000 }
  const deps: ControllerDeps = {
    kind: SWARM_NODE_IDENTITY,
    fork: () => { const node = new FakeNode(); nodes.push(node); return node },
    artifact: async () => { calls.artifact += 1; return state.artifact },
    files: [],
    apiPortTaken: () => { portsTaken.push(24_242) },
    now: () => clock.now,
    proxy: {
      applies: async () => { calls.proxy += 1; if (state.proxy === 'throws') throw new Error('no answer'); return state.proxy },
      wayTo: async (host, port) => { calls.ways.push([host, port]); return state.way },
      onMoved: (listener) => { proxyMoved = listener; return () => { proxyMoved = undefined } }
    },
    disabled: () => state.disabled,
    apiPort: () => 24_242,
    dataDir: () => '/profile/swarm-node',
    componentName: 'swarm-node',
    sleep: async (ms) => await new Promise<void>((wake) => { sleeps.push({ ms, wake }) }),
    setTimer: (run, ms) => { timers.push({ ms, run }) },
    ...(options === undefined ? {} : { options }),
    ...(removed === undefined ? {} : { remove: async (path: string) => { removed.push(path) } }),
    ...extra
  }
  const controller = new LocalNodeController(deps)
  return Object.defineProperties({ controller, nodes, sleeps, timers, calls, portsTaken, clock, proxyMoves: () => { proxyMoved?.() } } as unknown as Harness, {
    way: { get: () => state.way, set: (value: SystemWay) => { state.way = value } },
    artifact: { get: () => state.artifact, set: (value: ArtifactStatus) => { state.artifact = value } },
    proxy: { get: () => state.proxy, set: (value: boolean | 'throws') => { state.proxy = value } },
    disabled: { get: () => state.disabled, set: (value: string | undefined) => { state.disabled = value } }
  })
}

export const settle = async (): Promise<void> => { await new Promise((resolve) => setImmediate(resolve)) }
