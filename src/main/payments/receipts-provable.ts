// Whether a payment's receipt may be read from a node that proves its answers. *Provisional*: the rule is that the person's first row that answers the chain module code is on and not
// failing or waiting on something done, which stands in for "some row that is on proves its answers for the code". No provider declares that it proves its answers yet, so the rule
// can offer a route when the first row is an unproving node and the receipt then finds no proving provider, and withhold one when the first row is failing and a proving row below it is on.
// The wallet popover reads the same row's condition (`../integrations/node-word.ts`). A row still starting counts as on: it answers once it is up.
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { BuiltinHealth } from '../integrations/builtin-health.js'
import { nodeWordOf } from '../integrations/node-word.js'

/** The module code whose rows answer a chain's reads and sends. */
const MODULE_CODE = 'ETH_NET_0_1'

export function receiptsProvableFrom (entries: readonly IntegrationEntry[], health: Pick<BuiltinHealth, 'healthOf'> | undefined): boolean {
  return nodeWordOf(MODULE_CODE, entries, health) !== 'off'
}
