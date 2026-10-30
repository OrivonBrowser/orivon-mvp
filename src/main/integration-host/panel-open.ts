// Which integrations have a panel of the browser's open on them right now. A host that something is showing is in use, so the pool and the
// lifetime manager never put it to sleep or give its place to another. No Electron.
import type { Principal } from '../../broker/policy/principal.js'

const counts = new Map<Principal, number>()

/** Records a panel open on `principal`'s host; the returned release is idempotent. */
export function holdPanelOpen (principal: Principal): () => void {
  counts.set(principal, (counts.get(principal) ?? 0) + 1)
  let released = false
  return () => {
    if (released) return
    released = true
    const left = (counts.get(principal) ?? 1) - 1
    if (left <= 0) counts.delete(principal)
    else counts.set(principal, left)
  }
}

export function panelOpen (principal: Principal): boolean {
  return counts.has(principal)
}
