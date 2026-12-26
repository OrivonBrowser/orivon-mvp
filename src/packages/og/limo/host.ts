// The hidden page's script: it answers `NAMES_0_1` for `.og` with og.limo's own address for a name, after reading on Ethereum who holds the name.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import { NAMES_CODE } from '../integration/declaration.js'
import { createOgLimoNames } from './resolver.js'

const surface = (window as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this page is run by the browser as an integration')
surface.provide(NAMES_CODE, createOgLimoNames({ refusal: (reason) => surface.refusal(reason), unavailable: (words) => surface.unavailable(words) }))
