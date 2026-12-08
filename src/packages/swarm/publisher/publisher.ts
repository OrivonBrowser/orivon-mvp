// Publishing a site's folder to Swarm and keeping a feed that points at it: what the browser does with the node, the person's yes and the keys it
// holds. A page never reaches the node; it calls these through the standards layer, which has already checked what the person granted.

import type { Notify } from './batch-pick.js'
import { createFeedFlow } from './feed-flow.js'
import type { PublisherDeps, SwarmPublisher } from './ports.js'
import { createUploadFlow } from './upload-flow.js'

export function createSwarmPublisher (deps: PublisherDeps): SwarmPublisher {
  // Where nothing can show the person a notice, the words still go back to the caller as the error's message.
  const notify: Notify = deps.notify ?? (() => {})
  const feed = createFeedFlow(deps, notify)
  return {
    upload: createUploadFlow(deps, notify),
    feedCreate: feed.create,
    feedUpdate: feed.update,
    batches: feed.batches
  }
}
