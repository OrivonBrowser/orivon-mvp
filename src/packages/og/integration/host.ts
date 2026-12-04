// The hidden page of the `.og` package, as the browser serves it from the files it carries: it answers `NAMES_0_1` for the names under `.og`, reading Ethereum through
// the nodes the person ordered, like any name resolver a site offers.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import { NAMES_CODE } from './declaration.js'
import { createOgNames } from './resolver.js'

const surface = (window as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this page is run by the browser as an integration')
surface.provide(NAMES_CODE, createOgNames({ refusal: (reason) => surface.refusal(reason), unavailable: (words) => surface.unavailable(words) }))
