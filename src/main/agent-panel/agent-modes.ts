// Starts the store of the modes the person put each AI agent in, over the registry: an agent is the principal of a row of type `ai-agent`, and an
// entry goes when its agent does, so one installed again under the same principal starts in Manual. No Electron: the file's path is handed in.
import type { Principal } from '../../broker/policy/principal.js'
import { createAgentModeStore } from '../agent-floor/mode-store.js'
import type { AgentModeStore } from '../agent-floor/mode-store.js'
import type { AgentMode } from '../agent-floor/modes.js'
import type { AgentModeReading } from '../diagnostics/agent-summary.js'
import { holdsPrincipal } from '../integrations/held-principal.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'

export type ModeRegistry = Pick<IntegrationsService, 'entries' | 'onChange' | 'unreadPrincipalsOf' | 'grants'>

const isAgentRow = (integrations: Pick<IntegrationsService, 'entries'>, principal: Principal): boolean =>
  integrations.entries().some((row) => row.type === 'ai-agent' && row.principal === principal)

/**
 * The store of this profile's agent modes, with the entries of removed agents forgotten after every change to the registry. An agent a record this build
 * cannot read still holds is kept, since it may only be an agent a newer build knows.
 */
export function startAgentModes (options: { readonly path: string, readonly privateSession: boolean, readonly integrations: ModeRegistry, readonly awaited?: () => readonly Principal[] }): AgentModeStore {
  const { integrations } = options
  const store = createAgentModeStore({ path: options.path, privateSession: options.privateSession, isAgent: (principal) => isAgentRow(integrations, principal) })
  integrations.onChange(() => {
    // A mode still owed to a row that takes over an earlier agent (`../integrations/built-in-carry.ts`) is kept until it has moved.
    const owed = new Set(options.awaited?.() ?? [])
    store.forgetUnless((principal) => isAgentRow(integrations, principal) || holdsPrincipal(integrations, principal) || (owed.has(principal) && integrations.grants.get(principal) !== undefined))
  })
  return store
}

/** The mode of each agent the registry holds, by the id its declaration gives it, for the report. */
export function agentModeReadings (integrations: Pick<IntegrationsService, 'entries'>, modeOf: (principal: Principal) => AgentMode): AgentModeReading[] {
  return integrations.entries().flatMap((row) => row.type === 'ai-agent' && row.principal !== undefined && row.declaration?.id !== undefined ? [{ id: row.declaration.id, mode: modeOf(row.principal) }] : [])
}
