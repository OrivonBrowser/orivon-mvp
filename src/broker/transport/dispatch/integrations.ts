// integrations.installed and integrations.install, split out of ../ipc.ts's dispatch() switch under code-guidelines.md Rule 2 -- see ./id.ts's header for the seam this
// and its siblings share.

import { fail } from '../../errors.js'
import type { Broker } from '../../broker-contracts.js'
import { isSecurePageOrigin } from '../../policy/origin.js'
import type { BrowserReadsCtx, ControlMethod } from '../ipc-validation.js'
import { isInstallParams } from '../install-validation.js'
import type { ControlEvent } from '../relay/port-transport.js'
import { senderCaller } from '../sender-caller.js'

/** The `integrations.*` slice of `ControlMethod` -- see ./app.ts's own `AppControlMethod` for why this is derived rather than retyped. */
export type IntegrationsControlMethod = Extract<ControlMethod, `integrations.${string}`>

/**
 * `installed`: the grant is checked here, in the broker, before the list is read: a site that never held `integrations.list` learns nothing from the
 * call. The list is read from `ctx` on every call (see `BrowserReadsCtx`), and a context without one is a wiring fault, never an answer.
 *
 * `install`: no grant is checked, because the person's answer in the browser's sheet is the consent. A call the browser will not show a sheet for is the
 * outcome `refused`, never an error, and says nothing of why: a page that is not secure is one of them, decided before the host is reached.
 */
export async function dispatchIntegrations (
  broker: Broker,
  origin: string,
  method: IntegrationsControlMethod,
  payload: unknown,
  ctx: BrowserReadsCtx | undefined,
  event: ControlEvent,
  abandoned: AbortSignal,
  windowForSender?: (sender: unknown) => unknown
): Promise<unknown> {
  switch (method) {
    case 'integrations.installed': {
      if (!broker.app.heldSync(origin, 'integrations.list')) throw fail('denied', 'integrations.list is not granted to this origin')
      if (ctx?.installedIntegrations === undefined) throw fail('internal', 'the installed list is not available -- the shell has not wired it')
      return await ctx.installedIntegrations()
    }
    case 'integrations.install': {
      if (!isInstallParams(payload)) throw fail('invalid', 'integrations.install requires { request: { address: string, sha256: string, package?: string } }')
      const host = ctx?.installHost
      if (host === undefined) throw fail('unavailable', 'this browser cannot add an integration right now')
      if (!isSecurePageOrigin(origin)) return 'refused'
      // Built once, from the sending WebContents: the sheet is drawn on this tab, and nothing is shown for a page that has left.
      const caller = senderCaller(event, windowForSender)
      return await host.begin({ origin, request: payload.request, sender: event.sender, stillOn: () => caller.stillOn(origin), abandoned })
    }
    default: {
      // Exhaustiveness check, same reasoning and shape as ./trust.ts's own.
      const unrouted: never = method
      throw fail('internal', `unrouted integrations control method: ${unrouted as string}`)
    }
  }
}
