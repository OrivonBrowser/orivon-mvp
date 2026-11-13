// Gives the fronts the verifier host's answer for a name, once the verifier subsystem is up (`name-outcome-asker.ts` refuses every question until
// then, and a host that is down or restarting refuses the question it is asked: no front answers a name it was not told about). Tied to Electron through
// the verifier subsystem it reads.
import type { Subsystem } from '../registry.js'
import { setNameOutcomeAsker } from './name-outcome-asker.js'
import { askOutcome } from './verifier-subsystem.js'

export const nameOutcomeSubsystem: Subsystem = {
  name: 'name-outcome',
  afterReady: () => { setNameOutcomeAsker(askOutcome) },
  beforeQuit: async () => { setNameOutcomeAsker(undefined) }
}
