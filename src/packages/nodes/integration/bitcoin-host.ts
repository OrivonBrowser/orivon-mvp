// The built-in Bitcoin node's hidden page, as the browser serves it from the files it ships: it answers `BTC_NET_0_1` from the Esplora servers its declaration
// names, like any network node a site offers.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import { createBitcoinRow } from './bitcoin-row.js'
import { BITCOIN_CODE } from './declaration.js'

const surface = (window as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this page is run by the browser as an integration')
surface.provide(BITCOIN_CODE, createBitcoinRow(surface))
