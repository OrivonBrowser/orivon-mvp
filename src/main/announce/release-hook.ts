// How Delete lets go of the copies a pinning service holds, without importing the service: the IPFS package (src/packages/ipfs/) fills the hook once, when the
// standards are installed. Before that, and in a unit test, no service is set and there is nothing to let go of.

import type { KeptByOthers } from './pin-port.js'

let release: (cids: readonly string[], others: KeptByOthers) => Promise<string | undefined> = async () => undefined

export function setServiceRelease (next: typeof release): void {
  release = next
}

/**
 * Asks the person's pinning service to let go of these folders, except those `others` says another site still keeps or announces: undefined when it has, or when
 * there is none to ask; else why it may still hold a copy. Never rejects.
 */
export async function releaseAtService (cids: readonly string[], others: KeptByOthers): Promise<string | undefined> {
  try {
    return await release(cids, others)
  } catch {
    return 'the pinning service may still hold a copy: it could not be asked'
  }
}
