// The built-in THORChain node's hidden page, as the browser serves it from the files it ships: it answers `THORNODE_NET_0_1` from the operators its declaration names, like any
// network node a site offers.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import { THORNODE_CODE } from './declaration.js'
import { createThornodeRow } from './thornode-row.js'

const surface = (window as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this page is run by the browser as an integration')
surface.provide(THORNODE_CODE, createThornodeRow(surface, { log: (line) => { console.warn(line) } }))
