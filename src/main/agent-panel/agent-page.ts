// Which AI agent the panel asks, and what the panel's entry has to say when there is none to ask. Read fresh from the registry
// and the record of what the person accepted at each call, never kept. No Electron.
import { parsePrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import { agentInUse, allowedInPrivateWindows } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { entryCanonicalPath } from '../../loader/fetch/bundle.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'

/** The agent the panel is opened on. */
export interface AgentPage {
  readonly principal: Principal
  readonly origin: string
  readonly declarationId: string
  /** What the person reads: the declaration's name. */
  readonly name: string
  /** The site that offered it, as the person reads an address: the host of its origin. The agent that comes with the browser has no site, so it says so. */
  readonly site: string
  /** The agent is the one that comes with the browser, which runs from the files the browser carries. */
  readonly builtIn: boolean
  /** The agent's panel page at its own origin, which the session of its host answers from the pinned bundle. */
  readonly url: string
}

/** What the panel's entry shows: the agent's page, or why it has none. */
export type AgentState =
  | { readonly kind: 'ready', readonly page: AgentPage }
  /** An agent is installed and chosen, and the person has AI agents switched off. */
  | { readonly kind: 'off', readonly name: string }
  /** An agent is chosen, but its panel cannot be addressed: no pinned bundle, or a page outside it. */
  | { readonly kind: 'unavailable', readonly name: string }
  /** No agent is chosen; in a private window, none the person allowed there. */
  | { readonly kind: 'none', readonly privateWindow?: true }

type Source = Pick<IntegrationsService, 'entries' | 'grants' | 'privateSession'>

/** The agent whose row is on (an installed one, or the one that comes with the browser), whether or not AI agents are switched on: the one a switch-off ends. */
export function chosenAgent (rows: readonly IntegrationEntry[]): IntegrationEntry | undefined {
  return rows.find((row) => row.type === 'ai-agent' && row.principal !== undefined && row.state === 'on')
}

/** What the frame around the built-in agent's panel names as its site. */
export const BUILT_IN_SITE = 'Built in'

export function agentStateOf (integrations: Source, agentsOn: boolean): AgentState {
  const rows = integrations.entries()
  const chosen = chosenAgent(rows)
  // A private window has only an agent the person allowed there: any other is not installed as far as it can tell.
  if (integrations.privateSession && (chosen === undefined || !allowedInPrivateWindows(chosen))) return { kind: 'none', privateWindow: true }
  if (chosen === undefined) return { kind: 'none' }
  const { name } = chosen
  const running = agentInUse(rows, agentsOn)
  if (running === undefined) return { kind: 'off', name }
  const declaration = running.declaration
  const parsed = running.principal === undefined ? null : parsePrincipal(running.principal)
  if (declaration?.type !== 'ai-agent' || running.principal === undefined || parsed?.kind !== 'integration' || parsed.declarationId !== declaration.id) return { kind: 'unavailable', name }
  // An installed agent runs from the bundle the person accepted; the built-in one from the files the browser carries, which its host checks against their pin as it starts.
  if (!running.builtIn && integrations.grants.get(running.principal)?.bundleHash === undefined) return { kind: 'unavailable', name }
  const path = entryCanonicalPath(parsed.origin, declaration.panel)
  if (path === null) return { kind: 'unavailable', name }
  return { kind: 'ready', page: { principal: running.principal, origin: parsed.origin, declarationId: parsed.declarationId, name: declaration.name, site: running.builtIn ? BUILT_IN_SITE : new URL(parsed.origin).host, builtIn: running.builtIn, url: `${parsed.origin}${path}` } }
}

/** The principal of the agent the person chose, whatever the switch says: what a Stop or a switch-off ends. */
export function chosenPrincipal (rows: readonly IntegrationEntry[]): Principal | undefined {
  return chosenAgent(rows)?.principal
}
