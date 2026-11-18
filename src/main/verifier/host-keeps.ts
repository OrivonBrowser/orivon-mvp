// What the verifier host reports that main keeps for it: a newer checkpoint its light client verified, the IPNS sequence and the Swarm feed
// index it followed, the scheme a name was last found under, and how many IPNS names it keeps findable for pages. Apart from verifier-subsystem.ts, which stays under its line limit.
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

/** How many IPNS names the host last said it keeps findable; a host that has gone says nothing, so the view shows none for it. */
let keptNames = 0
export const keptNamesCount = (): number => keptNames

export function hostKeeps (deps: HostKeepsDeps): Pick<SupervisorEvents, 'checkpoint' | 'ipnsSequence' | 'swarmFeedIndex' | 'nameScheme' | 'namesKept'> {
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
    namesKept: (count) => {
      if (count === keptNames) return
      keptNames = count
      deps.changed()
    },
    nameScheme: (name, scheme) => { if (deps.store().recordNameScheme(name, scheme)) announceNameSchemeChange() }
  }
}
