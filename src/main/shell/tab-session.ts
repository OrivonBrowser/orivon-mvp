// The Electron session an address runs in when a tab opens it, made ready as a tab's view is: shared by `makeTabView`'s own steps and `orivon.fetch`, so
// a change in which session an address gets reaches both. Tied to Electron through `session`.
import { session } from 'electron'
import type { Session } from 'electron'
import type { TabTunnelChoice } from '../route/tab-tunnel.js'
import { partitionForTab, prepareTabPartition } from './tab-partition.js'

/**
 * The session `target` runs in for a tab with `choice` (`partitionForTab`), ready to use (`prepareTabPartition`). `wake` is true for a view about to be built, false
 * for a request made with no view. An address of no session of its own gets the default session.
 */
export function tabSessionFor (target: string, choice: TabTunnelChoice | undefined, wake: boolean): Session {
  const partition = partitionForTab(target, choice)
  prepareTabPartition(partition, wake)
  return partition === undefined ? session.defaultSession : session.fromPartition(partition)
}
