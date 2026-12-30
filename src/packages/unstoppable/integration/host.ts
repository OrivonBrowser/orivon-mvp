// The hidden page's script: it answers `NAMES_0_1` for the endings of Unstoppable Domains.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import { NAMES_CODE } from './declaration.js'
import { createUnstoppableNames } from './resolver.js'

const surface = (window as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this page is run by the browser as an integration')
surface.provide(NAMES_CODE, createUnstoppableNames({ refusal: (reason) => surface.refusal(reason), unavailable: (words) => surface.unavailable(words) }))
