// The one file that names the modules the runtime, the allow-list and the consent are built in, and turns each into the
// narrow shape `bare-subsystem.ts` uses.
import type { SubsystemContext } from '../registry.js'
import { createProfileAllowList } from './allow-list-runner.js'
import { createBareSubsystem } from './bare-subsystem.js'
import type { BareLaneParts } from './bare-subsystem.js'
import { bareRuntimeStatus, resolveBareRuntime } from './runtime-binary.js'

// Consent grants no origin until the module that asks and remembers is connected here: every start is refused at its first gate.
const NO_CONSENT: BareLaneParts['consent'] = {
  granted: () => false,
  ask: async () => false,
  onRevoked: () => () => undefined
}

function laneParts (ctx: SubsystemContext): BareLaneParts {
  return {
    allowList: createProfileAllowList({ profileDir: ctx.app.getPath('userData') }),
    consent: NO_CONSENT,
    runtime: {
      resolve: resolveBareRuntime,
      status: async () => {
        const { state, version, detail } = await bareRuntimeStatus()
        return { state, version, detail: detail ?? '' }
      }
    },
    limits: { barePackMaxFiles: 20_000, barePackMaxBytes: 512 * 1024 * 1024, bareStopGraceMs: 3000 }
  }
}

export const bareSubsystem = createBareSubsystem(laneParts)
