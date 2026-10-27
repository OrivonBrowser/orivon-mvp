// Starts the registry of integrations of this profile and publishes it as `ctx.integrations`. It reads the profile's
// files, so it is listed below the loader; nothing here opens a window or a connection.
import { exposeIntegrationsForTests } from '../dev/dev-integrations.js'
import { publishIntegrations } from '../registry.js'
import type { Subsystem, SubsystemContext } from '../registry.js'
import { createIntegrationsService } from './integrations-service.js'
import type { IntegrationsService } from './integrations-service.js'

export function createIntegrationsSubsystem (make: (ctx: SubsystemContext) => IntegrationsService = (ctx) => createIntegrationsService({ userData: ctx.app.getPath('userData'), privateSession: ctx.privateSession })): Subsystem {
  return {
    name: 'integrations',
    afterReady: (ctx: SubsystemContext) => {
      const service = make(ctx)
      publishIntegrations(ctx, service)
      exposeIntegrationsForTests(service)
    }
  }
}

export const integrationsSubsystem: Subsystem = createIntegrationsSubsystem()
