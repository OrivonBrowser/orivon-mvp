// What a change of the load order's row for the IPFS node does to the node and to the verifier host: it makes the node's controller read its switch again, stops the node (a held node starts again at once) and
// puts the host to sleep so that its next start builds its config afresh. The host, the node and what a view says stay with the subsystem; this holds only the rules. No `electron` import: the controls come in.

import type { LocalNodeSubsystem } from './local-node-subsystem.js'

/** What changed about the IPFS node: `source` is the load order's row for the node flipping to or from Off. The node's own settings are the package's, which the node's page applies. */
export type IpfsSetting = 'source'

export interface IpfsSettingChangesDeps {
  readonly ipfsNode: Pick<LocalNodeSubsystem, 'reconsider' | 'recycle'>
  /** Puts the host to sleep, so that its next request rebuilds its config. */
  readonly idleHost: () => void
  /** Whatever a view says may have changed. */
  readonly changed: () => void
}

/**
 * The person changed where IPFS is read from: applied at once. The source decides the host's config, so the host sleeps and its next request rebuilds it, and the node's controller reads its switch
 * again: a node that must not run is stopped and says why, as the Swarm node does. Even a node held for what it publishes stops, and starts again with the new arguments.
 */
export function createIpfsSettingChanges (deps: IpfsSettingChangesDeps): (setting: IpfsSetting) => void {
  return () => {
    deps.ipfsNode.reconsider()
    deps.ipfsNode.recycle()
    deps.idleHost()
    deps.changed()
  }
}
