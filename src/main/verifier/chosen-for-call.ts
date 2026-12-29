// Whether the person chose a row for the site a call of the verifier host is made for, read in main from its own store of choices and never from the host's message. A call names its load by the key
// of a profile space (`partitionStoreKey(salt, route + origin)`, what the host makes of the page's origin and the route of its profile), so main makes that key for each origin the person chose the row
// for and matches it against the call's own. A key that matches none is no choice and leaves the row as the table has it: the key of another site, a forged one, one for another route, and the
// random key of a spelling asked before a mount (`canonical` from a row's gatherer), which names no space.
import { partitionOnRoute, partitionStoreKey } from '../../protocols/verifier-host/partition-key.js'
import type { FetchRoute } from '../../protocols/verifier-host/protocol.js'

/** Whether the person chose the row `row` for the site a call is for, as main's own store holds it: never a word of the host's. */
export type ChosenRow = (row: string) => boolean

/** What a call of the host says of its load: the key of the profile space and the route of that profile. */
export interface CallKey {
  readonly partition: string
  readonly route: FetchRoute
}

/** The test of "the person chose this row for the site this call is for": `originsOf` gives the origins whose stored choice is the row. */
export function chosenForCall (originsOf: (row: string) => readonly string[], salt: () => string, key: CallKey): ChosenRow {
  return (row) => originsOf(row).some((origin) => partitionStoreKey(salt(), partitionOnRoute(key.route, origin)) === key.partition)
}
