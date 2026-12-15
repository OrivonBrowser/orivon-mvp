// The words an upload the page answers is refused with. An integration's words reach the asker as one line of at most 80 characters, so each is short and says what to do.

import type { FailedBecause } from '../node-protocol/upload-clock.js'
import type { WhyNot } from '../node-protocol/upload-plan.js'
import { NODE_WORDS } from './own-node/words.js'

export const NODE_DOWN = 'The Swarm node could not start. Open the Swarm package to see why.'
export const NOT_LISTED = 'The Swarm node did not list its storage. Try again in a moment.'
export const NOT_WHOLE = 'The archive has not all come yet: send the rest of its pieces first.'
export const TOO_MUCH = 'The files are more than the node takes at once. Take some out.'

/** Why no batch of the browser's own node takes the upload; the person's way out is a node of their own. */
export const BATCH_WORDS: Readonly<Record<WhyNot, string>> = {
  'no-batch': 'No storage to publish on: open the Swarm package, use a node of your own.',
  waiting: "The node's storage is not usable yet. Try again in a minute.",
  full: "The node's storage is full: open the Swarm package, use a node of your own.",
  expired: "The node's storage has expired: open the Swarm package, use a node of your own.",
  rejected: "The network rejects the node's storage: open the Swarm package.",
  'too-big': "The files need more room than the node's storage has left."
}

export const FAILED_WORDS: Readonly<Record<FailedBecause, string>> = {
  'no-peer': 'No peer took the files in time. Try again in a while.',
  ceiling: 'The upload did not finish in time. Try again in a while.',
  refused: "The node refused the files: its storage cannot take them.",
  'too-big': 'The node could not list so many files side by side.',
  unreachable: 'The Swarm node did not answer. Open the Swarm package to check it.',
  unauthorized: 'The Swarm node refused the request.',
  unverified: 'The node answered, but not as asked, so it was not accepted.',
  'token-unread': NODE_WORDS.tokenRead
}
