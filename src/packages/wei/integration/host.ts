// The `.wei` resolver's script, which the browser runs as a Worker from the files the package carries: it answers `NAMES_0_1` for the names under `.wei`, reading
// Ethereum through the nodes the person ordered, like any name resolver a site offers.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import { NAMES_CODE } from './declaration.js'
import { createWeiNames } from './resolver.js'

const surface = (self as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this script is run by the browser as an integration')
surface.provide(NAMES_CODE, createWeiNames({ refusal: (reason) => surface.refusal(reason), unavailable: (words) => surface.unavailable(words) }))
