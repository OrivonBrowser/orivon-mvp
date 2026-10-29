// The node runner of an installed network node: whether it has one, and the address its page is served at. Read from the registry and
// the record of what the person accepted, fresh at each call, never kept. No Electron, so the rules run under plain vitest.
import { parsePrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import { entryCanonicalPath } from '../../loader/fetch/bundle.js'
import { effectiveHosting } from '../../loader/manifest/integrations.js'
import { BACKGROUND_GRANT_ID } from '../../standards/risk-table.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'

export interface RunnerPage {
  readonly principal: Principal
  readonly origin: string
  readonly declarationId: string
  /** What the person reads: the declaration's name. */
  readonly name: string
  /** The runner page at the integration's own origin, which the session of its host answers from the pinned bundle. */
  readonly url: string
  /** Whether the person gave the integration Background execution, which the runner's status line says. */
  readonly background: boolean
}

/**
 * The runner page of the installed network node the registry calls `id`, or null: not installed, not a network node, no `runner` in its
 * declaration, every row off, or no bundle held for it. A node that runs as a component has none: its host answers only the component's
 * own files, so a page of the bundle cannot be loaded in its session.
 */
export function runnerPageOf (integrations: Pick<IntegrationsService, 'entries' | 'grants'>, id: string): RunnerPage | null {
  const rows = integrations.entries().filter((entry) => entry.id === id && !entry.builtIn)
  const first = rows[0]
  const declaration = first?.declaration
  if (first?.principal === undefined || declaration?.type !== 'network-node' || declaration.runner === undefined) return null
  if (effectiveHosting(declaration) !== 'page') return null
  if (rows.every((row) => row.state === 'off')) return null
  const parsed = parsePrincipal(first.principal)
  if (parsed?.kind !== 'integration' || parsed.declarationId !== declaration.id) return null
  const grant = integrations.grants.get(first.principal)
  if (grant?.bundleHash === undefined) return null
  const path = entryCanonicalPath(parsed.origin, declaration.runner)
  if (path === null) return null
  return {
    principal: first.principal,
    origin: parsed.origin,
    declarationId: parsed.declarationId,
    name: declaration.name,
    url: `${parsed.origin}${path}`,
    background: declaration.background === true && grant.grants.some((item) => item.id === BACKGROUND_GRANT_ID && item.on)
  }
}
