import { EventEmitter } from 'node:events'
import { vi } from 'vitest'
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
  readonly calls: { artifact: number, proxy: number }
  readonly portsTaken: number[]
  readonly clock: { now: number }
}

export function harness (options?: () => Readonly<Record<string, string>>, removed?: string[], extra: Partial<ControllerDeps> = {}): Harness {
  const nodes: FakeNode[] = []
  const sleeps: Harness['sleeps'] = []
  const timers: Harness['timers'] = []
  const state = { artifact: { ok: true, directory: '/artifact' } as ArtifactStatus, proxy: false as boolean | 'throws', disabled: undefined as string | undefined }
  const calls = { artifact: 0, proxy: 0 }
  const portsTaken: number[] = []
  const clock = { now: 1_000_000 }
  const deps: ControllerDeps = {
    kind: SWARM_NODE_IDENTITY,
    fork: () => { const node = new FakeNode(); nodes.push(node); return node },
    artifact: async () => { calls.artifact += 1; return state.artifact },
    files: [],
    apiPortTaken: () => { portsTaken.push(24_242) },
    now: () => clock.now,
    proxyConfigured: async () => { calls.proxy += 1; if (state.proxy === 'throws') throw new Error('no answer'); return state.proxy },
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
  return Object.defineProperties({ controller, nodes, sleeps, timers, calls, portsTaken, clock } as unknown as Harness, {
    artifact: { get: () => state.artifact, set: (value: ArtifactStatus) => { state.artifact = value } },
    proxy: { get: () => state.proxy, set: (value: boolean | 'throws') => { state.proxy = value } },
    disabled: { get: () => state.disabled, set: (value: string | undefined) => { state.disabled = value } }
  })
}

export const settle = async (): Promise<void> => { await new Promise((resolve) => setImmediate(resolve)) }

/** Time passes for the fake timers and for the clock the controller reads. */
export async function tick (h: Harness, ms: number): Promise<void> {
  h.clock.now += ms
  await vi.advanceTimersByTimeAsync(ms)
}
