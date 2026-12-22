// Who a question about a read names for a caller, from the registry's rows. Tied to nothing but the subsystem context: the question panel and the registry
// are handed in by the files that ask.
import { AGENT_ROW_ID } from '../../packages/agent/integration/declaration.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { Asker } from '../agent-floor/asker-words.js'
import type { SubsystemContext } from '../registry.js'
import { siteOfCaller } from './web-fetch/fetch-record.js'

/** Whether `principal` is the agent that comes with the browser: the registry's own row says so, never anything a call says of itself. */
export const isBuiltInAgent = (ctx: SubsystemContext, principal: Principal): boolean =>
  (ctx.integrations?.entries() ?? []).some((entry) => entry.builtIn === true && entry.id === AGENT_ROW_ID && entry.principal === principal)

/** The agent that comes with the browser by its row; any other caller by the name its declaration gave and the site that offered it. */
export function askerOf (ctx: SubsystemContext, caller: Principal): Asker {
  const name = ctx.integrations?.entries().find((entry) => entry.principal === caller)?.name ?? ''
  const site = siteOfCaller(caller)
  return { name, ...(site === undefined ? {} : { site }), ...(isBuiltInAgent(ctx, caller) ? { builtIn: true as const } : {}) }
}
