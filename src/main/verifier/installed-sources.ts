// The sources installed integrations brought that load by asking a server, as the verifier's main side holds them: what the host's
// protocols are built from, what every installed row is called, and whether the host was built with the sources there are now.

import type { InstalledRows } from '../../protocols/resolution/load-order.js'
import type { EndpointSource, GatherSource } from '../../protocols/verifier-host/protocol.js'
import type { SchemeRowSource } from '../../protocols/verifier-host/scheme-row-source.js'

export class InstalledSources {
  private endpoints: () => readonly EndpointSource[] = () => []
  private gathering: () => readonly GatherSource[] = () => []
  private named: () => InstalledRows = () => ({})
  private protocolRows: () => readonly SchemeRowSource[] = () => []
  private applied = '[[],[],[]]'
  private lastGather: readonly GatherSource[] = []
  private lastRows: readonly SchemeRowSource[] = []

  /** Until this is called, no integration has brought a source. Each is read again whenever it is needed. */
  configure (read: { readonly endpointSources?: () => readonly EndpointSource[], readonly gatherSources?: () => readonly GatherSource[], readonly protocolRows?: () => readonly SchemeRowSource[], readonly installedRows?: () => InstalledRows }): void {
    if (read.endpointSources !== undefined) this.endpoints = read.endpointSources
    if (read.gatherSources !== undefined) this.gathering = read.gatherSources
    if (read.protocolRows !== undefined) this.protocolRows = read.protocolRows
    if (read.installedRows !== undefined) this.named = read.installedRows
  }

  /** What every installed row is called and loads, for the pages that list the rows. */
  rows = (): InstalledRows => this.named()

  /** The sources a host is being built with, remembered so that `changed` can tell; the sources that run as pages are those `gatherForHost` then gives. */
  forHost = (): readonly EndpointSource[] => {
    const sources = this.endpoints()
    this.lastGather = this.gathering()
    this.lastRows = this.protocolRows()
    this.applied = JSON.stringify([sources, this.lastGather, this.lastRows])
    return sources
  }

  /** The sources that run as pages, as of the last `forHost`. */
  gatherForHost = (): readonly GatherSource[] => this.lastGather

  /** The rows protocols brought, as of the last `forHost`, each read by the integration that declared it. */
  rowsForHost = (): readonly SchemeRowSource[] => this.lastRows

  /** Whether the sources are not those the host was built with (remembering them): the host builds a gatherer for each when it starts, so it sleeps. A row that only changes mode or place is not a change. */
  changed = (): boolean => {
    const now = JSON.stringify([this.endpoints(), this.gathering(), this.protocolRows()])
    if (now === this.applied) return false
    this.applied = now
    return true
  }

  /**
   * Calls `idle` when the host was built with other sources than there are now. The watch of the registry tells only of changes made after it began, so a host built before that
   * (one a test build starts at launch, or a request made before the registry was published) learns of the sources installed since only here.
   */
  settle = (idle: () => void): void => {
    if (this.changed()) idle()
  }
}

export const installedSources = new InstalledSources()

export { isLoadableRow } from '../integrations/builtins/loading.js'
