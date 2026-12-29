// Whether an integration is held for a principal: installed here, or named by a row or a grant record this build cannot read.
import { parsePrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { IntegrationGrant } from '../../integrations/grant-record.js'
import type { IntegrationsService } from './integrations-service.js'

/** Whether an integration of this registry is installed under `principal`. */
export function installsPrincipal (integrations: Pick<IntegrationsService, 'entries'>, principal: Principal): boolean {
  return integrations.entries().some((entry) => !entry.builtIn && entry.principal === principal)
}

/**
 * An installed integration holds its principal, and so does one a newer version of Orivon added that this version cannot read: a site never runs
 * it on the fly, and a Delete never forgets the code grants it holds unless only a record that names no site does (`keptByNamedRecord`). A record that names a site
 * and no integration holds every integration of the site, since which of them it stands for cannot be told, and one that names no site holds every integration.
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

/**
 * Whether `principal` is not installed and a record this build cannot read that names its site holds it, the one a record names or any integration of the site when a
 * record names the site and none. A Delete of the site and Clear data leave its Account use and its on-the-fly choice alone for that. A record that names no site is not
 * one: it keeps every integration from running (`holdsPrincipal`) and is no site's own, so the forgets go on.
 */
export function keptByNamedRecord (integrations: Pick<IntegrationsService, 'entries' | 'namedUnreadPrincipalsOf'>, principal: Principal): boolean {
  if (installsPrincipal(integrations, principal)) return false
  const parsed = parsePrincipal(principal)
  if (parsed?.kind !== 'integration') return false
  const kept = integrations.namedUnreadPrincipalsOf(parsed.origin)
  return kept.unnamed || kept.principals.includes(principal)
}

/** Whether setting aside the records kept for a site would free the id `<origin>#<declarationId>`: a record holds it, and no kept row of installed.json does. */
export function setAsideFrees (integrations: Partial<Pick<IntegrationsService, 'keptHoldsAlone'>>, id: string): boolean {
  return integrations.keptHoldsAlone?.(id) === true
}

/**
 * The record a stop is added to: a look at a site runs outside the installs' turn, so the record it judged is read again, and the caller writes with nothing awaited in between.
 * Undefined when its integration gets no stop: it was removed, or installed anew from another publisher.
 */
export function recordToStop (integrations: Pick<IntegrationsService, 'grants' | 'entries'>, judged: IntegrationGrant): IntegrationGrant | undefined {
  const held = integrations.grants.get(judged.principal)
  if (held === undefined || !integrations.entries().some((row) => row.principal === judged.principal)) return undefined
  return JSON.stringify(held.publisher) === JSON.stringify(judged.publisher) ? held : undefined
}
