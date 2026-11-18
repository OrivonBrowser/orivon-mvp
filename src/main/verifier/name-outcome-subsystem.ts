// Gives the fronts the verifier host's answer for a name, once the verifier subsystem is up (`name-outcome-asker.ts` refuses every question until
// then, and a host that is down or restarting refuses the question it is asked: no front answers a name it was not told about), and keeps a name a front
// carried outside the verifier as shown by its own URL (`host-keeps.ts`). Tied to Electron through the verifier subsystem it reads.
import { NAME_ROUTER } from '../../protocols/name-router.js'
import type { Subsystem } from '../registry.js'
import { keepNamesCarriedOutside } from './host-keeps.js'
import { setNameOutcomeAsker } from './name-outcome-asker.js'
import { askOutcome, verifierStore } from './verifier-subsystem.js'

let stopKeeping: (() => void) | undefined

export const nameOutcomeSubsystem: Subsystem = {
  name: 'name-outcome',
  afterReady: () => {
    setNameOutcomeAsker(askOutcome)
    stopKeeping = keepNamesCarriedOutside(NAME_ROUTER, verifierStore)
  },
  beforeQuit: async () => {
    setNameOutcomeAsker(undefined)
    stopKeeping?.()
    stopKeeping = undefined
  }
}
