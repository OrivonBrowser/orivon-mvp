// What a choice of the person about the local nodes does to the nodes and to the verifier host: which stop (a held node starts again at once),
// which put the host to sleep so that its next start builds its config afresh, and which only tell a running host. The host, the nodes and
// what a view says stay with the subsystem; this holds only the rules. No `electron` import: the controls come in.

import type { ToHost } from '../../protocols/verifier-host/protocol.js'
import type { LocalNodeSubsystem } from './local-node-subsystem.js'

/** What changed about the IPFS node: `source` is the load order's row for the node flipping to or from Off, the rest are settings. */
export type IpfsSetting = 'source' | 'lookupService' | 'relay' | 'announce' | 'port' | 'names'

export interface NodeSettingChangesDeps {
  /** Every local node the host may ask for. */
  readonly nodes: ReadonlyMap<string, Pick<LocalNodeSubsystem, 'recycle'>>
  readonly ipfsNode: Pick<LocalNodeSubsystem, 'reconsider' | 'recycle'>
  readonly swarmNode: Pick<LocalNodeSubsystem, 'reconsider'>
  /** Puts the host to sleep, so that its next request rebuilds its config. */
  readonly idleHost: () => void
  /** Tells the running host; says nothing when none runs. */
  readonly send: (message: ToHost) => void
  /** Whatever a view says may have changed. */
  readonly changed: () => void
  /** Whether a name service may be asked for an IPNS record, and whether the names pages read are kept findable: read at each change. */
  readonly lookupService: () => boolean
  readonly keepReadNames: () => boolean
  /** Whether the person keeps published sites announced, which decides whether the names sites keep are put again. */
  readonly keepAnnounced: () => boolean
}

export function createNodeSettingChanges (deps: NodeSettingChangesDeps) {
  return {
    /**
     * The browser-wide tunnel setting changed: the host's direct routes and its fetch are decided when it starts (whether a proxy
     * applies is read once, and the front it signs in to is part of its config), so it sleeps and its next request rebuilds them.
     * The local nodes stop with it. Also called when "Use tunnel to run network nodes" flips: they start on the other path.
     */
    tunnelDefaultChanged: (): void => {
      deps.idleHost()
      // Also when the host was not running: a node started for an earlier ask keeps dialling until it is stopped, and a held node too: it starts again on the other path.
      for (const node of deps.nodes.values()) node.recycle()
      deps.changed()
    },

    /**
     * The person changed an IPFS setting: applied at once. The source decides the host's config, so the host sleeps and its next
     * request rebuilds it. The others only decide the node's arguments, so only the node stops (a held one starts again at once),
     * and a running host is told whether a name service may be asked for an IPNS record. `names` is the host's alone (which IPNS names it keeps findable): the node is not stopped for it.
     */
    ipfsSettingsChanged: (setting: IpfsSetting): void => {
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
    },

    /**
     * The person switched the Swarm node on or off: applied at once. The node's controller reads its switch again (a node that
     * must not run is stopped and says why), and the host sleeps, so nothing it mounted from Swarm outlives a switch-off and its
     * next start asks the node again.
     */
    swarmSettingChanged: (): void => {
      deps.swarmNode.reconsider()
      deps.idleHost()
      deps.changed()
    }
  }
}
