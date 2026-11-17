// integrations.installed, split out of ../ipc.ts's dispatch() switch under code-guidelines.md Rule 2 -- see ./id.ts's header for the seam this
// and its siblings share.

import { fail } from '../../errors.js'
import type { Broker } from '../../broker-contracts.js'
import type { BrowserReadsCtx, ControlMethod } from '../ipc-validation.js'

/** The `integrations.*` slice of `ControlMethod` -- see ./app.ts's own `AppControlMethod` for why this is derived rather than retyped. */
export type IntegrationsControlMethod = Extract<ControlMethod, `integrations.${string}`>

/**
 * The grant is checked here, in the broker, before the list is read: a site that never held `integrations.list` learns nothing from the call. The
 * list is read from `ctx` on every call (see `BrowserReadsCtx`), and a context without one is a wiring fault, never an answer.
 */
export async function dispatchIntegrations (
  broker: Broker,
  origin: string,
  method: IntegrationsControlMethod,
  ctx: BrowserReadsCtx | undefined
): Promise<unknown> {
  switch (method) {
    case 'integrations.installed': {
      if (!broker.app.heldSync(origin, 'integrations.list')) throw fail('denied', 'integrations.list is not granted to this origin')
      if (ctx?.installedIntegrations === undefined) throw fail('internal', 'the installed list is not available -- the shell has not wired it')
      return await ctx.installedIntegrations()
    }
    default: {
      // Exhaustiveness check, same reasoning and shape as ./trust.ts's own.
      const unrouted: never = method
      throw fail('internal', `unrouted integrations control method: ${unrouted as string}`)
    }
  }
}
