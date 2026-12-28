// Starts the standards of the process: the live registry, checked against the pins of the official modules, and the
// router, tracker and providers over it, published as `ctx.standards`. Critical: a pin that does not match must stop
// the launch, not surface on the first `orivon.use`.

import { publishStandards } from '../registry.js'
import type { Subsystem, SubsystemContext } from '../registry.js'
import { createStandardsService, type StandardsService } from './standards-service.js'

export function createStandardsSubsystem (make: () => StandardsService = () => createStandardsService()): Subsystem {
  return {
    name: 'standards',
    critical: true,
    afterReady: (ctx: SubsystemContext) => {
      publishStandards(ctx, make())
    }
  }
}

export const standardsSubsystem: Subsystem = createStandardsSubsystem()
