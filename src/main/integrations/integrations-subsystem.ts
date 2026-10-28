// Starts the registry of integrations of this profile and publishes it as `ctx.integrations`, with the built-ins this
// build ships registered. It reads the profile's files, so it is listed below the loader; nothing here opens a window or a
// connection.
import { exposeIntegrationsForTests } from '../dev/dev-integrations.js'
import { publishIntegrations } from '../registry.js'
import type { Subsystem, SubsystemContext } from '../registry.js'
import { createIntegrationsService } from './integrations-service.js'
import type { IntegrationsService } from './integrations-service.js'
import { builtinEnv, seedBuiltins } from './seed-builtins.js'

export function createIntegrationsSubsystem (make: (ctx: SubsystemContext) => IntegrationsService = (ctx) => createIntegrationsService({ userData: ctx.app.getPath('userData'), privateSession: ctx.privateSession })): Subsystem {
  return {
    name: 'integrations',
    afterReady: (ctx: SubsystemContext) => {
      const service = make(ctx)
      publishIntegrations(ctx, service)
      seedBuiltins(service, builtinEnv(service))
      exposeIntegrationsForTests(service)
    }
  }
}

export const integrationsSubsystem: Subsystem = createIntegrationsSubsystem()
