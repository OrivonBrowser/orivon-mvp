// The sources installed integrations brought that load by asking a server, as the verifier's main side holds them: what the host's
// protocols are built from, what every installed row is called, and whether the host was built with the sources there are now.

import type { InstalledRows } from '../../protocols/resolution/load-order.js'
import type { EndpointSource } from '../../protocols/verifier-host/protocol.js'

export class InstalledSources {
  private endpoints: () => readonly EndpointSource[] = () => []
  private named: () => InstalledRows = () => ({})
  private applied = '[]'

  /** Until this is called, no integration has brought a source. Each is read again whenever it is needed. */
  configure (read: { readonly endpointSources?: () => readonly EndpointSource[], readonly installedRows?: () => InstalledRows }): void {
    if (read.endpointSources !== undefined) this.endpoints = read.endpointSources
    if (read.installedRows !== undefined) this.named = read.installedRows
  }

  /** What every installed row is called and loads, for the pages that list the rows. */
  rows = (): InstalledRows => this.named()

  /** The sources a host is being built with, remembered so that `changed` can tell. */
  forHost = (): readonly EndpointSource[] => {
    const sources = this.endpoints()
    this.applied = JSON.stringify(sources)
    return sources
  }

  /** Whether the sources are not those the host was built with (remembering them): the host builds a gatherer for each when it starts, so it sleeps. A row that only changes mode or place is not a change. */
  changed = (): boolean => {
    const now = JSON.stringify(this.endpoints())
    if (now === this.applied) return false
    this.applied = now
    return true
  }
}

export const installedSources = new InstalledSources()

export { isLoadableRow } from '../integrations/builtins/loading.js'
