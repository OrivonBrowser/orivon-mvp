// What the verifier host reports that main keeps for it: the IPNS sequence it followed, the scheme a name was last found under, how many IPNS
// names it keeps findable for pages, and the names sites keep put again. Apart from verifier-subsystem.ts, which stays under its line limit.
import { PLAIN_ORIGIN } from '../../protocols/address.js'
import type { NameRouter } from '../../protocols/name-router.js'
import { keptNames as namesSitesKeep } from '../announce/kept-names-store.js'
import type { SupervisorEvents } from './host-supervisor.js'
import { announceNameSchemeChange } from './name-scheme-events.js'
import type { VerifierStore } from './verifier-store.js'

export interface HostKeepsDeps {
  readonly store: () => VerifierStore
  /** What shows the verifier's state draws it again. */
  readonly changed: () => void
}

/** How many IPNS names the host last said it keeps findable; a host that has gone says nothing, so the view shows none for it. */
let keptNames = 0
export const keptNamesCount = (): number => keptNames

export function hostKeeps (deps: HostKeepsDeps): Pick<SupervisorEvents, 'ipnsSequence' | 'nameScheme' | 'namesKept' | 'namesHeld'> {
  return {
    ipnsSequence: (key, sequence) => { deps.store().saveIpnsSequence(key, sequence) },
    namesKept: (count) => {
      if (count === keptNames) return
      keptNames = count
      deps.changed()
    },
    namesHeld: (held) => { namesSitesKeep.say(held) },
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
