// What the person is told of the way a name resolver's names are written (`writtenAs`): the row of an install and the line of an update. A form grants nothing, so it has
// no grant of its own: it is said in the resolver's own row, at that type's risk. Each sign is one the manifest reader accepted.
import type { Integration } from '../../contracts/index.js'
import { writtenExamples } from '../../loader/manifest/name-forms.js'
import { nameResolutionRow } from '../../standards/risk-table.js'
import type { IntegrationGrantRow } from '../../standards/risk-table.js'

/** `a`, `a and b`, `a, b and c`. */
const listed = (items: readonly string[]): string => items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1] ?? ''}`

/** The line of an update whose examples are `examples` (`IntegrationWidening.writtenAs`). */
export const newFormsFact = (examples: readonly string[]): string => `The address bar now offers names written like ${listed(examples)} through it`

/** The row of a name resolver: what its codes make it, then how the names it offers to open are written. */
export function resolverRow (declaration: Extract<Integration, { readonly type: 'name-resolution' }>): IntegrationGrantRow {
  const own = nameResolutionRow(declaration.codes)
  const examples = writtenExamples(declaration.writtenAs ?? [])
  return examples.length === 0 ? own : { risk: own.risk, words: `${own.words}; the address bar offers names written like ${listed(examples)} through it` }
}
