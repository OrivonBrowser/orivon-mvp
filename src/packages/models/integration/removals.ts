// The removed connections whose sealed key or sign-in could not be deleted. Their ids are kept until it is, so the next start tries again and the person is told until then.
import type { KeyStore } from './key-store.js'
import type { PlanPort } from './plan-port.js'
import type { KeptText } from './storage.js'

/** The name the ids are kept under. */
export const LEFT_NAME = 'keys-left'

export interface Removals {
  /** Deletes what is secret of connection `id`, and keeps the id when that fails. */
  drop: (id: string) => Promise<void>
  /** Tries again each id kept. */
  retry: () => Promise<void>
  /** How many removed connections still have a secret kept. */
  count: () => number
}

export function createRemovals (deps: { readonly kept: KeptText, readonly keys: KeyStore, readonly plan?: PlanPort, readonly listed: (id: string) => boolean }): Removals {
  const { kept, keys } = deps
  function read (): string[] {
    try {
      const parsed = JSON.parse(kept.get(LEFT_NAME) ?? '[]') as unknown
      return Array.isArray(parsed) ? parsed.filter((each): each is string => typeof each === 'string') : []
    } catch {
      return []
    }
  }
  const left = new Set(read())
  function mark (id: string, stays: boolean): void {
    if (stays === left.has(id)) return
    if (stays) left.add(id)
    else left.delete(id)
    try {
      if (left.size === 0) kept.remove(LEFT_NAME)
      else kept.set(LEFT_NAME, JSON.stringify([...left]))
    } catch {
      console.warn('the keys still to be deleted could not be listed on this computer')
    }
  }
  async function drop (id: string): Promise<void> {
    let failed = false
    try { keys.remove(id) } catch { failed = true }
    try { await deps.plan?.forget(id) } catch { failed = true }
    mark(id, failed)
  }
  return {
    drop,
    async retry () {
      // A connection still listed keeps its key.
      for (const id of [...left]) { if (deps.listed(id)) mark(id, false); else await drop(id) }
    },
    count: () => left.size
  }
}
