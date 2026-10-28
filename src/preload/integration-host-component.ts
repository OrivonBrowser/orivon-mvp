// A component's host document: provides each code the component answers by handing every call to the component's Worker. The Worker
// is made at the first call, not at launch, and everything of it stays in this isolated world; the page has no way to reach it.
import type { OrivonUse } from '../contracts/standards.js'
import type { ComponentLaunch } from '../main/integration-host/component-launch.js'
import { createComponentHost } from '../shim/worker/integration-component-host.js'
import type { ComponentHost, ComponentWorker, ProvidedCallContext } from '../shim/worker/integration-component-host.js'
import { createNetSession } from '../shim/worker/integration-component-net.js'
import type { ComponentNetBridge } from '../shim/worker/integration-component-net.js'
import { createChildWorker } from '../shim/worker/launch.js'
import type { HostRuntime } from './integration-host-surface.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

let workersStarted = 0

const defaultWorker = (): ComponentWorker => {
  workersStarted += 1
  return createChildWorker('integration-component') as unknown as ComponentWorker
}

/** What a component of a type that reaches the network is given: the browser's sockets for its integration, and the question of whether it holds them now. */
export interface ComponentNetwork {
  readonly bridge: ComponentNetBridge
  /** Asked of the browser at each Worker start. */
  readonly holds: () => Promise<boolean>
}

/**
 * Provides every code of `launch` on `runtime`, and returns the host that owns the component's Worker. With `network`, a Worker
 * started while the browser says the integration holds its network is given sockets, and no other is.
 */
export function provideComponent (runtime: Pick<HostRuntime, 'surface'>, launch: ComponentLaunch, createWorker: () => ComponentWorker = defaultWorker, network?: ComponentNetwork): ComponentHost {
  const host = createComponentHost({
    createWorker,
    start: { glue: launch.glue, base: launch.base },
    use: runtime.surface.use as unknown as OrivonUse,
    ...(network === undefined ? {} : { egress: network.holds, net: () => createNetSession(network.bridge) })
  })
  for (const [code, names] of Object.entries(launch.codes)) {
    const implementation = Object.fromEntries(names.map((name) => [name, async (context: ProvidedCallContext, ...args: unknown[]) => await host.call(code, name, args, context)]))
    runtime.surface.provide(code, implementation)
  }
  return host
}

declare global {
  // Undefined except in the isolated world of a component's host in a test build.
  var __orivonDevComponent: { call: (code: string, fn: string, args: unknown[], deadlineMs: number, answers?: Record<string, Record<string, unknown>>) => Promise<unknown>, workers: () => number } | undefined
}

/**
 * Test builds only: lets main call a function this document provided, as the browser's channel does, from outside the page. It sits
 * in the isolated world's globals, which the page cannot read, and is reached through `executeJavaScriptInIsolatedWorld`.
 * `answers` stands in for the codes the call may ask for through `use`: each function of a code answers its fixed value.
 */
export function installProvidedCallSeam (runtime: Pick<HostRuntime, 'provided' | 'surface'>): void {
  if (!SEAM_ENABLED) return
  globalThis.__orivonDevComponent = {
    workers: () => workersStarted,
    call: async (code, fn, args, deadlineMs, answers = {}) => {
      const implementation = runtime.provided().get(code)?.[fn]
      if (typeof implementation !== 'function') return { ok: false, code: 'unavailable', message: `${code} ${fn} is not provided` }
      const use = (async (asked: string) => answers[asked] === undefined ? await runtime.surface.use(asked) : Object.fromEntries(Object.entries(answers[asked]).map(([name, value]) => [name, async () => value]))) as unknown as OrivonUse
      const context: ProvidedCallContext = { depth: 1, deadlineAt: Date.now() + deadlineMs, signal: new AbortController().signal, use }
      try {
        return { ok: true, value: await (implementation as (...rest: unknown[]) => Promise<unknown>)(context, ...args) }
      } catch (error) {
        return { ok: false, code: (error as { code?: unknown }).code, message: String((error as Error).message) }
      }
    }
  }
}
