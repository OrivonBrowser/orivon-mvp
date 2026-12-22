// Deleting what the built-in agent keeps. Its conversations live in the session of its host, so ending the host with the storage cleared takes
// them and everything else that session holds; the person's answers about what it may use are theirs and stay. Tied to Electron through the host service.
import { AGENT_ROW_ID } from '../../packages/agent/integration/declaration.js'
import type { SubsystemContext } from '../registry.js'
import { closePanelsOf } from '../integration-host/panel-view.js'
import { rowActionsOf } from '../integrations/row-actions.js'
import { AGENT_PRINCIPAL } from '../builtin-agent/host-spec.js'

let told: () => void = () => {}

/** Seated by the agent's panel: told once the data is gone, so each window that shows the agent says so. */
export function seatDataDeleted (next: () => void): void {
  told = next
}

/** Closes the agent's panels and ends its host, clearing its session. A browser with no host service has nothing to delete. */
export async function clearBuiltinAgentData (ctx: Pick<SubsystemContext, 'integrationHost'>): Promise<void> {
  if (ctx.integrationHost === undefined) throw new Error('the host service is not running')
  closePanelsOf(AGENT_PRINCIPAL)
  await ctx.integrationHost.end(AGENT_PRINCIPAL)
  told()
}

/** Gives the agent's row its Clear data button. Returns the removal. */
export function registerAgentClear (ctx: SubsystemContext): () => void {
  return rowActionsOf(ctx).register({ matches: (entry) => entry.id === AGENT_ROW_ID, clear: async () => { await clearBuiltinAgentData(ctx) } })
}
