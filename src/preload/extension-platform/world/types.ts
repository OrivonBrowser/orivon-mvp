// What the platform's own page-side scripts find on `globalThis.__crx`, besides what Orivon's namespaces use (`Crx`).
import type { Crx } from '../../extension-apis/crx.js'

export type AnyFunction = (...args: any[]) => unknown

export interface PlatformCrx extends Crx {
  /** A call that never rejects: a failure is logged and answers `undefined`. */
  readonly loose: (name: string) => AnyFunction
  /** A member that does nothing and answers `answer`. */
  readonly inert: (name: string, answer: unknown) => AnyFunction
  /** Runs `run` while `chrome.runtime.lastError` carries `message`, then puts it back. */
  readonly withLastError: (message: string, run: () => void) => void
  /** Compiles a `webNavigation` filter; throws on one it cannot read. */
  urlFilter?: (filters: unknown) => (url: unknown) => boolean
}
