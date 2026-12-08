// What a change of the person's about the IPFS node does to the node and to the verifier host: which stops the node (a held node starts again at once), which puts the host to
// sleep so that its next start builds its config afresh, and which only tell a running host. The host, the node and what a view says stay with the subsystem; this holds only the
// rules. No `electron` import: the controls come in.

import type { ToHost } from '../../protocols/verifier-host/protocol.js'
import type { LocalNodeSubsystem } from './local-node-subsystem.js'

/** What changed about the IPFS node: `source` is the load order's row for the node flipping to or from Off, the rest are settings. */
export type IpfsSetting = 'source' | 'lookupService' | 'relay' | 'announce' | 'port' | 'names'

export interface IpfsSettingChangesDeps {
  readonly ipfsNode: Pick<LocalNodeSubsystem, 'reconsider' | 'recycle'>
  /** Puts the host to sleep, so that its next request rebuilds its config. */
  readonly idleHost: () => void
  /** Tells the running host; says nothing when none runs. */
  readonly send: (message: ToHost) => void
  /** Whatever a view says may have changed. */
  readonly changed: () => void
  /** Whether a name service may be asked for an IPNS record, whether the names pages read are kept findable, and whether published sites stay announced: read at each change. */
  readonly lookupService: () => boolean
  readonly keepReadNames: () => boolean
  readonly keepAnnounced: () => boolean
}

/**
 * The person changed an IPFS setting: applied at once. The source decides the host's config, so the host sleeps and its next request rebuilds it. The others only decide the
 * node's arguments, so only the node stops (a held one starts again at once), and a running host is told whether a name service may be asked for an IPNS record. `names` is the
 * host's alone (which IPNS names it keeps findable): the node is not stopped for it.
 */
export function createIpfsSettingChanges (deps: IpfsSettingChangesDeps): (setting: IpfsSetting) => void {
  return (setting) => {
    if (setting === 'names') { deps.send({ type: 'ipfs-keep-names', on: deps.keepReadNames() }); return }
    // The node's controller reads its switch again: a node that must not run is stopped and says why, as the Swarm node does.
    if (setting === 'source') deps.ipfsNode.reconsider()
    // The host is told before the node starts again, so that the names sites keep are put to it only while announcing is on.
    if (setting === 'announce') deps.send({ type: 'ipfs-site-names', on: deps.keepAnnounced() })
    // Even a node held for what it publishes stops, and starts again with the new arguments.
    deps.ipfsNode.recycle()
    if (setting === 'source') deps.idleHost()
    // A running host asks a name service for an IPNS record only while the lookup service is allowed.
    else if (setting === 'lookupService') deps.send({ type: 'ipfs-lookup', allowed: deps.lookupService() })
    deps.changed()
  }
}
