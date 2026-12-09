// The publisher the process runs, for the parts of the shell that reach what it keeps without being handed it: the Delete of a site (its feed keys). Set once, when the standards install; before that, and in a unit test, nothing is published.

import type { FeedKeys } from '../../publisher/feed-keys.js'
import type { SwarmPublisher } from '../../publisher/ports.js'

export interface InstalledPublisher {
  readonly publisher: SwarmPublisher
  readonly feeds: FeedKeys
}

let installed: InstalledPublisher | undefined

export function setInstalledPublisher (next: InstalledPublisher | undefined): void {
  installed = next
}

export function installedPublisher (): InstalledPublisher | undefined {
  return installed
}
