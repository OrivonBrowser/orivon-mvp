// What the verifier host reports that main keeps for it: a newer checkpoint its light client verified, the IPNS sequence and the Swarm feed
// index it followed, and the scheme a name was last found under. Apart from verifier-subsystem.ts, which stays under its line limit.
import { PLAIN_ORIGIN } from '../../protocols/address.js'
import type { NameRouter } from '../../protocols/name-router.js'
import type { SupervisorEvents } from './host-supervisor.js'
import { announceNameSchemeChange } from './name-scheme-events.js'
import type { VerifierStore } from './verifier-store.js'

export interface HostKeepsDeps {
  readonly store: () => VerifierStore
  /** Chooses the checkpoint to start from again, now that a newer one is kept. */
  readonly choose: () => void
  /** What shows the verifier's state draws it again. */
  readonly changed: () => void
}

export function hostKeeps (deps: HostKeepsDeps): Pick<SupervisorEvents, 'checkpoint' | 'ipnsSequence' | 'swarmFeedIndex' | 'nameScheme'> {
  return {
    checkpoint: (root, timestamp) => {
      try {
        deps.store().saveCheckpoint({ root, timestamp }, Math.floor(Date.now() / 1000))
      } catch (error) {
        // A full or read-only profile: the checkpoint is fetched again by a later run.
        console.error('[verifier] could not keep the new checkpoint:', error)
      }
      deps.choose()
      deps.changed()
    },
    ipnsSequence: (key, sequence) => { deps.store().saveIpnsSequence(key, sequence) },
    swarmFeedIndex: (feed, index) => { deps.store().saveSwarmFeedIndex(feed, index) },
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
