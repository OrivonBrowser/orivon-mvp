// Rows a package keeps in step with another row, so the person does not switch them: the package's follower puts them On or Off as the row it follows says, and a switch for them in a list would
// be a control the follower switches back. A package says, through the registry service (`inStep.keep`), which rows of its own packet it keeps and the row they follow, in the words of a
// sentence; the Integrations page then draws such a row with no switch and says which row it follows, and the request that switches a row refuses it with the same words. Nothing here
// names a package, a row or a protocol: the claim is the package's. Durable: plain data, tied to nothing of Electron.
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { PageList } from './page-rows.js'

/**
 * What a package says of rows of its own packet that it keeps in step with another row. `origin` is the site the packet was added from: a claim reaches only the rows of that origin, whatever
 * `keeps` says, so a package never holds a row it did not add. `follows` names the row they follow as part of a sentence: "the gateways row of Load sites from".
 */
export interface InStepClaim {
  readonly origin: string
  readonly keeps: (entry: IntegrationEntry) => boolean
  readonly follows: string
}

/** The claims of this process, and what they say of a row. */
export interface InStepRows {
  /** Takes `claim` until the returned function is called. */
  readonly keep: (claim: InStepClaim) => () => void
  /** The words that name the row `entry` follows, when a package keeps `entry` in step with it. */
  readonly wordsOf: (entry: IntegrationEntry) => string | undefined
}

export function createInStepRows (): InStepRows {
  const claims = new Set<InStepClaim>()
  return {
    keep: (claim) => {
      claims.add(claim)
      return () => { claims.delete(claim) }
    },
    wordsOf: (entry) => {
      for (const claim of claims) if (entry.origin === claim.origin && claim.keeps(entry)) return claim.follows
      return undefined
    }
  }
}

/** Why a person's request to switch a row kept in step is not made: the words that name the row to switch instead. */
export const inStepRefusal = (follows: string): string => `It follows ${follows}, so it cannot be switched here: switch that row instead.`

/** `list` with `followsRow` on each row a package keeps in step with another row, the words that name the row it follows (`InStepClaim.follows`). */
export function withInStepRows (list: PageList, entries: readonly IntegrationEntry[], wordsOf: (entry: IntegrationEntry) => string | undefined): PageList {
  const followed = new Map(entries.flatMap((entry) => { const words = wordsOf(entry); return words === undefined ? [] : [[`${entry.id}\n${entry.key}`, words] as const] }))
  return followed.size === 0 ? list : { ...list, rows: list.rows.map((row) => { const words = followed.get(`${row.id}\n${row.key}`); return words === undefined ? row : { ...row, followsRow: words } }) }
}
