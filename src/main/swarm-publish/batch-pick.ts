// Which of the person's batches a request is stamped with, and the batches as a site may see them. A batch a site could spend outside the publish
// calls is never named: the site is told how much room there is and for how long, not which batch holds it.

import { batchView, chooseBatch } from '../../protocols/swarm-node/upload-plan.js'
import type { BatchView } from '../../protocols/swarm-node/upload-plan.js'
import type { PublishCall, BatchListed, PublisherDeps } from './ports.js'
import { unavailable } from './words.js'

const NODE_NO_STORAGE = 'The Swarm node did not list your storage. Try again in a moment.'
/** The most batches a site is told of. */
const MAX_LISTED = 16

/** Shows the person why nothing was sent: the words already say what to do. */
export type Notify = (call: PublishCall, words: string) => void

/**
 * The batch a request of `neededBytes` is stamped with, or the words that say why not, with the notice shown and `onNone` called. `only` names the
 * batch the person said yes to, so a batch that filled meanwhile is not swapped for another.
 */
export async function pickBatch (deps: Pick<PublisherDeps, 'node'>, notify: Notify, call: PublishCall, neededBytes: number, onNone: () => void, only?: string): Promise<BatchView> {
  const listed = await deps.node.stamps(call.signal)
  if (!listed.ok) return unavailable(NODE_NO_STORAGE)
  const choice = chooseBatch(only === undefined ? listed.stamps : listed.stamps.filter((each) => each.batchId === only), neededBytes)
  if (choice.ok) return choice.batch
  onNone()
  notify(call, choice.words)
  return unavailable(choice.words)
}

/** The person's batches as a site sees them: state, room and time, with no id. */
export async function listBatches (deps: Pick<PublisherDeps, 'node'>, call: PublishCall): Promise<readonly BatchListed[]> {
  const listed = await deps.node.stamps(call.signal)
  if (!listed.ok) return unavailable(NODE_NO_STORAGE)
  return listed.stamps.map(batchView).filter((view) => view.state !== 'none').slice(0, MAX_LISTED)
    .map((view): BatchListed => ({ state: view.state, holds: view.capacityBytes, used: view.usedBytes, secondsLeft: view.secondsLeft }))
}
