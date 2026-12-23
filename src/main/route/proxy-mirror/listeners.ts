// Who follows the mirror, called one after another: one that throws is skipped, and the mirror goes on. Pure.

export interface Listeners<A extends readonly unknown[]> {
  /** Returns the call that removes it. */
  readonly add: (listener: (...args: A) => void) => () => void
  readonly tell: (...args: A) => void
}

export function createListeners<A extends readonly unknown[]> (): Listeners<A> {
  const all = new Set<(...args: A) => void>()
  return {
    add: (listener) => {
      all.add(listener)
      return () => { all.delete(listener) }
    },
    tell: (...args) => {
      for (const listener of [...all]) {
        try {
          listener(...args)
        } catch (error) {
          console.error('[route] a listener of the system proxy mirror failed:', error instanceof Error ? error.message : 'unexpected error')
        }
      }
    }
  }
}
