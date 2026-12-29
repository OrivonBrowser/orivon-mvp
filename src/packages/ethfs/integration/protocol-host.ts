// The built-in eth:// integration's script, which the browser runs as a Worker from the files it ships: it answers `PROTOCOL_0_1` for the scheme `eth` and reads Ethereum only through
// the code its declaration names, like any protocol a site offers.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import { createEthfsRow } from './row.js'

const PROTOCOL_CODE = 'PROTOCOL_0_1'

const surface = (self as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this script is run by the browser as an integration')
surface.provide(PROTOCOL_CODE, createEthfsRow())
