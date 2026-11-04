// Starts the registry of integrations of this profile and publishes it as `ctx.integrations`, with the built-ins this
// build ships registered. It reads the profile's files, so it is listed below the loader; nothing here opens a window or a
// connection.
import { exposeIntegrationsForTests } from '../dev/dev-integrations.js'
import { publishIntegrations } from '../registry.js'
import type { Subsystem, SubsystemContext } from '../registry.js'
import { createIntegrationsService } from './integrations-service.js'
import type { IntegrationsService } from './integrations-service.js'
import { FOLLOW_INTERVAL_MS, followProfile } from './private-follow.js'
import { bundledRevocations } from './bundled-revocations.js'
import { revocationsInForce } from './revocation-store.js'
import { builtinEnv, seedBuiltins } from './seed-builtins.js'

/** The profile folder's registry, started with the revocation list in force: the newer of the build's and the one the profile fetched (a private session's copy of it). */
function startedService (ctx: SubsystemContext): IntegrationsService {
  const userData = ctx.app.getPath('userData')
  return createIntegrationsService({ userData, privateSession: ctx.privateSession, revocations: revocationsInForce(userData, bundledRevocations(), (message) => { console.warn(message) }) })
}

export function createIntegrationsSubsystem (make: (ctx: SubsystemContext) => IntegrationsService = startedService): Subsystem {
  return {
    name: 'integrations',
    afterReady: (ctx: SubsystemContext) => {
      const service = make(ctx)
      publishIntegrations(ctx, service)
      seedBuiltins(service, builtinEnv(service))
      exposeIntegrationsForTests(service)
      // A private session's copies end when the profile ends the originals; the unref'd timer ends with the process.
      const follow = ctx.privateSession ? followProfile({ userData: ctx.app.getPath('userData'), integrations: service }) : undefined
      if (follow !== undefined) {
        follow.check()
        setInterval(follow.check, FOLLOW_INTERVAL_MS).unref()
      }
    }
  }
}

export const integrationsSubsystem: Subsystem = createIntegrationsSubsystem()
