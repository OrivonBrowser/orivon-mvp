// Releasing what was made for a handle the table then refused to register.

import type { DestroyResource, HandleTableFault } from './handle-contracts.js'

/**
 * Releases a resource whose registration was refused. Never throws over the
 * error that caused the refusal -- that error is the one the caller needs.
 *
 * 'failed', not 'closed': the handle never existed, so there is no wire
 * effect to produce. Only the descriptor needs freeing.
 */
export function releaseUnregistered (origin: string, destroy: DestroyResource, onFault: (fault: HandleTableFault) => void): void {
  try {
    const result = destroy('failed')
    if (result instanceof Promise) {
      void result.catch((error: unknown) => { onFault({ origin, handleId: null, error }) })
    }
  } catch (error) {
    onFault({ origin, handleId: null, error })
  }
}
