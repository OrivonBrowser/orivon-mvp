// The IPFS reader's hidden page, as the browser serves it from the files it ships: it answers `PROTOCOL_0_1` for the schemes `ipfs` and `ipns`, reads the node on this computer
// and the gateways its declaration names, and keeps the newest IPNS record it saw of each key in the page's own storage, which a Clear drops. It keeps nothing per site but the mounts and blocks of its run, which it drops when
// the browser retires a site's space.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import { createIpfsRow } from './row.js'
import { storedSequences } from './sequences.js'
import { ipfsTestFrom } from './test-seam.js'

const PROTOCOL_CODE = 'PROTOCOL_0_1'

const surface = (window as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this page is run by the browser as an integration')
const test = ipfsTestFrom(surface as typeof surface & { readonly testValue?: (name: string) => string | undefined })
const row = createIpfsRow({ sequences: storedSequences(window.localStorage), ...(test?.retryWaitMs !== undefined && { nodeRetryWaitMs: test.retryWaitMs }) })
surface.provide(PROTOCOL_CODE, { canonical: row.canonical, mount: row.mount, read: row.read })
surface.onForget(row.forget)
