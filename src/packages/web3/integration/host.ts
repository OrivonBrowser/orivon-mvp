// The built-in web3:// integration's hidden page, as the browser serves it from the files it ships: it answers `PROTOCOL_0_1` for the scheme
// `web3` and reads Ethereum only through the codes its declaration names, like any protocol a site offers.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import { ethstorageOf } from './ethstorage.js'
import { createWeb3Row } from './row.js'

const PROTOCOL_CODE = 'PROTOCOL_0_1'

const surface = (window as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this page is run by the browser as an integration')
surface.provide(PROTOCOL_CODE, createWeb3Row({ ethstorage: ethstorageOf(surface) }))
