// A component's host document: provides each code the component answers by handing every call to the component's Worker. The Worker
// is made at the first call, not at launch, and everything of it stays in this isolated world; the page has no way to reach it.
import type { OrivonUse } from '../contracts/standards.js'
import { superviseBackground } from '../integrations/background-run.js'
import type { ComponentLaunch } from '../main/integration-host/component-launch.js'
import { createComponentForgetting } from './component-forgetting.js'
import { createComponentHost } from '@orivon/shim/worker/integration-component-host.js'
import type { ComponentHost, ComponentWorker, ProvidedCallContext } from '@orivon/shim/worker/integration-component-host.js'
import { createNetSession } from '@orivon/shim/worker/integration-component-net.js'
import type { ComponentNetBridge } from '@orivon/shim/worker/integration-component-net.js'
import { createChildWorker } from '@orivon/shim/worker/launch.js'
import type { HostRuntime } from './integration-host-surface.js'
import { installHostApi } from './integration-host-world.js'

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

/** A function of a provided code, as the page's `provide` takes it. */
type ProvidedFunction = (context: ProvidedCallContext, ...args: unknown[]) => Promise<unknown>

/** What a component's document holds of its codes: the host that owns the Worker and the function each name is answered by. */
export interface ProvidedComponent {
  readonly host: ComponentHost
  readonly implementations: ReadonlyMap<string, Readonly<Record<string, ProvidedFunction>>>
  /** `orivon.use` on the integration's own behalf. */
  readonly use: OrivonUse
}

/**
 * Provides every code of `launch` on `runtime`, and returns the host that owns the component's Worker. The surface is made by the
 * installer a page host gets in its main world, on an object only this isolated world holds: the dispatching, the context a
 * function is handed and the code a failure carries are the same in both. With the Background execution switch on, it also starts the
 * component's background instance and starts it again each time it ends. With `network`, a Worker started while the browser says the
 * integration holds its network is given sockets, and no other is. The stamps the browser retires (`onForget`) are told to the component through its `forgetting` and `clearing` exports, and the browser
 * stops owing them only once the component has returned (`component-forgetting.ts`).
 */
export function provideComponent (runtime: Pick<HostRuntime, 'bridge' | 'backgroundEnded'>, launch: ComponentLaunch, createWorker: () => ComponentWorker = defaultWorker, network?: ComponentNetwork): ProvidedComponent {
  const held: { orivonIntegration?: unknown } = {}
  installHostApi(runtime.bridge, held)
  const surface = held.orivonIntegration as { provide: (code: string, implementation: object) => void, use: unknown, unavailable: (words: unknown) => Error }
  const use = surface.use as OrivonUse
  const host = createComponentHost({ createWorker, start: { glue: launch.glue, base: launch.base, ...(launch.libraries === undefined ? {} : { libraries: launch.libraries }) }, use, ...(launch.offline === true ? { offline: true } : {}), ...(network === undefined ? {} : { egress: network.holds, net: () => createNetSession(network.bridge) }) })
  const forgetting = createComponentForgetting(host, (line) => { console.warn(line) })
  // The component host ends each erasure itself (`ERASE_MS`), so the browser waits for the handler for as long as the batches of a Clear take one after the other, never for the 60 s a page's handler is given from each message's arrival.
  runtime.bridge.onForget(forgetting.hear, { unbounded: true })
  const implementations = new Map<string, Record<string, ProvidedFunction>>()
  for (const [code, names] of Object.entries(launch.codes)) {
    const implementation: Record<string, ProvidedFunction> = Object.fromEntries(names.map((name) => [name, async (context: ProvidedCallContext, ...args: unknown[]) => {
      forgetting.handed(context)
      try {
        return await host.call(code, name, args, context)
      } catch (error) {
        // The words a component gave for a call that ended `unavailable` leave as the surface's own `unavailable` does: the error is the one this surface made, so the browser reads them as the integration's.
        const words = typeof error === 'object' && error !== null ? (error as { words?: unknown }).words : undefined
        throw typeof words === 'string' ? surface.unavailable(words) : error
      }
    }]))
    implementations.set(code, implementation)
    surface.provide(code, implementation)
  }
  // Only a host the person allowed to run in the background starts the second instance, and the browser hears of each ending it chooses.
  if (launch.background) superviseBackground({ instance: host.background, ended: runtime.backgroundEnded })
  return { host, implementations, use }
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
export function installProvidedCallSeam (component: Pick<ProvidedComponent, 'implementations' | 'use'>): void {
  if (!SEAM_ENABLED) return
  globalThis.__orivonDevComponent = {
    workers: () => workersStarted,
    call: async (code, fn, args, deadlineMs, answers = {}) => {
      const implementation = component.implementations.get(code)?.[fn]
      if (typeof implementation !== 'function') return { ok: false, code: 'unavailable', message: `${code} ${fn} is not provided` }
      const use = (async (asked: string) => answers[asked] === undefined ? await component.use(asked as never) : Object.fromEntries(Object.entries(answers[asked]).map(([name, value]) => [name, async () => value]))) as unknown as OrivonUse
      // A call from outside the page serves no page load, so what it says of itself goes nowhere.
      const context: ProvidedCallContext = { depth: 1, deadlineAt: Date.now() + deadlineMs, signal: new AbortController().signal, use, progress: () => {} }
      try {
        return { ok: true, value: await (implementation as (...rest: unknown[]) => Promise<unknown>)(context, ...args) }
      } catch (error) {
        return { ok: false, code: (error as { code?: unknown }).code, message: String((error as Error).message) }
      }
    }
  }
}
