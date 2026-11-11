// The installed integrations that answer the groups a site holds, for the site's panel in Settings: an integration that answers a group of a
// code the site was granted may spend a metered group for the site, and the panel lists what the site has used of it. Found as the question for
// the code finds them (the providers of the code's module in the person's order), but every one, not only the first. Main's: a principal read
// here is never sent to a page.
import type { CodeGrant } from '../../broker/grants/code-grant-storage.js'
import { parsePrincipal } from '../../broker/policy/principal.js'
import type { Answerer } from './budget-rows.js'
import { answersGroup } from './standard-router.js'
import type { StandardsService } from './standards-service.js'

/**
 * The integrations that answer a group `granted(site)` lists that is not metered itself (a metered group has its own budget), each once, in the order
 * the groups and the person's order of providers give them. A provider that is no installed integration, or answers other groups of the code, is not one.
 */
export function answeringIntegrations (standards: Pick<StandardsService, 'view' | 'providers'>, granted: (site: string) => readonly CodeGrant[]): (site: string) => readonly Answerer[] {
  return (site) => {
    const found = new Map<string, Answerer>()
    for (const { code, group } of granted(site)) {
      const described = standards.view.describe(code)
      const view = described?.groups.find((candidate) => candidate.id === group)
      if (described === null || view === undefined || standards.view.meterOf(code, group) != null) continue
      const table = view.coreAnswered ? standards.providers.coreFor(described.definedBy) : standards.providers.providersFor(described.definedBy, site)
      for (const provider of table) {
        if (parsePrincipal(provider.id)?.kind !== 'integration' || !answersGroup(provider, described.definedBy, group) || found.has(provider.id)) continue
        found.set(provider.id, { principal: provider.id, name: provider.name })
      }
    }
    return [...found.values()]
  }
}
