// Whether an integration is held for a principal: installed here, or named by a row or a grant record this build cannot read.
import { parsePrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { IntegrationsService } from './integrations-service.js'

/** Whether an integration of this registry is installed under `principal`. */
export function installsPrincipal (integrations: Pick<IntegrationsService, 'entries'>, principal: Principal): boolean {
  return integrations.entries().some((entry) => !entry.builtIn && entry.principal === principal)
}

/**
 * An installed integration holds its principal, and so does one a newer version of Orivon added that this version cannot read: a site never runs
 * it on the fly, and a Delete never forgets the code grants it holds. A record that names a site and no integration holds every integration of
 * the site, since which of them it stands for cannot be told.
 */
export function holdsPrincipal (integrations: Pick<IntegrationsService, 'entries' | 'unreadPrincipalsOf'>, principal: Principal): boolean {
  if (installsPrincipal(integrations, principal)) return true
  const parsed = parsePrincipal(principal)
  if (parsed?.kind !== 'integration') return false
  const kept = integrations.unreadPrincipalsOf(parsed.origin)
  return kept.unnamed || kept.principals.includes(principal)
}

/** Whether `principal` is held by a record this build cannot read alone: it is not installed here, so nothing of it is removed or forgotten for that. */
export function keptPrincipal (integrations: Pick<IntegrationsService, 'entries' | 'unreadPrincipalsOf'>, principal: Principal): boolean {
  return !installsPrincipal(integrations, principal) && holdsPrincipal(integrations, principal)
}

/** Whether setting aside the records kept for the site `origin` would free an id of it that something holds: a record holds it, and no kept row of the site does. */
export function setAsideFrees (integrations: Partial<Pick<IntegrationsService, 'keptHoldOf'>>, origin: string): boolean {
  const hold = integrations.keptHoldOf?.(origin)
  return hold !== undefined && hold.records > 0 && !hold.rows
}
