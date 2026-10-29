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
  /**
   * The runner page at the integration's own origin, which the session of its host answers from the pinned bundle; null for a node that
   * runs as a component, which has no page and whose sheet shows only the status of its background instance.
   */
  readonly url: string | null
  /** Whether the person gave the integration Background execution, which the runner's status line says. */
  readonly background: boolean
}

/**
 * The runner of the installed network node the registry calls `id`, or null: not installed, not a network node, every row off, or nothing
 * to show. A node that runs as a page needs a `runner` in its declaration and a bundle held for it. A node that runs as a component has no
 * page (its host answers only the component's own files), so it has a runner only when it declares a background instance, and that
 * runner is the sheet's status line alone.
 */
export function runnerPageOf (integrations: Pick<IntegrationsService, 'entries' | 'grants'>, id: string): RunnerPage | null {
  const rows = integrations.entries().filter((entry) => entry.id === id && !entry.builtIn)
  const first = rows[0]
  const declaration = first?.declaration
  if (first?.principal === undefined || declaration?.type !== 'network-node') return null
  if (rows.every((row) => row.state === 'off')) return null
  const parsed = parsePrincipal(first.principal)
  if (parsed?.kind !== 'integration' || parsed.declarationId !== declaration.id) return null
  const grant = integrations.grants.get(first.principal)
  const background = declaration.background === true && grant?.grants.some((item) => item.id === BACKGROUND_GRANT_ID && item.on) === true
  const named = { principal: first.principal, origin: parsed.origin, declarationId: parsed.declarationId, name: declaration.name, background }
  const hosting = effectiveHosting(declaration)
  if (hosting !== 'page') return hosting === 'component' && declaration.background === true ? { ...named, url: null } : null
  if (declaration.runner === undefined || grant?.bundleHash === undefined) return null
  const path = entryCanonicalPath(parsed.origin, declaration.runner)
  return path === null ? null : { ...named, url: `${parsed.origin}${path}` }
}
