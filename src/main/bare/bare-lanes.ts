// The one file that names the modules the runtime, the allow-list and the consent lanes build, and turns each into the narrow
// shape `bare-subsystem.ts` uses.
import type { SubsystemContext } from '../registry.js'
import { createBareSubsystem } from './bare-subsystem.js'
import type { BareLaneParts } from './bare-subsystem.js'

function laneParts (_ctx: SubsystemContext): BareLaneParts {
  throw new Error('the Bare runtime, allow-list and consent modules are not part of this branch yet')
}

export const bareSubsystem = createBareSubsystem(laneParts)
