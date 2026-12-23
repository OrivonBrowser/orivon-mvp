// Deleting what an AI agent keeps. Its conversations live in the session of its host, so ending the host with the storage cleared takes them and
// everything else that session holds; what its package has still to bring into that session goes first, or the next start would bring it back. The person's answers about what it may use are theirs and stay. Tied to Electron through the host service.
import type { Principal } from '../../broker/policy/principal.js'
import type { SubsystemContext } from '../registry.js'
import { deleteKeptElsewhereOf } from '../integration-host/host-offer-hook.js'
import { closePanelsOf } from '../integration-host/panel-view.js'
import { rowActionsOf } from '../integrations/row-actions.js'

/** Closes the agent's panels, deletes what its package keeps for it elsewhere and ends its host, clearing its session. Rejects, telling nobody it is done, when any of it could not be deleted; a browser with no host service has nothing to delete. */
export async function clearAgentData (ctx: Pick<SubsystemContext, 'integrationHost'>, principal: Principal, told: (principal: Principal) => void): Promise<void> {
  if (ctx.integrationHost === undefined) throw new Error('the host service is not running')
  closePanelsOf(principal)
  await deleteKeptElsewhereOf(principal)?.()
  await ctx.integrationHost.end(principal)
  told(principal)
}

/** Gives every AI agent's row its Clear data button; `told` is told whose data is gone once it is, so each window that shows that agent says so. Returns the removal. */
export function registerAgentClear (ctx: SubsystemContext, told: (principal: Principal) => void): () => void {
  return rowActionsOf(ctx).register({
    matches: (entry) => entry.type === 'ai-agent' && entry.principal !== undefined,
    clear: async ({ principal }) => {
      if (principal !== undefined) await clearAgentData(ctx, principal, told)
    }
  })
}
