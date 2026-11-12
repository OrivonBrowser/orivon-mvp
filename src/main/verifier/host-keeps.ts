// What the verifier host reports that main keeps for it: a newer checkpoint its light client verified, the IPNS sequence and the Swarm feed
// index it followed, and the scheme a name was last found under. Apart from verifier-subsystem.ts, which stays under its line limit.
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
