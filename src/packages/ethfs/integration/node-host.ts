// The EthFS node's hidden page, as the browser serves it from the files of its packet: it answers `ETHFS_0_1` from the person's Ethereum nodes and, to store, asks the wallet for a plan
// of transactions, through the codes its declaration names and nothing else. It keeps the files of the uploads it started in the page's own storage.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import { ETHFS_CODE } from './declaration.js'
import { createEthfsNode } from './node-row.js'
import { createUploadKeep } from './uploads.js'

const surface = (window as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this page is run by the browser as an integration')
const keep = createUploadKeep(window.localStorage)
surface.provide(ETHFS_CODE, createEthfsNode(surface, { keep, log: (line) => { console.warn(line) } }))
surface.onForget((partitions, cleared) => { keep.retired(partitions, cleared) })
