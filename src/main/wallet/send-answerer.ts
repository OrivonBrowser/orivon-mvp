// Who answers a name's ending first for the payment lookup, as the send form words it: a resolver the person installed, or one Orivon ships. The order is the one the consent
// question reads (`firstAnswererOf`), and the label is the kind of the provider's id: an installed resolver is an integration's principal, Orivon's own is not.
import { domainToASCII } from 'node:url'
import { parsePrincipal } from '../../broker/policy/principal.js'
import { firstAnswererOf } from '../consent/code-grant-facts.js'
import type { StandardsService } from '../standards/standards-service.js'
import type { AnswererKind } from './send-lookups.js'

/** `ending` is a last label in lower case, with no dot. Undefined while the standards have not started, and for an ending nothing serves. */
export function sendAnswererOf (standards: () => Pick<StandardsService, 'view' | 'providers'> | undefined): (ending: string) => AnswererKind | undefined {
  return (ending) => {
    const held = standards()
    if (held === undefined) return undefined
    // The router keys a name by its last label in ASCII, with a dot before it.
    const found = firstAnswererOf(held, 'NAMES_PAY_0_1', 'pay-to', `.${domainToASCII(ending)}`)
    if (found === undefined) return undefined
    return parsePrincipal(found.id)?.kind === 'integration' ? 'installed' : 'orivon'
  }
}
