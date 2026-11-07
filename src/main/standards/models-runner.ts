// The Models page's domain, made for this process: it asks the model services and the registry as they are published, keeps the setting about who
// pays, and tells the open page when a connection, a call or the order changed. Tied to Electron through the shell services it is given.
import type { SubsystemContext } from '../registry.js'
import { claudeCodeSlot } from '../registry-claude-code.js'
import { modelsSlot } from '../registry-models.js'
import type { InternalDomain } from '../pages/internal-ipc.js'
import type { ShellServices } from '../shell/shell-services.js'
import { modelsDomain } from './models-domain.js'

const FALLBACK = 'models.fallbackToPerRequest'

export function modelsDomainFor (services: ShellServices, ctx: SubsystemContext): InternalDomain {
  const { integrations } = ctx
  if (integrations === undefined) throw new Error('the Models page needs the registry of integrations')
  const changed = (): void => { services.internalPages.publish('models.changed', undefined, ['integrations']) }
  integrations.onChange(changed)
  services.settings.onChange((change) => { if (change.key === FALLBACK) changed() })
  // The services are published once, and may be after the pages start: each is listened to the first time it is found.
  const heard = new WeakSet<object>()
  const listen = (): void => {
    const models = modelsSlot.get(ctx)
    if (models !== undefined && !heard.has(models)) {
      heard.add(models)
      models.onChange(changed)
      models.onActivity(changed)
    }
    const claude = claudeCodeSlot.get(ctx)
    if (claude !== undefined && !heard.has(claude)) {
      heard.add(claude)
      claude.onChange(changed)
    }
  }
  listen()
  return modelsDomain({
    models: () => { listen(); return modelsSlot.get(ctx) },
    claude: () => { listen(); return claudeCodeSlot.get(ctx) },
    integrations,
    fallback: { get: () => services.settings.get(FALLBACK), set: (on) => services.settings.set(FALLBACK, on).ok },
    now: Date.now
  })
}
