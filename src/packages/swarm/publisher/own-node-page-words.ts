// The words a site is told when the node the person named is why an upload was refused. An integration's words reach the asker as one line of at most 80 characters, so each is short and says
// what to do; the longer words the person reads about the same node are in `./own-node/words.ts`. Fixed text: nothing a node answers, no address and no token is ever put into one.

import type { WhyNot } from '../../../protocols/swarm-node/upload-plan.js'

export const OWN_NODE_PAGE_WORDS = {
  none: 'No node of yours is named in the Swarm package: name one, or use the default.',
  unreachable: 'Your Swarm node did not answer: check that it runs and its address.',
  token: 'Your Swarm node refused the token: set it in the Swarm package.',
  notReady: 'Your Swarm node is not ready yet. Try again in a moment.',
  noStorage: 'Your Swarm node did not list its storage: check it and its token.'
} as const

/** Why no batch of the node the person named takes the upload; the way out is on their own node. */
export const OWN_NODE_BATCH_WORDS: Readonly<Record<WhyNot, string>> = {
  'no-batch': 'Your Swarm node has no postage batch: buy one on it, then publish again.',
  waiting: 'Your Swarm node\'s newest batch is not usable yet. Try again soon.',
  full: 'Your Swarm node\'s batches are full: buy a larger one on it.',
  expired: 'Your Swarm node\'s batches have expired: buy a new one on it.',
  rejected: 'The network does not accept your Swarm node\'s batch: check it.',
  'too-big': 'The files need more room than your Swarm node\'s best batch has left.'
}
