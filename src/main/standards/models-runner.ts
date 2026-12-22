// The Models page's domain, made for this process: it asks the person's Claude Code and the registry as they are published, and tells the open page when
// the connection, a call or the order changed. Tied to Electron through the shell services it is given.
import type { SubsystemContext } from '../registry.js'
import { claudeCodeSlot } from '../registry-claude-code.js'
import { modelCallsSlot } from '../registry-models.js'
import type { InternalDomain } from '../pages/internal-ipc.js'
import type { ShellServices } from '../shell/shell-services.js'
import { modelsDomain } from './models-domain.js'

export function modelsDomainFor (services: ShellServices, ctx: SubsystemContext): InternalDomain {
  const { integrations } = ctx
  if (integrations === undefined) throw new Error('the Models page needs the registry of integrations')
  const changed = (): void => { services.internalPages.publish('models.changed', undefined, ['settings']) }
  integrations.onChange(changed)
  // The service is published once, and may be after the pages start: it is listened to the first time it is found.
  const heard = new WeakSet<object>()
  const listen = (): void => {
    const calls = modelCallsSlot.get(ctx)
    if (calls !== undefined && !heard.has(calls)) {
      heard.add(calls)
      calls.onActivity(changed)
    }
    const claude = claudeCodeSlot.get(ctx)
    if (claude !== undefined && !heard.has(claude)) {
      heard.add(claude)
      claude.onChange(changed)
    }
  }
  listen()
  return modelsDomain({
    claude: () => { listen(); return claudeCodeSlot.get(ctx) },
    integrations,
    now: Date.now
  })
}
