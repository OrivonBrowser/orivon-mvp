// The codes a Web3site declares in its manifest, named as a person reads them, for the card of a site that was never let in.
import type { Broker } from '../../broker/broker-contracts.js'
import { codeFactsOf } from '../consent/code-grant-facts.js'
import type { StandardsService } from '../standards/standards-service.js'

/** "Title (CODE)" for each declared code this browser describes, in the manifest's order; the code alone when no title is known. `read` is the declared list a visit read; without it the registered manifest's is used. Empty when none is declared. */
export async function declaredCodeNames (broker: Broker, standards: StandardsService | undefined, origin: string, read?: readonly string[]): Promise<readonly string[]> {
  const declared = read ?? (await broker.app.manifest(origin)).standards
  if (declared === undefined || declared.length === 0) return []
  const factsOf = standards === undefined ? undefined : codeFactsOf(standards)
  return broker.use.plan(origin, declared).codes.filter((entry) => entry.known).map((entry) => {
    const title = factsOf?.(entry.code)?.title
    return title === undefined ? entry.code : `${title} (${entry.code})`
  })
}
