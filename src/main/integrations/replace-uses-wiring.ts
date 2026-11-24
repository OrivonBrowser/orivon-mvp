// What a press on an AI agent, protocol or tunnel row does on the Integrations page, wired to the running browser: the question is asked in the
// tab that pressed, and the program that holds a scheme's links is the one the system hands them to. Tied to Electron through the app and
// the windows.
import { askCaller } from '../consent/ask-caller.js'
import { dialogCallerFor } from '../install/dialog-caller.js'
import { systemLinkAppsOf } from '../os/system-link-apps.js'
import type { SubsystemContext } from '../registry.js'
import type { IntegrationsService } from './integrations-service.js'
import type { DefaultTunnelDeps } from './default-tunnel.js'
import { createReplaceUses } from './replace-uses.js'
import type { ReplaceUses } from './replace-uses.js'
import { isTurnedOff } from './turned-off.js'

export function replaceUsesFor (ctx: Pick<SubsystemContext, 'app' | 'windowForSender'>, integrations: IntegrationsService, setDefaultTunnel: DefaultTunnelDeps['setKind']): ReplaceUses {
  return createReplaceUses({
    service: integrations,
    turnedOff: (entry) => isTurnedOff(integrations, entry),
    systemApp: systemLinkAppsOf(ctx.app),
    setDefaultTunnel,
    ask: async (caller, spec) => await askCaller(dialogCallerFor(caller.contents, (sender) => ctx.windowForSender?.(sender as never)), spec)
  })
}
