// What a secure dial trusts beside the runtime's list: the roots this computer's own store adds, as a page's `fetch` does. A program that inspects HTTPS answers with a
// certificate only that store vouches for. They count only where the capability file says the peer is on the internet (`SecureDialTarget.computerRoots`): a server of the
// person's own network that only this computer trusts stays refused under a grant that names no such address. DESIGN.md says why.

import type { SecureContext } from 'node:tls'
import { systemRoots } from '../../protocols/system-roots.js'
import type { SystemRoots } from '../../protocols/system-roots.js'
import type { SecureDialOptions, SecureDialTarget } from '../secure-dial-contracts.js'
import { runtimeRoots } from './tls-anchor.js'

export type ComputerRoots = Pick<SystemRoots, 'context' | 'extra'>

/** `context` for a dial with no credentials of its own, `ca` for one whose context is built from them; neither when the runtime's list is all that counts. */
export interface ComputerTrust {
  readonly context?: SecureContext
  readonly ca?: string[]
}

const NOTHING_MORE: ComputerTrust = {}

export async function computerTrust (target: SecureDialTarget, options: SecureDialOptions, roots: ComputerRoots = systemRoots): Promise<ComputerTrust> {
  if (target.computerRoots !== true || target.runtimeRootsOnly === true || options.ca !== undefined) return NOTHING_MORE
  if (options.cert === undefined && options.key === undefined && options.pfx === undefined) {
    // One context for every such dial: building one reads every root again.
    const context = await roots.context()
    return context === undefined ? NOTHING_MORE : { context }
  }
  const extra = await roots.extra()
  return extra.length === 0 ? NOTHING_MORE : { ca: [...runtimeRoots(), ...extra] }
}
