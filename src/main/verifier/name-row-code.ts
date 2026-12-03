// What a name resolver row provides, as the verifier host's list and the name router both read it: the names code it is asked over and whether it can answer with an
// address. One reading, so the rows the host is told may answer an address are the rows the router attributes an address answer to.

import { moduleCodeOf } from '../../broker/policy/standard-code.js'
import { parsePrincipal } from '../../broker/policy/principal.js'
import { entryProvides } from '../../integrations/dependency-graph.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { ADDRESS_NAMES_CODE, NAMES_CODES } from '../../protocols/verifier-host/protocol.js'
import type { NamesCode } from '../../protocols/verifier-host/protocol.js'
import { BUILTIN_ROW_PROVIDERS } from '../standards/builtin-providers/builtin-connection.js'
import { HOST_NAME_PROVIDERS } from '../standards/builtin-providers/names.js'

/** The highest names code the row provides, or undefined when it provides none. */
export function codeOf (entry: IntegrationEntry): NamesCode | undefined {
  const provided = new Set(entryProvides(entry).map((code) => moduleCodeOf(code)))
  return NAMES_CODES.find((code) => provided.has(code))
}

/** The provider behind a row: a built-in row's by the table of the build, an installed one's by its principal. */
export const providerOf = (entry: IntegrationEntry): string | undefined => entry.builtIn ? BUILTIN_ROW_PROVIDERS[entry.id] : entry.principal

/** Whether the row may answer a name with the address of a server: an installed resolver main can ask over the code that carries addresses. The host's own resolvers (Orivon's ENS) answer content only. */
export function mayAnswerAddress (entry: IntegrationEntry): boolean {
  const provider = providerOf(entry)
  if (provider === undefined || HOST_NAME_PROVIDERS.has(provider) || parsePrincipal(provider)?.kind !== 'integration') return false
  return codeOf(entry) === ADDRESS_NAMES_CODE
}
