// The swap's hidden page: it answers the facilitator code with the swap over Boltz. The swaps it makes are on Bitcoin mainnet.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import { FACILITATOR_CODE } from './declaration.js'
import { createSwapRow } from './swap-row.js'

const surface = (window as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this page is run by the browser as an integration')
surface.provide(FACILITATOR_CODE, createSwapRow(surface))
