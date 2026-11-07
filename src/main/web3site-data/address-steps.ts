// The step of a Delete that concerns the lasting IPFS addresses (IPNS keys) a site and its integrations made in the IPFS node. The sites published under
// them stop being updatable once the keys are deleted, so the person decides: ticked, every key goes; unticked, the keys stay and the site can use them
// again if it is added again. A node that cannot be asked keeps them, and Orivon deletes them the next time the node runs. No Electron: every dependency comes in.
import { Told } from './delete-site-data.js'
import type { DeleteStep } from './delete-site-data.js'

/** The outcomes of deleting one principal's keys, as the verifier words them (`key-forget.ts`). */
export type AddressOutcome = 'gone' | 'not-reachable' | 'failed'

/** What a person is told when the node could not be asked: what stays, and that Orivon deletes them by itself. */
export const ADDRESSES_NOT_REACHABLE = 'Orivon could not reach its IPFS node to delete the lasting addresses this site made, so they stay and the sites published under them can still be updated. Orivon deletes them the next time the node runs.'
/** What they are told when the node answered but would not delete them all. */
export const ADDRESSES_REFUSED = 'Orivon\'s IPFS node did not delete all the lasting addresses this site made. Deleting the site again tries once more, but only while the site is still listed in Settings > Web3sites.'
/** What they are told when Orivon cannot tell which addresses the site made. */
export const ADDRESSES_UNKNOWN = 'Orivon could not read its record of which sites made lasting IPFS addresses, so it did not look for this site\'s. The record is kept as it is, and no site can make a new address until it is fixed.'

export interface AddressesDeps {
  /** Whether the person left the lasting addresses ticked on the Delete question. */
  readonly chosen: boolean
  /** Whether the record of who made a lasting address cannot be used. */
  readonly blocked: () => boolean
  /** The principals of the origin that made one and that no installed integration holds: an integration that stays keeps its own. */
  readonly principalsOf: (origin: string) => readonly string[]
  /** Deletes every lasting address of one principal. */
  readonly forget: (principal: string) => Promise<AddressOutcome>
  /** Told how many principals' addresses the person left. */
  readonly kept: (principals: number) => void
}

/**
 * The step that deletes the lasting addresses of the site's principals when the person ticked them, and leaves them (counting it) when not. After the
 * integrations are removed, so one that went no longer holds its own. The step is told in a sentence when the node could not be asked or would not
 * delete them, and when the record cannot be used: it never reports a Delete as done that may have left a key.
 */
export function addressesStep (deps: AddressesDeps): DeleteStep {
  return {
    name: 'lasting IPFS addresses',
    run: async (origin) => {
      if (deps.blocked()) throw new Told(ADDRESSES_UNKNOWN)
      const principals = deps.principalsOf(origin)
      if (principals.length === 0) return
      if (!deps.chosen) {
        deps.kept(principals.length)
        return
      }
      const outcomes: AddressOutcome[] = []
      for (const principal of principals) outcomes.push(await deps.forget(principal))
      const sentences = [
        ...(outcomes.includes('not-reachable') ? [ADDRESSES_NOT_REACHABLE] : []),
        ...(outcomes.includes('failed') ? [ADDRESSES_REFUSED] : [])
      ]
      if (sentences.length > 0) throw new Told(sentences.join(' '))
    }
  }
}

export interface AddressesQuestionDeps {
  /** A private window keeps none. */
  readonly isPrivate: boolean
  /** The principals of the origin that made a lasting address and that no installed integration holds. */
  readonly principalsOf: (origin: string) => readonly string[]
  /** How many addresses they hold, or undefined when the node does not run or cannot say. Never starts the node. */
  readonly count: (principals: readonly string[]) => Promise<number | undefined>
}

/**
 * What the Delete question says of the site's lasting IPFS addresses: nothing for a site that made none (nor in a private window), else the entry, with a
 * count when the node could say. A node that says there are none, though the site is recorded as having made some, leaves the entry out: there is nothing to decide.
 */
export async function addressesQuestion (deps: AddressesQuestionDeps, origin: string): Promise<{ readonly count?: number } | undefined> {
  if (deps.isPrivate) return undefined
  const principals = deps.principalsOf(origin)
  if (principals.length === 0) return undefined
  const count = await deps.count(principals)
  if (count === 0) return undefined
  return count === undefined ? {} : { count }
}
