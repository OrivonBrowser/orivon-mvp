// The publisher the process runs, for the parts of the shell that reach what it keeps without being handed it: the Swarm package page (the uploads under way) and
// the Delete of a site (its feed keys). Set once, when the standards install; before that, and in a unit test, nothing is published.

import type { FeedKeys } from '../../publisher/feed-keys.js'
import type { OwnNode } from './own-node/service.js'
import type { SwarmPublisher } from '../../publisher/ports.js'
import type { UploadJobs } from '../../publisher/uploads.js'

export interface InstalledPublisher {
  readonly publisher: SwarmPublisher
  readonly jobs: UploadJobs
  readonly feeds: FeedKeys
  /** The node the person named, which the Swarm package page names, checks, chooses and forgets. */
  readonly ownNode: OwnNode
}

let installed: InstalledPublisher | undefined

export function setInstalledPublisher (next: InstalledPublisher | undefined): void {
  installed = next
}

export function installedPublisher (): InstalledPublisher | undefined {
  return installed
}
