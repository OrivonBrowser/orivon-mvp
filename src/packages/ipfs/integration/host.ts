// The IPFS reader's hidden page, as the browser serves it from the files it ships: it answers `PROTOCOL_0_1` for the schemes `ipfs` and `ipns`, reads the node on this computer
// and the gateways its declaration names, and keeps the newest IPNS record it saw of each key in the page's own storage.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import { createIpfsRow } from './row.js'
import { storedSequences } from './sequences.js'

const PROTOCOL_CODE = 'PROTOCOL_0_1'

const surface = (window as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this page is run by the browser as an integration')
surface.provide(PROTOCOL_CODE, createIpfsRow({ sequences: storedSequences(window.localStorage) }))
