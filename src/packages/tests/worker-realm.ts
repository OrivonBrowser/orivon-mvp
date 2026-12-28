// Runs a package's script as the browser runs a `worker` declaration: bundled from its source as the build bundles it, then evaluated in a bare realm that holds only what a dedicated
// Worker has once the bootstrap has taken the platform's reach off it. No `window`, no `document`, no storage, no network and no code from a string, so a script or a dependency that asks for one
// fails here. What a call is given is copied into that realm, as a message into a Worker is.
import { webcrypto } from 'node:crypto'
import { createContext, runInContext } from 'node:vm'
import { pageScript } from '../../../scripts/build/bundles/page-script.js'
import type { IntegrationCallContext, IntegrationImplementation } from '../../contracts/index.js'
import { ROOT } from './privilege-scan.js'

/** Bundling a script takes seconds on a machine under load. */
export const BUILD_TIMEOUT_MS = 120_000

export interface WorkerRun {
  /** What the script provided, by code. */
  readonly provided: ReadonlyMap<string, IntegrationImplementation>
  /** A call of `fn` of `code`, as the browser makes it: with a context whose `use` answers `use`, and the arguments copied into the script's realm. */
  readonly call: (code: string, fn: string, use: IntegrationCallContext['use'] | undefined, ...args: unknown[]) => Promise<unknown>
}

/** What a dedicated Worker has of the web platform after the bootstrap's removals. */
const workerGlobals = (): Record<string, unknown> => ({
  console, setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask,
  TextDecoder, URL, URLSearchParams, atob, btoa, AbortController, AbortSignal, Event, EventTarget, MessageChannel, Blob, Headers, Request, Response, ReadableStream, WritableStream, TransformStream, performance, structuredClone,
  crypto: webcrypto, WebAssembly,
  location: new URL('https://shared.integrations.invalid/worker.js'),
  navigator: { userAgent: 'Orivon', language: 'en-US', hardwareConcurrency: 4 }
})

export async function runWorkerScript (source: string): Promise<WorkerRun> {
  const code = await pageScript(ROOT, source, 'orivonPacket')
  const provided = new Map<string, IntegrationImplementation>()
  const realm = createContext(workerGlobals(), { codeGeneration: { strings: false } })
  const own = <T>(expression: string): T => runInContext(expression, realm) as T
  const RealmUint8Array = own<Uint8ArrayConstructor>('Uint8Array')
  const RealmArray = own<ArrayConstructor>('Array')
  const RealmObject = own<ObjectConstructor>('Object')
  const copy = (value: unknown): unknown => {
    if (value instanceof Uint8Array) return new RealmUint8Array(value)
    if (Array.isArray(value)) return RealmArray.from(value.map(copy))
    if (typeof value !== 'object' || value === null || Object.getPrototypeOf(value) !== Object.prototype) return value
    return Object.assign(new RealmObject(), Object.fromEntries(Object.entries(value).map(([key, each]) => [key, copy(each)])))
  }
  const utf8 = new TextEncoder()
  const surface = {
    provide: (name: string, implementation: IntegrationImplementation) => { provided.set(name, implementation) },
    refusal: (reason: string) => new Error(reason),
    unavailable: (words: string) => new Error(words)
  }
  // The encoder gives bytes of the script's own realm, which `instanceof` in a dependency asks for.
  const encoderOf = own<(encode: (text: string) => Uint8Array) => unknown>('(encode) => class TextEncoder { encode (text = "") { return new Uint8Array(encode(String(text))) } }')
  Object.assign(own<Record<string, unknown>>('globalThis'), { self: own('globalThis'), orivonIntegration: surface, TextEncoder: encoderOf((text) => utf8.encode(text)) })
  runInContext(code, realm, { filename: source })

  const overRealm = (use: IntegrationCallContext['use']): IntegrationCallContext['use'] => (async (asked: string, options?: unknown) => {
    const handle = await (use as (...given: unknown[]) => Promise<Record<string, (...given: unknown[]) => Promise<unknown>> | null>)(asked, options)
    return handle === null ? null : Object.fromEntries(Object.entries(handle).map(([name, fn]) => [name, async (...given: unknown[]) => copy(await fn(...given))]))
  }) as unknown as IntegrationCallContext['use']

  return {
    provided,
    call: async (name, fn, use, ...args) => {
      const run = provided.get(name)?.[fn] as ((...given: unknown[]) => unknown) | undefined
      if (run === undefined) throw new Error(`the script provides no ${fn} of ${name}`)
      const context = { depth: 1, deadlineAt: Number.MAX_SAFE_INTEGER, signal: new AbortController().signal, use: use === undefined ? undefined : overRealm(use), progress: () => {}, prove: () => {} }
      return await run(context, ...args.map(copy))
    }
  }
}
