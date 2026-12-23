// The direct transfer's script, run as a Worker: it answers `FACILITATOR_0_2` for the browser's payments. It holds nothing between calls.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import { createTransferRow } from './transfer-row.js'

const surface = (self as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this script is run by the browser as an integration')
surface.provide('FACILITATOR_0_2', createTransferRow())
