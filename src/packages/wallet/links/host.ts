// The links row's script, run as a Worker: it answers `LINK_PAYMENT_0_1` for the links of its scheme. The browser runs it as it runs any integration hosted so and asks it only for a link the person followed; it is
// given the link and nothing of the page that held it, and holds nothing between calls.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import { readLink } from './row.js'

const LINK_PAYMENT_CODE = 'LINK_PAYMENT_0_1'

const surface = (self as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this script is run by the browser as an integration')
surface.provide(LINK_PAYMENT_CODE, { read: async (_context: unknown, link: unknown) => readLink(String(link), Date.now()) })
