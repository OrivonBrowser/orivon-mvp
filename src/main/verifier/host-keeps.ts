// What the verifier host reports that main keeps for it: the IPNS sequence it followed, and the
// scheme a name was last found under. Apart from verifier-subsystem.ts, which stays under its line limit.
import { PLAIN_ORIGIN } from '../../protocols/address.js'
import type { NameRouter } from '../../protocols/name-router.js'
import type { SupervisorEvents } from './host-supervisor.js'
import { announceNameSchemeChange } from './name-scheme-events.js'
import type { VerifierStore } from './verifier-store.js'

export interface HostKeepsDeps {
  readonly store: () => VerifierStore
}

export function hostKeeps (deps: HostKeepsDeps): Pick<SupervisorEvents, 'ipnsSequence' | 'nameScheme'> {
  return {
    ipnsSequence: (key, sequence) => { deps.store().saveIpnsSequence(key, sequence) },
    nameScheme: (name, scheme) => { if (deps.store().recordNameScheme(name, scheme)) announceNameSchemeChange() }
  }
}

/**
 * Keeps a name a front carried to a server of someone else's (an address the chain gave, or the engine) as shown by its own URL: the verifier served none of its page, so no
 * source was tried for it and none names a scheme. Only a change is kept and announced, so the many connections of one page cost a lookup each. Returns how to stop.
 */
export function keepNamesCarriedOutside (router: Pick<NameRouter, 'onRecorded'>, store: () => VerifierStore): () => void {
  return router.onRecorded((host, decision) => {
    if (decision !== 'content' && store().recordNameScheme(host, PLAIN_ORIGIN)) announceNameSchemeChange()
  })
}
