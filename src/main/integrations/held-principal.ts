// Whether an integration is held for a principal: installed here, or named by a row or a grant record this build cannot read.
import { parsePrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { IntegrationsService } from './integrations-service.js'

/**
 * An installed integration holds its principal, and so does one a newer version of Orivon added that this version cannot read: a site never runs
 * it on the fly, and a Delete never forgets the code grants it holds.
 */
export function holdsPrincipal (integrations: Pick<IntegrationsService, 'entries' | 'unreadPrincipalsOf'>, principal: Principal): boolean {
  if (integrations.entries().some((entry) => !entry.builtIn && entry.principal === principal)) return true
  const parsed = parsePrincipal(principal)
  return parsed?.kind === 'integration' && integrations.unreadPrincipalsOf(parsed.origin).principals.includes(principal)
}
