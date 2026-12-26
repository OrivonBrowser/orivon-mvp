// What the node's page lets go of in the node for what the browser retired: the announces under a retired space (withdrawn before the pins under it are let go of, `forget.ts`), and the names a site
// kept put again and the keys the node made for an id a Delete ended (`createSiteForget`'s `letGo`). Each answers false when the node could not be asked or did not let go of everything, so the
// space or the id stays written down and is let go of again when the node next can be asked; a node that announces nothing, or that refuses the space, holds none. Plain TypeScript: the calls come in.
import { lacksWords } from '../integration/keep-words.js'
import type { PublishOps } from './publish.js'

/** How long the node is given for each ask. */
const DEADLINE_MS = 30_000
/** The most times a list is read again after a round of withdrawals: a node that keeps listing what it was told to stop announcing ends here. */
const MAX_ROUNDS = 20

/** Withdraws every root the node announces under `space`: true once none is listed, and false when the node could not be asked or did not withdraw one. */
export async function withdrawnUnder (publishOps: Pick<PublishOps, 'run'>, space: string): Promise<boolean> {
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const listed = await publishOps.run({ space, op: { op: 'provided' }, deadlineMs: DEADLINE_MS })
    // A refused space is one the node would never announce in; a node that was not started to publish announces nothing.
    if (!listed.ok) return listed.failure === 'refused' || (listed.failure === 'unavailable' && listed.reason === lacksWords('provide'))
    if (listed.published.op !== 'provided' || listed.published.provided.length === 0) return true
    let released = 0
    for (const { cid } of listed.published.provided) {
      const reply = await publishOps.run({ space, op: { op: 'unprovide', cid }, deadlineMs: DEADLINE_MS })
      if (reply.ok) released++
      else if (reply.failure !== 'not-found') return false
    }
    // A list that names roots the node says it does not announce cannot be emptied by asking again.
    if (released === 0) return true
  }
  return false
}

export interface SiteLetGoDeps {
  readonly publishOps: Pick<PublishOps, 'run'>
  /** Lets go of the names the site keeps put again: false while the node has not let go of one. */
  readonly forgetNames: (id: string) => Promise<boolean>
  /** Told once the keys were asked about, so what keeps the node running can look again at what it still holds. */
  readonly changed?: () => void
}

/** Lets go of what is kept under `id` once a Delete ended it: the names it kept put again, then every key the node made for it. False when the node could not be asked, or kept a name or a key: the id stays pending. */
export async function siteLetGo (deps: SiteLetGoDeps, id: string, space: string | undefined): Promise<boolean> {
  const namesGone = await deps.forgetNames(id)
  const listed = await deps.publishOps.run({ space, siteId: id, op: { op: 'keys' }, deadlineMs: DEADLINE_MS })
  if (!listed.ok) return namesGone && listed.failure === 'refused'
  if (listed.published.op !== 'keys') return false
  let gone = namesGone
  for (const { label } of listed.published.keys) {
    const reply = await deps.publishOps.run({ space, siteId: id, op: { op: 'key-delete', label }, deadlineMs: DEADLINE_MS })
    if (!reply.ok && reply.failure !== 'not-found') gone = false
  }
  deps.changed?.()
  return gone
}
