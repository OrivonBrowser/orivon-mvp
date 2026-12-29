// A page's window with `LanguageModel` installed over a core that talks to a browser stand-in (./language-model-support.ts).
import { createLanguageModelCore } from '../language-model-core.js'
import type { CoreEnv } from '../language-model-core.js'
import { installLanguageModel } from '../language-model.js'
import type { LanguageModelCore } from '../language-model-wire.js'
import { world } from './language-model-support.js'
import type { World } from './language-model-support.js'

export const SLOT = Symbol.for('orivon.internal-net')

export interface Session extends EventTarget {
  prompt: (input?: unknown, options?: unknown) => Promise<string>
  promptStreaming: (input?: unknown, options?: unknown) => ReadableStream<string>
  append: (input?: unknown, options?: unknown) => Promise<void>
  measureInputUsage: (input?: unknown, options?: unknown) => Promise<number>
  clone: (options?: unknown) => Promise<Session>
  destroy: () => void
  readonly inputUsage: number
  readonly inputQuota: number
  readonly contextUsage: number
  readonly contextWindow: number
  oncontextoverflow: ((event: Event) => void) | null
}
export type LanguageModelClass = {
  create: (options?: unknown) => Promise<Session>
  availability: (options?: unknown) => Promise<string>
  new (...args: unknown[]): Session
}

export interface Page {
  readonly target: Record<string | symbol, unknown>
  readonly LanguageModel: LanguageModelClass
  readonly w: World
  /** What the page-facing half was handed: the core, to compare against what the page can reach. */
  readonly core: LanguageModelCore
}

export function pageWith (options: { callerIsPage?: (exclude: unknown) => boolean, slot?: boolean, wrap?: (core: LanguageModelCore) => LanguageModelCore, w?: World } = {}): Page {
  const w = options.w ?? world({ held: true })
  const target: Record<string | symbol, unknown> = { DOMException, EventTarget, Event, ReadableStream, Blob }
  if (options.slot !== false) target[SLOT] = Object.freeze({ callerIsPage: options.callerIsPage ?? (() => true) })
  const core = options.wrap?.(w.core) ?? w.core
  installLanguageModel(core, target)
  return { target, LanguageModel: target['LanguageModel'] as LanguageModelClass, w, core }
}

export type { CoreEnv }
export { createLanguageModelCore }
