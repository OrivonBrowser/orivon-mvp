// The THORNode operators the browser asks for the vaults of a swap. Data only. A swap is deposited only to a vault that two of these
// operators, run by different parties, both name (`thornode-quorum.ts`), so each entry is a party of its own: two servers of one
// operator are one entry, and a list of fewer than two entries offers no swap. That Liquify's gateway answers without a key and is run by a
// party independent of Nine Realms is provisional until the real operators are read side by side.

import { THORNODE_ENDPOINT } from './thornode.js'

export interface ThornodeOperator {
  /** Who runs the server. A vault counts once per operator, whatever the number of its servers. */
  readonly operator: string
  /** The server's address up to where the client appends `/thorchain/...`, without a trailing slash. Egress is allowed to its origin. */
  readonly endpoint: string
}

/** Liquify's gateway to THORChain's node API; the client appends `/thorchain/...` to it, as to any other endpoint. */
const LIQUIFY_ENDPOINT = 'https://gateway.liquify.com/chain/thorchain_api'

export const THORNODE_OPERATORS: readonly ThornodeOperator[] = [
  { operator: 'Nine Realms', endpoint: THORNODE_ENDPOINT },
  { operator: 'Liquify', endpoint: LIQUIFY_ENDPOINT }
]

/** The servers a test build asks in place of the public ones (`ORIVON_TEST_THORNODE_URL`, comma separated), each an operator of its own; else the public ones. */
export function thornodeOperators (seam?: readonly string[]): readonly ThornodeOperator[] {
  return seam === undefined || seam.length === 0 ? THORNODE_OPERATORS : seam.map((endpoint, at) => ({ operator: `test-operator-${String(at + 1)}`, endpoint }))
}
