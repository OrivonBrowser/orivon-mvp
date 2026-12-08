// Publishing a site's folder to Swarm and keeping a feed that points at it: what the browser does with the node, the person's yes and the keys it
// holds. A page never reaches the node; it calls these through the standards layer, which has already checked what the person granted.

import { createFeedFlow } from './feed-flow.js'
import { createNotifier } from '../main/publishing/notifier.js'
import type { PublisherDeps, SwarmPublisher } from './ports.js'
import { createUploadFlow } from './upload-flow.js'

export function createSwarmPublisher (deps: PublisherDeps): SwarmPublisher {
  const notify = createNotifier(deps)
  const feed = createFeedFlow(deps, notify)
  return {
    upload: createUploadFlow(deps, notify),
    feedCreate: feed.create,
    feedUpdate: feed.update,
    batches: feed.batches
  }
}
