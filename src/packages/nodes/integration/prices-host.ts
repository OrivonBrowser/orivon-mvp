// The built-in prices node's hidden page: it answers `ETH_PRICE_0_1` and `BTC_PRICE_0_1` from Chainlink's feeds, read through the person's Ethereum node as the
// calls it answers were handed it, like any network node a site offers.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import { createPricesRows } from './prices-row.js'

const surface = (window as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this page is run by the browser as an integration')
for (const [code, implementation] of Object.entries(createPricesRows())) surface.provide(code, implementation)
