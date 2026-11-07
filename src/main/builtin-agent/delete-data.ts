// Deleting what the built-in agent keeps. Its conversations live in the session of its host, so ending the host with the storage cleared takes
// them and everything else that session holds; the person's answers about what it may use are theirs and stay. Tied to Electron through the host service.
import type { SubsystemContext } from '../registry.js'
import { closePanelsOf } from '../integration-host/panel-view.js'
import { AGENT_PRINCIPAL } from './host-spec.js'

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
