// The Boltz node's hidden page, as the browser serves it from the files it carries: it answers `BOLTZ_NET_0_1` from the server its declaration names, like any network node a site offers.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import { BOLTZ_CODE } from './declaration.js'
import { createBoltzRow } from './boltz-row.js'

const surface = (window as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this page is run by the browser as an integration')
surface.provide(BOLTZ_CODE, createBoltzRow(surface))
