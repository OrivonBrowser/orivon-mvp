// The first installer of `window.orivon` (./main-world-install.ts has the order): it makes the slot the others fill, and
// puts the error helpers there. SERIALISED into the main world, so nothing outside its own body exists at run time.

import type { OrivonErrorCode } from '../../contracts/errors.js'
import type { OrivonLimits, SurfaceBuilders } from './main-world-bridges.js'

export function installSurfaceErrors (
  _limits: OrivonLimits,
  target: object = typeof window === 'undefined' ? {} : window
): void {
  'strict in the page'
  /** Builds a REAL `Error`, unlike ../orivon-error.ts's isolated-world twin -- see README.md's Design notes for why, and why this file cannot import that one either way. */
  function toOrivonError (
    code: OrivonErrorCode,
    options: { message?: string, platformCode?: string } = {}
  ): Error & { code: OrivonErrorCode, platformCode?: string } {
    const { message = `orivon: ${code}`, platformCode } = options
    const error = new Error(message) as Error & { code: OrivonErrorCode, platformCode?: string }
    error.name = 'OrivonError'
    error.code = code
    if (platformCode !== undefined) error.platformCode = platformCode
    return error
  }
  /** The real `Error` a bridge rejection stands for (README.md's Design notes) -- one that does not look like one of ours (no string `.message`/`.code`) is returned unchanged. */
  function revived (error: unknown): unknown {
    if (typeof error !== 'object' || error === null) return error
    const candidate = error as { name?: unknown, message?: unknown, code?: unknown, platformCode?: unknown, handleId?: unknown }
    if (typeof candidate.message !== 'string' || typeof candidate.code !== 'string') return error
    const real = new Error(candidate.message) as Error & { code: string, platformCode?: string, handleId?: string }
    real.name = typeof candidate.name === 'string' ? candidate.name : 'OrivonError'
    real.code = candidate.code
    if (typeof candidate.platformCode === 'string') real.platformCode = candidate.platformCode
    if (typeof candidate.handleId === 'string') real.handleId = candidate.handleId
    return real
  }
  /** Rethrows a bridge rejection as `revived` makes it. */
  async function callRevived<T> (promise: Promise<T>): Promise<T> {
    try {
      return await promise
    } catch (error) {
      throw revived(error)
    }
  }
  /** A page-facing `closed`: revived, and marked handled so an abrupt close the page never listens for raises no `unhandledrejection` -- a page that does listen still sees the rejection. */
  function pageClosed (closed: Promise<void>): Promise<void> {
    const revived = callRevived(closed)
    revived.catch(() => {})
    return revived
  }

  // A slot of this installer's own making, replacing anything an earlier script put there: a builder found in one is never
  // used. A property that cannot be replaced fails the installation.
  const builders = Object.create(null) as SurfaceBuilders
  builders.toOrivonError = toOrivonError
  builders.revived = revived
  builders.callRevived = callRevived
  builders.pageClosed = pageClosed
  if (!Reflect.defineProperty(target, Symbol.for('orivon.surface-builders'), { value: builders, writable: false, configurable: true, enumerable: false })) {
    throw new Error('orivon: the builder slot is taken')
  }
}
